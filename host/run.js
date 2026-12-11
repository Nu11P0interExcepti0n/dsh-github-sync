/**
 * The body of one operation: plan, push one commit, then apply pulled items locally.
 * Pushing first means a pull that restarts plugins (a profile patch or plugin change)
 * cannot interrupt the upload; an interrupted pull is finished by the next sync.
 */
import { hostname } from 'node:os'
import { checkValue, decrypt, encrypt, secretHash } from './crypto.js'
import { SyncError } from './errors.js'
import { MANIFEST, SECRETS_FILE, collectLocal, collectRemote, stableJson, summarize } from './items.js'
import { Backups, toPortable } from './paths.js'
import { computePlan, nextBase } from './plan.js'
import { applyPulls } from './pull.js'
import { repoKey } from './store.js'

const MANIFEST_CORE = ['format', 'crypto', 'secrets', 'plugins']
const core = manifest => (manifest === null ? null : Object.fromEntries(MANIFEST_CORE.map(key => [key, manifest[key] ?? null])))

export async function runOnce(engine, kind, options) {
  const settings = await engine.store.settings()
  const secrets = await engine.store.secrets()
  if (settings.repo === null || typeof secrets.token !== 'string' || secrets.token === '') {
    throw new SyncError('not-connected', 'GitHub sync is not connected.')
  }
  const repo = settings.repo
  const gh = engine.client(secrets.token)
  const remoteState = await engine.readRemote(gh, repo)
  const { tree, manifest } = remoteState
  let keys
  if (settings.syncSecrets) {
    if (typeof secrets.passphrase !== 'string' || secrets.passphrase === '') {
      throw new SyncError('need-passphrase', 'Set a sync passphrase to sync API keys.')
    }
    keys = await engine.keysFor(secrets.passphrase, await engine.checkPassphrase(secrets.passphrase, manifest))
  }
  const env = {
    home: engine.home, profileDir: engine.profileDir, selfName: engine.selfName, selfDir: engine.selfDir, settings,
    maxFileBytes: engine.config.maxFileBytes, excludeSecrets: settings.excludeSecrets, remotePlugins: manifest?.plugins ?? {},
  }
  const local = await collectLocal(env, keys)
  const remote = collectRemote(tree, manifest, env)
  const state = await engine.store.state()
  const base = state.repo === repoKey(repo) && state.base !== undefined ? new Map(Object.entries(state.base)) : null
  let choices
  if (kind === 'resolve') {
    if (options.choice !== 'local' && options.choice !== 'remote') throw new SyncError('bad-choice', 'Choose local or remote.')
    choices = new Map((state.conflicts ?? []).map(key => [key, options.choice]))
  }
  const { actions, conflicts } = computePlan({
    local, remote, base, mode: settings.mode, restore: kind === 'restore' ? 'remote' : undefined, choices,
  })
  const report = {
    push: summarize(actions.filter(a => a.action === 'push').map(a => a.key)),
    pull: summarize(actions.filter(a => a.action === 'pull').map(a => a.key)),
    deleteRemote: summarize(actions.filter(a => a.action === 'delete-remote').map(a => a.key)),
    deleteLocal: summarize(actions.filter(a => a.action === 'delete-local').map(a => a.key)),
    conflicts: summarize(conflicts),
  }
  if (kind === 'preview') return { ok: true, kind, firstSync: base === null, remoteHasData: manifest !== null, ...report }

  const needSecrets = keys !== undefined && actions.some(a => a.key.startsWith('secret:'))
  const remoteSecrets = needSecrets && tree.has(SECRETS_FILE)
    ? JSON.parse(decrypt(keys, await gh.blob(repo, tree.get(SECRETS_FILE).sha)))
    : {}
  const head = await push(engine, gh, repo, { remoteState, local, actions, keys, remoteSecrets, env })

  const backups = new Backups(engine.store.backupsDir, engine.config.keepBackups)
  const { failed, warnings } = await applyPulls(engine, gh, repo, { actions, remote, remoteSecrets, env, manifest, backups })
  if (backups.used) await backups.prune()
  const nextHashes = nextBase({ local, remote, base, actions, conflicts, failed })
  const result = {
    ok: true, kind, at: new Date().toISOString(), ...report, warnings,
    backupDir: backups.used ? backups.dir : null,
  }
  await engine.store.saveState({
    repo: repoKey(repo), head, base: Object.fromEntries(nextHashes), conflicts, lastSync: result.at, lastResult: result,
  })
  return result
}

/** Upload pushed items and the manifest as one commit; returns the new head. */
async function push(engine, gh, repo, { remoteState, local, actions, keys, remoteSecrets, env }) {
  const { head, treeSha, tree, manifest } = remoteState
  const entries = []
  const merged = { ...remoteSecrets }
  let secretsChanged = false
  const finalKeys = new Set(tree.keys())
  for (const { key, action } of actions) {
    if (action !== 'push' && action !== 'delete-remote') continue
    if (key.startsWith('secret:')) {
      const id = key.slice(7)
      if (action === 'push') merged[id] = local.get(key).value
      else delete merged[id]
      secretsChanged = true
    } else if (action === 'push') {
      const item = local.get(key)
      entries.push({ path: key, mode: item.executable === true ? '100755' : '100644', type: 'blob', sha: await gh.createBlob(repo, item.bytes) })
      finalKeys.add(key)
    } else {
      entries.push({ path: key, mode: '100644', type: 'blob', sha: null })
      finalKeys.delete(key)
    }
  }
  const plugins = {}
  for (const [safe, info] of Object.entries(manifest?.plugins ?? {})) plugins[safe] = info
  for (const [safe, root] of env.roots) {
    plugins[safe] = { name: root.name, path: toPortable(root.dir), ...(root.git === undefined ? {} : { git: root.git }) }
  }
  for (const safe of Object.keys(plugins)) {
    if (![...finalKeys].some(key => key.startsWith(`plugins/local/${safe}/`))) delete plugins[safe]
  }
  const next = {
    format: 1,
    crypto: keys === undefined ? manifest?.crypto ?? null : { salt: keys.salt, kdf: keys.kdf, check: checkValue(keys) },
    secrets: secretsChanged
      ? Object.fromEntries(Object.entries(merged).sort().map(([id, value]) => [id, secretHash(keys, id, value)]))
      : manifest?.secrets ?? {},
    plugins,
  }
  if (secretsChanged) {
    entries.push({ path: SECRETS_FILE, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, encrypt(keys, JSON.stringify(merged))) })
  }
  if (entries.length === 0 && stableJson(core(manifest)) === stableJson(next)) return head
  const written = { ...next, updatedAt: new Date().toISOString(), updatedBy: hostname(), app: 'dsh-github-sync' }
  entries.push({ path: MANIFEST, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, Buffer.from(stableJson(written), 'utf8')) })
  const changed = entries.length - 1
  const newTree = await gh.createTree(repo, treeSha, entries)
  const commit = await gh.createCommit(repo, `Sync from ${hostname()}: ${changed} change${changed === 1 ? '' : 's'}`, newTree, [head])
  await gh.updateRef(repo, commit)
  engine.logger?.info?.('github-sync: pushed', changed, 'changes as', commit.slice(0, 7))
  return commit
}
