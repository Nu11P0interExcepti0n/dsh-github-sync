/** Connection setup and one-at-a-time operations: GitHub sync, local backups, export and import. */
import { createHash } from 'node:crypto'
import { KDF, checkValue, deriveKeys, newSalt } from './crypto.js'
import { SyncError, failure } from './errors.js'
import { GitHub, GitHubError } from './github.js'
import { MANIFEST, localDirs, stableJson } from './items.js'
import { localPlugins } from './local-plugins.js'
import { HOME } from './paths.js'
import { rewrapSecrets, runOnce } from './run.js'
import { LocalBackups, snapshotBody } from './archive.js'
import { applyArchive } from './restore.js'
import { optionalBundles, readProfileManifest } from './plugins.js'
import { riskyEnvIds } from './secrets.js'
import { parseRepo, repoKey } from './store.js'

export { SyncError }

/**
 * Shortest new sync passphrase; one that matches an existing backup is accepted as it is.
 * Anyone who can read the repository can test guesses offline against the manifest's check value.
 */
export const MIN_PASSPHRASE = 12
const SHORT_PASSPHRASE = `Use at least ${MIN_PASSPHRASE} characters.`

/** Hash of a backup body's content; equal bodies give equal hashes. Kept only in local state. */
function contentHash(body) {
  return createHash('sha256').update(stableJson(body)).digest('hex')
}

export class SyncEngine {
  /** @param userHome - the folder pulled local plugins must live under; the user's home folder unless a test sets one. */
  constructor({ store, credentials, pluginManager, logger, home, profileDir, selfName, selfDir, config, userHome = HOME, allowLocalRemotes = false }) {
    Object.assign(this, { store, credentials, pluginManager, logger, home, profileDir, selfName, selfDir, config, userHome, allowLocalRemotes })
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

  /** What collectLocal and the pull step need to find items on this machine. */
  env(settings, categories = settings.categories) {
    return {
      home: this.home, profileDir: this.profileDir, selfName: this.selfName, selfDir: this.selfDir, settings,
      categories, maxFileBytes: this.config.maxFileBytes, excludeSecrets: settings.excludeSecrets, userHome: this.userHome, allowLocalRemotes: this.allowLocalRemotes,
    }
  }

  optionalBundles() {
    return optionalBundles(this.pluginManager)
  }

  localBackups(settings) {
    return new LocalBackups(this.store.backupsDir(settings))
  }

  /**
   * A full local backup (every category). Automatic and before-change backups are skipped
   * when nothing changed since the newest one, so every version in the list is a distinct
   * state; a manual backup is always written.
   * @returns the new backup's name, or null when it was skipped.
   */
  async backupBeforeChange(settings, reason = 'before-sync') {
    const secrets = await this.store.secrets()
    const env = this.env(settings, { settings: true, secrets: true, skills: true, plugins: true })
    env.optionalBundles = await this.optionalBundles()
    const body = await snapshotBody(env)
    const hash = contentHash(body)
    const state = await this.store.state()
    const backups = this.localBackups(settings)
    const newest = (await backups.list())[0]
    const now = new Date().toISOString()
    if (reason !== 'manual' && newest !== undefined && newest.name === state.lastBackupName && hash === state.lastBackupHash) {
      await this.store.updateState(latest => ({ ...latest, lastBackupCheck: now }))
      return null
    }
    const name = await backups.create(body, secrets.passphrase, reason, settings.backupKeep)
    await this.store.updateState(latest => ({ ...latest, lastBackup: now, lastBackupCheck: now, lastBackupName: name, lastBackupHash: hash }))
    return name
  }

  client(token) {
    return new GitHub({ token, apiBase: this.config.apiBase, timeoutMs: this.config.requestTimeoutMs, signal: this.controller.signal })
  }

  async keysFor(passphrase, crypto) {
    // The cache key holds a digest of the passphrase, not the passphrase itself.
    const id = createHash('sha256').update(`${crypto.salt}\0${JSON.stringify(crypto.kdf)}\0${passphrase}`).digest('hex')
    if (!this.keyCache.has(id)) {
      this.keyCache.clear()
      this.keyCache.set(id, await deriveKeys(passphrase, crypto.salt, crypto.kdf))
    }
    return this.keyCache.get(id)
  }

  /**
   * The branch head, its tree and the sync manifest; an empty repository gets a first commit
   * unless the caller is read-only (restore), in which case it reports the missing manifest.
   */
  async readRemote(gh, repo, { initialize = true } = {}) {
    let head = await gh.head(repo)
    if (head === null) {
      if (!initialize) return { head: null, treeSha: null, tree: new Map(), manifest: null }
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
    if (crypto === undefined || crypto === null) return { salt: newSalt(), kdf: KDF }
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
    if (info.private !== true || info.visibility === 'internal' || info.visibility === 'public') {
      throw new SyncError('public-repo', 'The backup repository must be private.')
    }
    repo.branch = info.default_branch || 'main'
    const remote = await this.readRemote(gh, repo)
    const phrase = typeof passphrase === 'string' && passphrase !== '' ? passphrase
      : typeof saved.passphrase === 'string' ? saved.passphrase : ''
    const remoteHasSecrets = Object.keys(remote.manifest?.secrets ?? {}).length > 0
    if (phrase === '' && remoteHasSecrets) {
      throw new SyncError('need-passphrase', 'This backup holds encrypted API keys; enter its sync passphrase.')
    }
    // The same rule everywhere: a new passphrase has at least MIN_PASSPHRASE characters; one matching an existing backup needs no rule.
    if (phrase !== '' && !remote.manifest?.crypto && phrase.length < MIN_PASSPHRASE) {
      throw new SyncError('short-passphrase', SHORT_PASSPHRASE)
    }
    if (phrase !== '') await this.checkPassphrase(phrase, remote.manifest)
    const before = await this.store.settings()
    await this.store.saveSecrets({ token, passphrase: phrase })
    await this.store.updateSettings({ repo, login: user.login })
    const sameRepo = before.repo !== null && repoKey(before.repo) === repoKey(repo)
    let neverSynced = false
    await this.store.updateState((state) => {
      neverSynced = !sameRepo || state.lastSync === undefined
      if (!neverSynced) return undefined
      // A backup made elsewhere waits for the user to choose Restore or Merge before any automatic sync.
      const pendingChoice = remote.manifest === null ? undefined : {
        updatedAt: remote.manifest.updatedAt ?? null, updatedBy: remote.manifest.updatedBy ?? null,
      }
      return { lastBackup: state.lastBackup, ...(pendingChoice === undefined ? {} : { pendingChoice }) }
    })
    return {
      login: user.login, repo, created,
      remoteHasData: remote.manifest !== null,
      firstConnect: neverSynced,
      remoteUpdatedAt: remote.manifest?.updatedAt ?? null,
      remoteUpdatedBy: remote.manifest?.updatedBy ?? null,
    }
  }

  /**
   * Run one operation; only one runs at a time. Kinds: connect, preview, sync, merge, restore,
   * resolve, backup, apply-archive. Connecting takes the same lock, so a scheduled sync that
   * finishes meanwhile cannot clear the Restore-or-Merge choice it records.
   */
  run(kind, options = {}) {
    if (this.current !== undefined) return Promise.reject(new SyncError('busy', 'A sync is already running.'))
    this.currentKind = kind
    this.current = this.execute(kind, options).finally(() => { this.current = undefined; this.currentKind = null })
    return this.current
  }

  async execute(kind, options) {
    if (kind === 'connect') return this.connect(options)
    if (kind === 'backup') return this.backupNow(options.reason ?? 'manual')
    if (kind === 'apply-archive') return this.applyArchiveRun(options)
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await runOnce(this, kind, options)
      } catch (error) {
        if (error instanceof GitHubError && error.code === 'moved' && attempt < 2) continue
        if (kind !== 'preview' && !this.controller.signal.aborted) {
          // A failure keeps pendingChoice, so a failed restore or merge can be retried from the same prompt.
          await this.store.updateState(state => ({ ...state, lastResult: failure(kind, error) }))
        }
        throw error
      }
    }
  }

  /** A local backup; its failure is kept as `backupError` so the page can show it beside Versions. */
  async backupNow(reason) {
    const settings = await this.store.settings()
    try {
      const name = await this.backupBeforeChange(settings, reason)
      await this.store.updateState(state => (state.backupError === undefined ? undefined : { ...state, backupError: undefined }))
      return { ok: true, kind: 'backup', name, unchanged: name === null, at: new Date().toISOString() }
    } catch (error) {
      await this.store.updateState(state => ({ ...state, backupError: failure('backup', error) }))
      throw error
    }
  }

  /**
   * Set or change the sync passphrase.
   * - No passphrase here yet, and the backup on GitHub already has one: it must match that one.
   * - No passphrase anywhere: it becomes the passphrase (at least MIN_PASSPHRASE characters).
   * - Changing it: needs the current one; API keys on GitHub are re-encrypted with a new salt,
   *   and other computers then need the new one.
   */
  async changePassphrase({ current, next }) {
    if (typeof next !== 'string' || next === '') throw new SyncError('short-passphrase', SHORT_PASSPHRASE)
    const settings = await this.store.settings()
    const secrets = await this.store.secrets()
    const saved = typeof secrets.passphrase === 'string' ? secrets.passphrase : ''
    const connected = settings.repo !== null && typeof secrets.token === 'string' && secrets.token !== ''
    if (saved === '') {
      if (connected) {
        const remote = await this.readRemote(this.client(secrets.token), settings.repo)
        if (remote.manifest?.crypto) {
          await this.checkPassphrase(next, remote.manifest)
          await this.store.saveSecrets({ passphrase: next })
          return { ok: true, rewrapped: false, matched: true }
        }
      }
      if (next.length < MIN_PASSPHRASE) throw new SyncError('short-passphrase', SHORT_PASSPHRASE)
      await this.store.saveSecrets({ passphrase: next })
      return { ok: true, rewrapped: false }
    }
    // Another computer may already have changed it: a new passphrase that opens GitHub's backup is
    // simply taken over, with nothing to re-encrypt and no need for the old one.
    if (connected) {
      const remote = await this.readRemote(this.client(secrets.token), settings.repo)
      if (remote.manifest?.crypto) {
        let matches = false
        try { await this.checkPassphrase(next, remote.manifest); matches = true } catch { /* not GitHub's passphrase */ }
        if (matches) {
          this.keyCache.clear()
          await this.store.saveSecrets({ passphrase: next })
          return { ok: true, rewrapped: false, matched: true }
        }
      }
    }
    if (current !== saved) throw new SyncError('wrong-passphrase', 'The current passphrase is not correct.')
    if (next.length < MIN_PASSPHRASE) throw new SyncError('short-passphrase', SHORT_PASSPHRASE)
    let rewrapped = false
    if (connected) {
      if (this.current !== undefined) throw new SyncError('busy', 'A sync is already running.')
      this.currentKind = 'passphrase'
      const work = rewrapSecrets(this, { repo: settings.repo, token: secrets.token, from: saved, to: next })
      this.current = work
      try { rewrapped = await work } finally { this.current = undefined; this.currentKind = null }
    }
    await this.store.saveSecrets({ passphrase: next })
    return { ok: true, rewrapped }
  }

  /** Import a file or restore a local version: back up first, then write the archive's items. */
  async applyArchiveRun({ body, categories, label }) {
    const settings = await this.store.settings()
    const backupName = await this.backupBeforeChange(settings, label === 'file' ? 'before-import' : 'before-restore')
    const env = this.env(settings, categories)
    // Source of local plugins without a remote goes to their checked folders, as in a sync.
    const here = (await localPlugins(await readProfileManifest(this.profileDir), this.profileDir, this.selfName, this.selfDir))
      .filter(plugin => !plugin.self && plugin.name !== this.selfName)
    env.localDirs = await localDirs(here, this.userHome, this.selfName, categories.plugins ? body.plugins : null)
    // A file from elsewhere never sets variables that change how programs start (NODE_OPTIONS, DYLD_*, PATH …).
    const refused = label === 'file' && categories.secrets === true ? riskyEnvIds(body.secrets) : []
    const safeBody = refused.length === 0 ? body
      : { ...body, secrets: Object.fromEntries(Object.entries(body.secrets).filter(([id]) => !refused.includes(id))) }
    const { warnings, applied } = await applyArchive(this, { body: safeBody, env, categories })
    for (const id of refused) warnings.push({ code: 'env-refused', name: id.slice(4), detail: '' })
    const result = {
      ok: true, kind: 'import', label, at: new Date().toISOString(), applied, warnings, backupName,
      reloadSuggested: applied.some(item => item.kind === 'plugins' || item.kind === 'profile-patch'),
    }
    await this.store.updateState(state => ({ ...state, lastResult: result }))
    return result
  }
}
