/**
 * The body of one GitHub operation: plan, take a local backup when this computer will
 * change, push one commit, then apply pulled items. Pushing first means a pull that
 * restarts plugins cannot interrupt the upload; an interrupted pull finishes next sync.
 */
import { hostname } from 'node:os'
import { KDF, checkValue, decrypt, deriveKeys, encrypt, gitBlobSha, newSalt, secretHash } from './crypto.js'
import { SyncError } from './errors.js'
import { CATEGORIES, MANIFEST, PLUGINS_FILE, SECRETS_FILE, categoryOf, collectLocal, collectRemote, localDirs, stableJson, summarize } from './items.js'
import { LOCAL_PREFIX, safeName } from './local-plugins.js'
import { computePlan, nextBase } from './plan.js'
import { unionPluginState } from './plugins.js'
import { previewDetails } from './preview.js'
import { applyPulls } from './pull.js'
import { isSecretId } from './secrets.js'
import { repoKey } from './store.js'

const MANIFEST_CORE = ['format', 'crypto', 'secrets']
const core = manifest => (manifest === null ? null : Object.fromEntries(MANIFEST_CORE.map(key => [key, manifest[key] ?? null])))

/**
 * The API keys on GitHub, decrypted. GCM authenticates the file, so what it holds, unlike the
 * manifest's plain list of hashes, cannot be changed without the passphrase.
 * @returns the id → value map, or null when GitHub has no secrets file.
 */
async function readRemoteSecrets(gh, repo, tree, keys) {
  if (!tree.has(SECRETS_FILE)) return null
  let plain
  try {
    plain = JSON.parse(decrypt(keys, await gh.blob(repo, tree.get(SECRETS_FILE).sha)))
  } catch (error) {
    if (error?.name === 'GitHubError') throw error
    throw new SyncError('secrets-damaged', 'The encrypted API keys on GitHub cannot be read with this passphrase; they were left alone.')
  }
  const out = {}
  if (plain !== null && typeof plain === 'object') {
    for (const [id, value] of Object.entries(plain)) if (isSecretId(id) && typeof value === 'string') out[id] = value
  }
  return out
}

/**
 * What another computer cannot get from a linked plugin: commits not pushed, or files not
 * committed. Plugins without a remote carry their files, so they need no note.
 */
export function localPluginNotes(local) {
  const notes = []
  for (const plugin of local ?? []) {
    if (plugin.git === null) continue
    if (plugin.git.unpushed !== null && plugin.git.unpushed > 0) notes.push({ code: 'unpushed', name: plugin.name, n: plugin.git.unpushed })
    else if (plugin.git.unpushed === null) notes.push({ code: 'untracked-branch', name: plugin.name })
    if (plugin.git.dirty) notes.push({ code: 'dirty', name: plugin.name })
  }
  return notes
}

export function report(actions, conflicts) {
  const of = name => summarize(actions.filter(a => a.action === name).map(a => a.key))
  return { push: of('push'), pull: of('pull'), deleteRemote: of('delete-remote'), deleteLocal: of('delete-local'), conflicts: summarize(conflicts) }
}

export async function runOnce(engine, kind, options) {
  const settings = await engine.store.settings()
  const secrets = await engine.store.secrets()
  if (settings.repo === null || typeof secrets.token !== 'string' || secrets.token === '') {
    throw new SyncError('not-connected', 'GitHub sync is not connected.')
  }
  const repo = settings.repo
  const gh = engine.client(secrets.token)
  // Restore is read-only on GitHub. In particular, an empty repository must not be initialized
  // just to discover that it holds no backup, and a manifest must not be written back to it.
  const remoteState = await engine.readRemote(gh, repo, { initialize: kind !== 'restore' })
  const { tree, manifest } = remoteState
  if (kind === 'restore' && manifest === null) {
    throw new SyncError('no-remote-backup', 'There is no backup on GitHub to restore (dsh-sync.json is missing). Nothing on this computer or on GitHub was changed.')
  }
  const categories = { ...settings.categories }
  let keys
  if (categories.secrets) {
    if (typeof secrets.passphrase === 'string' && secrets.passphrase !== '') {
      keys = await engine.keysFor(secrets.passphrase, await engine.checkPassphrase(secrets.passphrase, manifest))
    } else {
      categories.secrets = false // No passphrase: API keys stay on this computer.
    }
  }
  const env = engine.env(settings, categories)
  env.optionalBundles = await engine.optionalBundles()
  const local = await collectLocal(env, keys)
  const state = await engine.store.state()
  const base = state.repo === repoKey(repo) && state.base !== undefined ? new Map(Object.entries(state.base)) : null
  // The remote key set comes from the authenticated secrets file, never from the manifest alone.
  const decrypted = keys === undefined ? null : await readRemoteSecrets(gh, repo, tree, keys)
  const secretHashes = keys === undefined ? undefined
    : Object.fromEntries(Object.entries(decrypted ?? {}).map(([id, value]) => [id, secretHash(keys, id, value)]))
  const remote = collectRemote(tree, manifest, env, secretHashes)
  // Items this run cannot judge stay out of the plan on both sides and keep their base: files
  // here that were not collected (too large, a link), and plugins while DSH's bundle list is unreadable.
  const frozen = new Set(env.skippedKeys)
  if (env.pluginsUnavailable) for (const key of remote.keys()) if (categoryOf(key) === 'plugins') frozen.add(key)
  // Once written, the secrets file is never removed. When it is missing although keys were synced
  // (or the manifest lists some), reading that as "every key was deleted" would remove them here
  // and on every other computer: the keys are left out of this run instead.
  const secretsMissing = keys !== undefined && decrypted === null
    && (Object.keys(manifest?.secrets ?? {}).length > 0 || [...(base?.keys() ?? [])].some(key => key.startsWith('secret:')))
  if (secretsMissing) {
    for (const key of [...local.keys(), ...remote.keys(), ...(base?.keys() ?? [])]) if (key.startsWith('secret:')) frozen.add(key)
  }
  for (const key of frozen) { local.delete(key); remote.delete(key) }
  // Pulled plugin sources are written to the folders the plugin lists name.
  const remotePlugins = categories.plugins && !env.pluginsUnavailable && tree.has(PLUGINS_FILE)
    ? JSON.parse((await gh.blob(repo, tree.get(PLUGINS_FILE).sha)).toString('utf8'))
    : null
  env.localDirs = await localDirs(env.localPlugins, env.userHome, env.selfName, remotePlugins)
  env.pulledFilePlugins = filePluginNames(remotePlugins)
  const notes = [...localPluginNotes(env.localPlugins), ...literalSecretNotes(local)]
  if (secretsMissing) notes.push({ code: 'secrets-missing', name: SECRETS_FILE })
  // resolve picks one side for the saved conflicts; a merge given a choice picks it for every item that differs.
  let choices
  let choiceForAll
  if (kind === 'resolve') {
    if (options.choice !== 'local' && options.choice !== 'remote') throw new SyncError('bad-choice', 'Choose local or remote.')
    choices = new Map((state.conflicts ?? []).map(key => [key, options.choice]))
  } else if (kind === 'merge' && options.choice !== undefined) {
    if (options.choice !== 'local' && options.choice !== 'remote') throw new SyncError('bad-choice', 'Choose local or remote.')
    choiceForAll = options.choice
  }
  // Merging an existing backup, and resolving conflicts, are two-way whatever the saved direction.
  const mode = kind === 'merge' || kind === 'resolve' ? 'two-way' : settings.mode
  const { actions, conflicts } = computePlan({ local, remote, base, mode, restore: kind === 'restore' ? 'remote' : undefined, choices, choiceForAll })
  // First merge of two computers: keep the plugins of both instead of asking which list wins.
  const pluginConflict = conflicts.indexOf(PLUGINS_FILE)
  const ownPlugins = local.get(PLUGINS_FILE)?.state
  if (base === null && pluginConflict >= 0) {
    const union = unionPluginState(ownPlugins, remotePlugins)
    const bytes = Buffer.from(stableJson(union), 'utf8')
    local.set(PLUGINS_FILE, { key: PLUGINS_FILE, hash: gitBlobSha(bytes), bytes, state: union })
    conflicts.splice(pluginConflict, 1)
    actions.push({ key: PLUGINS_FILE, action: 'push' }, { key: PLUGINS_FILE, action: 'apply', state: union, additive: true })
  }
  const summary = report(actions, conflicts)
  if (kind === 'preview') {
    const result = {
      ok: true, kind, firstSync: base === null, remoteHasData: manifest !== null,
      secretsSkipped: settings.categories.secrets && !categories.secrets, mode, notes, ...summary,
    }
    // The page asks for the content differences; the agent tool keeps the short summary.
    if (options.details === true) {
      result.details = await previewDetails({ gh, repo, local, remote, actions, conflicts, ownPlugins })
    }
    return result
  }

  const changesLocal = actions.some(a => a.action === 'pull' || a.action === 'delete-local' || a.action === 'apply')
  // A repository made public (or an organization's internal one) after connecting gets nothing more.
  if (actions.some(a => a.action === 'push' || a.action === 'delete-remote')) await assertPrivate(gh, repo)
  const backupName = changesLocal ? await engine.backupBeforeChange(settings) : null
  const remoteSecrets = decrypted ?? {}
  const head = await push(engine, gh, repo, { remoteState, local, actions, keys, remoteSecrets })
  const source = {
    readFile: key => gh.blob(repo, remote.get(key).sha),
    fileMode: key => remote.get(key)?.mode,
    secrets: remoteSecrets,
    plugins: async key => JSON.parse((await gh.blob(repo, remote.get(key).sha)).toString('utf8')),
  }
  const { failed, warnings } = await applyPulls(engine, { actions, source, env })
  const nextHashes = nextBase({ local, remote, base, actions, conflicts, failed })
  // A plugin list that was only partly applied records what this computer really has now, so the
  // next sync installs the rest instead of uploading this computer's shorter list as a removal.
  if (failed.includes(PLUGINS_FILE)) {
    const now = await pluginsHashNow(env)
    if (now === undefined) nextHashes.delete(PLUGINS_FILE)
    else nextHashes.set(PLUGINS_FILE, now)
  }
  // Items outside this run (a category switched off, an API key left out, a frozen item) keep their
  // base, so turning one back on compares against the last sync. An item gone from both sides does
  // not: its base would make the same content, added again later, look deleted on the other side.
  const outOfScope = (key) => {
    if (frozen.has(key)) return true
    const category = categoryOf(key)
    if (category === undefined || categories[category] !== true) return true
    return key.startsWith('secret:') && settings.excludeSecrets.includes(key.split('/').pop())
  }
  for (const [key, hash] of base ?? []) {
    if (!nextHashes.has(key) && outOfScope(key)) nextHashes.set(key, hash)
  }
  const pulledKeys = actions.filter(a => a.action !== 'push' && a.action !== 'delete-remote').map(a => a.key)
  const result = {
    ok: true, kind, at: new Date().toISOString(), ...summary, warnings, notes, backupName,
    secretsSkipped: settings.categories.secrets && !categories.secrets,
    reloadSuggested: pulledKeys.some(key => key === PLUGINS_FILE || key.startsWith('profile/') || key.startsWith(LOCAL_PREFIX)),
  }
  // A routine sync that only repeats notes the user already closed (an unpushed plugin, no
  // passphrase) stays closed; anything new, a warning, or a pull that needs a reload shows again.
  // Applied to the latest state: the backup taken above, the schedule clock and a closed notice changed it meanwhile.
  result.noteKey = JSON.stringify([notes, result.secretsSkipped])
  await engine.store.updateState((latest) => {
    if (kind === 'sync' && warnings.length === 0 && !result.reloadSuggested
      && latest.lastResult?.dismissed === true && latest.lastResult.noteKey === result.noteKey) result.dismissed = true
    // Any completed sync settles the choice about a backup made elsewhere; pendingChoice is not carried over.
    return {
      ...latest, pendingChoice: undefined,
      repo: repoKey(repo), head, base: Object.fromEntries(nextHashes), conflicts, lastSync: result.at, lastResult: result,
    }
  })
  return result
}

/** Refuse to upload to a repository that is not private to its owner. */
export async function assertPrivate(gh, repo) {
  const info = await gh.repo(repo)
  if (info === null) throw new SyncError('repo-missing', `${repo.owner}/${repo.name} does not exist, or this token cannot see it.`)
  if (info.private !== true || info.visibility === 'internal' || info.visibility === 'public') {
    throw new SyncError('public-repo', 'The backup repository must be private.')
  }
}

/** Hash of the plugin list as this computer has it right now. */
async function pluginsHashNow(env) {
  const probe = { ...env, categories: { settings: false, secrets: false, skills: false, plugins: true } }
  return (await collectLocal(probe, undefined)).get(PLUGINS_FILE)?.hash
}

/** Plugins a plugin document says carry their source: only their files may be deleted here. */
function filePluginNames(document) {
  return new Set(Object.entries(document?.local ?? {}).filter(([, entry]) => entry?.source === 'files').map(([name]) => safeName(name)))
}

/**
 * Settings files that seem to hold a credential written out in full (a token or API key as a
 * literal value). They are uploaded as they are, so the user is told; moving the value to an
 * environment variable or the API keys category keeps it encrypted.
 */
export function literalSecretNotes(local) {
  const notes = []
  for (const [key, item] of local) {
    if (categoryOf(key) !== 'settings' || !Buffer.isBuffer(item.bytes)) continue
    if (hasLiteralSecret(item.bytes.toString('utf8'))) notes.push({ code: 'literal-secret', name: key.split('/').pop() })
  }
  return notes
}

const LITERAL_SECRET = /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|bearer|token|secret|client[_-]?secret|password|authorization)\b["']?\s*[:=]\s*["']?(?!\$\{|\{\{|env:)(?:Bearer\s+)?([A-Za-z0-9_\-.+/=]{20,})/iu

export function hasLiteralSecret(text) {
  return LITERAL_SECRET.test(text)
}

/**
 * Re-encrypt the API keys on GitHub with a new passphrase and a new salt, in one commit.
 * The sync base keeps working: secret hashes change on both sides together.
 * @returns whether GitHub held encrypted keys that were re-encrypted.
 */
export async function rewrapSecrets(engine, { repo, token, from, to }) {
  const gh = engine.client(token)
  await assertPrivate(gh, repo)
  const remoteState = await engine.readRemote(gh, repo)
  const { head, treeSha, tree, manifest } = remoteState
  const crypto = manifest?.crypto
  const nextKeys = await deriveKeys(to, newSalt(), KDF)
  let plain = {}
  if (crypto && tree.has(SECRETS_FILE)) {
    if (from === '') throw new SyncError('need-passphrase', 'Enter the current passphrase to change it.')
    const oldKeys = await engine.keysFor(from, await engine.checkPassphrase(from, manifest))
    plain = JSON.parse(decrypt(oldKeys, await gh.blob(repo, tree.get(SECRETS_FILE).sha)))
  } else if (!crypto) {
    return false // Nothing encrypted on GitHub yet; the next sync encrypts with the new passphrase.
  }
  const hashes = Object.fromEntries(Object.entries(plain).sort().map(([id, value]) => [id, secretHash(nextKeys, id, value)]))
  const written = {
    ...(manifest ?? {}), format: 1,
    crypto: { salt: nextKeys.salt, kdf: nextKeys.kdf, check: checkValue(nextKeys) },
    secrets: hashes, updatedAt: new Date().toISOString(), updatedBy: hostname(),
  }
  const entries = [
    { path: SECRETS_FILE, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, encrypt(nextKeys, JSON.stringify(plain))) },
    { path: MANIFEST, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, Buffer.from(stableJson(written), 'utf8')) },
  ]
  const commit = await gh.createCommit(repo, `Change sync passphrase from ${hostname()}`, await gh.createTree(repo, treeSha, entries), [head])
  await gh.updateRef(repo, commit)
  // The stored base holds the old hashes; rewrite them so the next sync sees no change.
  await engine.store.updateState((state) => {
    if (state.base === undefined) return undefined
    const base = { ...state.base }
    for (const [id, hash] of Object.entries(hashes)) if (base[`secret:${id}`] !== undefined) base[`secret:${id}`] = hash
    return { ...state, base, head: commit }
  })
  engine.keyCache.clear()
  return true
}

/** Upload pushed items and the manifest as one commit; returns the new head. */
async function push(engine, gh, repo, { remoteState, local, actions, keys, remoteSecrets }) {
  const { head, treeSha, manifest } = remoteState
  const entries = []
  const merged = { ...remoteSecrets }
  let secretsChanged = false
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
    } else {
      entries.push({ path: key, mode: '100644', type: 'blob', sha: null })
    }
  }
  const next = {
    format: 1,
    crypto: keys === undefined ? manifest?.crypto ?? null : { salt: keys.salt, kdf: keys.kdf, check: checkValue(keys) },
    secrets: secretsChanged
      ? Object.fromEntries(Object.entries(merged).sort().map(([id, value]) => [id, secretHash(keys, id, value)]))
      : manifest?.secrets ?? {},
  }
  if (secretsChanged) {
    entries.push({ path: SECRETS_FILE, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, encrypt(keys, JSON.stringify(merged))) })
  }
  if (entries.length === 0 && stableJson(core(manifest)) === stableJson(next)) return head
  const written = { ...next, updatedAt: new Date().toISOString(), updatedBy: hostname(), app: 'dsh-github-sync', categories: CATEGORIES }
  entries.push({ path: MANIFEST, mode: '100644', type: 'blob', sha: await gh.createBlob(repo, Buffer.from(stableJson(written), 'utf8')) })
  const changed = entries.length - 1
  const newTree = await gh.createTree(repo, treeSha, entries)
  const commit = await gh.createCommit(repo, `Sync from ${hostname()}: ${changed} change${changed === 1 ? '' : 's'}`, newTree, [head])
  await gh.updateRef(repo, commit)
  engine.logger?.info?.('github-sync: pushed', changed, 'changes as', commit.slice(0, 7))
  return commit
}
