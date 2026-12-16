/**
 * Sync items. A key is the item's path in the backup repository, or `secret:<id>`
 * for an encrypted value. Local items carry the hash they would have remotely: the
 * Git blob id for files and plugins.json, an HMAC for secrets. Every key belongs to
 * one category the user can switch on or off: settings, secrets, skills, plugins.
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gitBlobSha, secretHash } from './crypto.js'
import { fromPortable, isSafeRelative, isSecretFile, joinInside, lstatOptional, readOptional, toPortable } from './paths.js'
import { LOCAL_PREFIX, checkLocalEntry, listPluginFiles, localEntry, localPlugins, safeName } from './local-plugins.js'
import { readPluginState, readProfileManifest } from './plugins.js'
import { readSecretItems } from './secrets.js'

export const MANIFEST = 'dsh-sync.json'
export const SECRETS_FILE = 'secrets/secrets.enc'
export const PLUGINS_FILE = 'plugins/plugins.json'
export const PROFILE_PATCH = 'profile/cordis.patch.yml'
export const CATEGORIES = ['settings', 'secrets', 'skills', 'plugins']
/** Items a pull never deletes: losing them would break the profile. */
export const PROTECTED = new Set([PLUGINS_FILE, PROFILE_PATCH])

const FIXED = {
  'profile/cordis.patch.yml': env => [env.profileDir, 'cordis.patch.yml'],
  'profile/compatibility.json': env => [env.profileDir, 'compatibility.json'],
  'home/cordis.patch.yml': env => [env.home, 'cordis.patch.yml'],
  'home/AGENTS.md': env => [env.home, 'AGENTS.md'],
}

export function categoryOf(key) {
  if (typeof key !== 'string') return undefined
  if (key.startsWith('secret:')) return 'secrets'
  if (key === PLUGINS_FILE || key.startsWith(LOCAL_PREFIX)) return 'plugins'
  if (key.startsWith('home/skills/')) return 'skills'
  // Own keys only: `toString` and other inherited names are not settings files.
  if (Object.hasOwn(FIXED, key)) return 'settings'
  return undefined
}

/** Whether the user syncs this key's category. */
export const inScope = (key, categories) => {
  const category = categoryOf(key)
  return category !== undefined && categories[category] !== false
}

export function isText(bytes) {
  if (bytes.includes(0)) return false
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true } catch { return false }
}

/** Configuration files name the home folder through a marker; skills stay byte-exact. */
export const isPortable = key => Object.hasOwn(FIXED, key)
export const encodeLocal = (key, bytes) => (isPortable(key) && isText(bytes) ? Buffer.from(toPortable(bytes.toString('utf8')), 'utf8') : bytes)
export const decodeRemote = (key, bytes) => (isPortable(key) && isText(bytes) ? Buffer.from(fromPortable(bytes.toString('utf8')), 'utf8') : bytes)

export const stableJson = value => `${JSON.stringify(sortKeys(value), null, 2)}\n`
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]))
}

/**
 * Where an item lives on this machine.
 * @returns `{ root, path }` for a file, `{ special }` for plugins.json and secrets, or undefined to ignore it.
 */
export function locate(key, env) {
  if (key.startsWith('secret:')) return { special: 'secret', id: key.slice(7) }
  if (key === PLUGINS_FILE) return { special: 'plugins' }
  if (!isSafeRelative(key)) return undefined
  if (Object.hasOwn(FIXED, key)) {
    const [root, name] = FIXED[key](env)
    return { root, path: join(root, name) }
  }
  if (key.startsWith('home/skills/')) {
    const root = join(env.home, 'skills')
    return { root, path: joinInside(root, key.slice('home/skills/'.length)) }
  }
  const local = new RegExp(`^${LOCAL_PREFIX}([^/]+)/(.+)$`, 'u').exec(key)
  if (local !== null) {
    // The folder comes from this computer's plugin list, else from the plugins.json being pulled.
    const root = env.localDirs?.get(local[1])
    if (root === undefined) return undefined
    return { root, path: joinInside(root, local[2]), plugin: local[1] }
  }
  return undefined
}

/**
 * Safe name → folder that pulled plugin source may be written to. Only entries carrying their
 * source ('files') qualify, each folder checked by checkLocalEntry; this computer's own local
 * plugins win over a document's path. A linked plugin's files are never written: it is cloned.
 */
export async function localDirs(localPluginsHere, home, selfName, ...documents) {
  const dirs = new Map()
  for (const document of documents) {
    for (const [name, entry] of Object.entries(document?.local ?? {})) {
      if (entry?.source !== 'files') continue
      // This plugin's own folder is never written from a backup, whatever folder an entry names.
      if (name === selfName) continue
      const checked = checkLocalEntry(name, entry, home)
      if (checked.dir === undefined) continue
      // A folder that exists must already be this plugin; a backup never writes into another folder.
      if (await lstatOptional(checked.dir) !== undefined) {
        let own
        try { own = JSON.parse((await readOptional(join(checked.dir, 'package.json')))?.toString('utf8') ?? 'null')?.name } catch { own = undefined }
        if (own !== name) continue
      }
      dirs.set(safeName(name), checked.dir)
    }
  }
  for (const plugin of localPluginsHere ?? []) {
    if (plugin.self) dirs.delete(safeName(plugin.name))
    else if (plugin.git === null) dirs.set(safeName(plugin.name), plugin.dir)
    else dirs.delete(safeName(plugin.name))
  }
  if (selfName !== undefined) dirs.delete(safeName(selfName))
  return dirs
}

/** Refuse a write that would pass through a symbolic link below the item's root. */
export async function assertPlainPath(root, path) {
  const parts = path.slice(root.length + 1).split('/')
  let current = root
  for (const part of parts) {
    current = join(current, part)
    const info = await lstatOptional(current)
    if (info === undefined) return
    if (info.isSymbolicLink()) throw new Error(`${current} is a symbolic link; it is managed elsewhere and was left alone`)
  }
}

async function addFile(items, key, path, executable) {
  const raw = await readOptional(path)
  if (raw === undefined) return
  const bytes = encodeLocal(key, raw)
  items.set(key, { key, hash: gitBlobSha(bytes), bytes, executable, path })
}

async function walkSkill(items, root, rel, maxFileBytes, skipped) {
  for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '.git' || entry.name === 'node_modules') continue
    const child = `${rel}/${entry.name}`
    // Left out and left alone, like an oversized file: never uploaded, never deleted elsewhere.
    if (entry.isFile() && isSecretFile(entry.name)) { skipped.add(`home/skills/${child}`); continue }
    if (entry.isDirectory()) await walkSkill(items, root, child, maxFileBytes, skipped)
    else if (entry.isFile()) {
      const info = await lstatOptional(join(root, child))
      if (info !== undefined && info.size <= maxFileBytes) {
        await addFile(items, `home/skills/${child}`, join(root, child), (info.mode & 0o111) !== 0)
      } else if (info !== undefined) skipped.add(`home/skills/${child}`)
    } else if (entry.isSymbolicLink()) skipped.add(`home/skills/${child}`)
  }
}

/**
 * Every item on this machine in the selected categories. Skills that are symbolic
 * links belong to other tools and are skipped. Secrets are hashed with `keys` when
 * given; without keys they carry their plain value only (for archives).
 *
 * Sets `env.skippedKeys`: files that exist here but are not collected (too large, a link).
 * The plan leaves them alone, so they are neither uploaded nor deleted on other computers.
 */
export async function collectLocal(env, keys) {
  const items = new Map()
  env.skippedKeys = new Set()
  const on = category => env.categories[category] !== false
  if (on('settings')) {
    for (const key of Object.keys(FIXED)) {
      const [root, name] = FIXED[key](env)
      await addFile(items, key, join(root, name), false)
    }
  }
  if (on('skills')) {
    const skills = join(env.home, 'skills')
    let entries = []
    try { entries = await readdir(skills, { withFileTypes: true }) } catch { /* no skills folder */ }
    for (const entry of entries) if (entry.isDirectory()) await walkSkill(items, skills, entry.name, env.maxFileBytes, env.skippedKeys)
  }
  // Without the list of DSH's optional bundles, turned-on official plugins would look missing and
  // be turned off elsewhere; the plugin category waits for a sync that can read the list.
  if (on('plugins') && env.optionalBundles !== null) {
    const manifest = await readProfileManifest(env.profileDir)
    // This plugin itself is never synced: another computer installs it before it can sync.
    const local = (await localPlugins(manifest, env.profileDir, env.selfName, env.selfDir))
      .filter(plugin => !plugin.self && plugin.name !== env.selfName)
      .map(plugin => ({ ...plugin, entry: localEntry(plugin) }))
    env.localPlugins = local
    const state = await readPluginState(env.profileDir, env.selfName, env.optionalBundles, local)
    const bytes = Buffer.from(stableJson(state), 'utf8')
    items.set(PLUGINS_FILE, { key: PLUGINS_FILE, hash: gitBlobSha(bytes), bytes, state })
    // Only plugins without a remote carry their source; the others are links in plugins.json.
    for (const plugin of local) {
      if (plugin.entry.source !== 'files') continue
      const { files, skipped } = await listPluginFiles(plugin.dir, env.maxFileBytes)
      for (const file of files) {
        await addFile(items, `${LOCAL_PREFIX}${safeName(plugin.name)}/${file.rel}`, join(plugin.dir, file.rel), file.executable)
      }
      // Files left out (too large, now a link) are neither uploaded nor deleted elsewhere.
      for (const rel of skipped) env.skippedKeys.add(`${LOCAL_PREFIX}${safeName(plugin.name)}/${rel}`)
    }
  } else if (on('plugins')) {
    env.pluginsUnavailable = true
  }
  if (on('secrets')) {
    for (const [id, value] of await readSecretItems(env.home, env.excludeSecrets)) {
      const key = `secret:${id}`
      items.set(key, { key, hash: keys === undefined ? undefined : secretHash(keys, id, value), value })
    }
  }
  return items
}

/**
 * Remote items in the selected categories, from the commit tree and the secret hashes.
 * @param secretHashes - id → HMAC computed from the decrypted secrets file. The manifest's own
 *   list is plain JSON anyone with write access can edit, so it is only used when none is given.
 */
export function collectRemote(tree, manifest, env, secretHashes) {
  const items = new Map()
  for (const [path, entry] of tree) {
    if (path === MANIFEST || path === SECRETS_FILE || path === 'README.md') continue
    if (!isSafeRelative(path) || !inScope(path, env.categories)) continue
    items.set(path, { key: path, hash: entry.sha, sha: entry.sha, mode: entry.mode })
  }
  if (env.categories.secrets !== false) {
    const skip = new Set(env.excludeSecrets)
    for (const [id, hash] of Object.entries(secretHashes ?? manifest?.secrets ?? {})) {
      if (!skip.has(id.split('/')[1])) items.set(`secret:${id}`, { key: `secret:${id}`, hash })
    }
  }
  return items
}

/** A user-facing description of one item: what kind of thing it is and its name. */
export function describe(key) {
  if (key.startsWith('secret:credentials/')) return { kind: 'api-key', name: key.slice(19) }
  if (key.startsWith('secret:env/')) return { kind: 'env', name: key.slice(11) }
  if (key === PROFILE_PATCH) return { kind: 'profile-patch', name: 'cordis.patch.yml' }
  if (key === 'profile/compatibility.json') return { kind: 'compatibility', name: 'compatibility.json' }
  if (key === 'home/cordis.patch.yml') return { kind: 'home-patch', name: 'cordis.patch.yml' }
  if (key === 'home/AGENTS.md') return { kind: 'agents', name: 'AGENTS.md' }
  if (key === PLUGINS_FILE) return { kind: 'plugins', name: '' }
  const skill = /^home\/skills\/([^/]+)\//u.exec(key)
  if (skill !== null) return { kind: 'skill', name: skill[1] }
  const plugin = new RegExp(`^${LOCAL_PREFIX}([^/]+)/`, 'u').exec(key)
  if (plugin !== null) return { kind: 'plugin-source', name: plugin[1].replace('__', '/').replace(/^(?!@)(.+\/)/u, '@$1') }
  return { kind: 'file', name: key }
}

/** Group keys by what the user sees, with a file count for folders. */
export function summarize(keys) {
  const groups = new Map()
  for (const key of keys) {
    const { kind, name } = describe(key)
    const id = `${kind}:${name}`
    const group = groups.get(id) ?? { kind, name, count: 0 }
    group.count += 1
    groups.set(id, group)
  }
  return [...groups.values()]
}
