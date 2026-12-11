/** Connection setup and one-at-a-time operations against the backup repository. */
import { KDF, checkValue, deriveKeys, newSalt } from './crypto.js'
import { SyncError, failure } from './errors.js'
import { GitHub, GitHubError } from './github.js'
import { MANIFEST } from './items.js'
import { runOnce } from './run.js'
import { parseRepo, repoKey } from './store.js'

export { SyncError }

export class SyncEngine {
  constructor({ store, credentials, pluginManager, logger, home, profileDir, selfName, selfDir, config }) {
    Object.assign(this, { store, credentials, pluginManager, logger, home, profileDir, selfName, selfDir, config })
    this.keyCache = new Map()
    this.current = undefined
    this.currentKind = null
    this.controller = new AbortController()
  }

  get busy() {
    return this.current !== undefined
  }

  dispose() {
    this.controller.abort()
  }

  client(token) {
    return new GitHub({ token, apiBase: this.config.apiBase, timeoutMs: this.config.requestTimeoutMs, signal: this.controller.signal })
  }

  async keysFor(passphrase, crypto) {
    const id = `${crypto.salt}\0${JSON.stringify(crypto.kdf)}\0${passphrase}`
    if (!this.keyCache.has(id)) {
      this.keyCache.clear()
      this.keyCache.set(id, await deriveKeys(passphrase, crypto.salt, crypto.kdf))
    }
    return this.keyCache.get(id)
  }

  /** The branch head, its tree and the sync manifest; an empty repository gets a first commit. */
  async readRemote(gh, repo) {
    let head = await gh.head(repo)
    if (head === null) {
      await gh.initialize(repo)
      head = await gh.head(repo)
    }
    const commit = await gh.commit(repo, head)
    const tree = await gh.tree(repo, commit.tree.sha)
    const entry = tree.get(MANIFEST)
    let manifest = null
    if (entry !== undefined) {
      manifest = JSON.parse((await gh.blob(repo, entry.sha)).toString('utf8'))
      if (manifest?.format !== 1) throw new SyncError('format', 'This backup was written by a newer version of the sync plugin.')
    }
    return { head, treeSha: commit.tree.sha, tree, manifest }
  }

  async checkPassphrase(passphrase, manifest) {
    const crypto = manifest?.crypto
    if (crypto === undefined) return { salt: newSalt(), kdf: KDF }
    const keys = await this.keysFor(passphrase, crypto)
    if (checkValue(keys) !== crypto.check) {
      throw new SyncError('wrong-passphrase', 'The sync passphrase does not match the one this backup was made with.')
    }
    return crypto
  }

  /** Validate a token and repository, creating a private repository when needed. */
  async connect({ token: tokenInput, repo: repoText, passphrase }) {
    const saved = await this.store.secrets()
    const token = typeof tokenInput === 'string' && tokenInput.trim() !== '' ? tokenInput.trim() : saved.token
    if (typeof token !== 'string' || token === '') throw new SyncError('bad-token', 'Enter a GitHub token.')
    const gh = this.client(token)
    const user = await gh.user()
    const repo = repoText === undefined || String(repoText).trim() === ''
      ? { owner: user.login, name: 'dsh-backup', branch: 'main' }
      : parseRepo(repoText)
    if (repo === null) throw new SyncError('bad-repo', 'Enter the repository as owner/name.')
    let info = await gh.repo(repo)
    let created = false
    if (info === null) {
      if (repo.owner.toLowerCase() !== user.login.toLowerCase()) {
        throw new SyncError('repo-missing', `${repo.owner}/${repo.name} does not exist, or this token cannot see it.`)
      }
      info = await gh.createRepo(repo.name)
      created = true
    }
    if (info.private !== true) throw new SyncError('public-repo', 'The backup repository must be private.')
    repo.branch = info.default_branch || 'main'
    const remote = await this.readRemote(gh, repo)
    const newPhrase = typeof passphrase === 'string' && passphrase !== ''
    const phrase = newPhrase ? passphrase : typeof saved.passphrase === 'string' ? saved.passphrase : ''
    const remoteHasSecrets = Object.keys(remote.manifest?.secrets ?? {}).length > 0
    if (phrase === '' && remoteHasSecrets) {
      throw new SyncError('need-passphrase', 'This backup holds encrypted API keys; enter its sync passphrase.')
    }
    if (phrase !== '') await this.checkPassphrase(phrase, remote.manifest)
    const before = await this.store.settings()
    const state = await this.store.state()
    const sameRepo = before.repo !== null && repoKey(before.repo) === repoKey(repo)
    await this.store.saveSecrets({ token, passphrase: phrase })
    await this.store.updateSettings({
      repo, login: user.login,
      syncSecrets: phrase === '' ? false : sameRepo && !newPhrase ? before.syncSecrets : true,
    })
    const neverSynced = !sameRepo || state.lastSync === undefined
    if (neverSynced) {
      // A backup made elsewhere waits for the user to choose Restore or Merge before any automatic sync.
      const pendingChoice = remote.manifest === null ? undefined : {
        updatedAt: remote.manifest.updatedAt ?? null, updatedBy: remote.manifest.updatedBy ?? null,
      }
      await this.store.saveState(pendingChoice === undefined ? {} : { pendingChoice })
    }
    return {
      login: user.login, repo, created,
      remoteHasData: remote.manifest !== null,
      firstConnect: neverSynced,
      remoteUpdatedAt: remote.manifest?.updatedAt ?? null,
      remoteUpdatedBy: remote.manifest?.updatedBy ?? null,
    }
  }

  /** Run one operation; only one runs at a time. */
  run(kind, options = {}) {
    if (this.current !== undefined) return Promise.reject(new SyncError('busy', 'A sync is already running.'))
    this.currentKind = kind
    this.current = this.execute(kind, options).finally(() => { this.current = undefined; this.currentKind = null })
    return this.current
  }

  async execute(kind, options) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await runOnce(this, kind, options)
      } catch (error) {
        if (error instanceof GitHubError && error.code === 'moved' && attempt < 2) continue
        if (kind !== 'preview' && !this.controller.signal.aborted) {
          // A failure keeps pendingChoice, so a failed restore or merge can be retried from the same prompt.
          const state = await this.store.state()
          await this.store.saveState({ ...state, lastResult: failure(kind, error) })
        }
        throw error
      }
    }
  }
}
