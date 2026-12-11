/**
 * Sync items. A key is the item's path in the backup repository, or `secret:<id>`
 * for an encrypted value. Local items carry the hash they would have remotely: the
 * Git blob id for files and plugins.json, an HMAC for secrets.
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gitBlobSha, secretHash } from './crypto.js'
import { fromPortable, isSafeRelative, joinInside, lstatOptional, readOptional, toPortable } from './paths.js'
import { listPluginFiles, localPluginRoots, readPluginState } from './plugins.js'
import { readSecretItems } from './secrets.js'

export const MANIFEST = 'dsh-sync.json'
export const SECRETS_FILE = 'secrets/secrets.enc'
export const PLUGINS_FILE = 'plugins/plugins.json'
export const PROFILE_PATCH = 'profile/cordis.patch.yml'
/** Items a pull never deletes: losing them would break the profile. */
export const PROTECTED = new Set([PLUGINS_FILE, PROFILE_PATCH])

const FIXED = {
  'profile/cordis.patch.yml': env => [env.profileDir, 'cordis.patch.yml'],
  'profile/compatibility.json': env => [env.profileDir, 'compatibility.json'],
  'home/cordis.patch.yml': env => [env.home, 'cordis.patch.yml'],
  'home/AGENTS.md': env => [env.home, 'AGENTS.md'],
}

function isText(bytes) {
  if (bytes.includes(0)) return false
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true } catch { return false }
}

/** Configuration files name the home folder through a marker; plugin sources and skills stay byte-exact. */
export const isPortable = key => FIXED[key] !== undefined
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
  if (FIXED[key] !== undefined) {
    const [root, name] = FIXED[key](env)
    return { root, path: join(root, name) }
  }
  if (key.startsWith('home/skills/')) {
    const root = join(env.home, 'skills')
    return { root, path: joinInside(root, key.slice('home/skills/'.length)) }
  }
  const match = /^plugins\/local\/([^/]+)\/(.+)$/u.exec(key)
  if (match !== null) {
    const known = env.roots.get(match[1])?.dir ?? env.remotePlugins?.[match[1]]?.path
    if (known === undefined) return undefined
    const root = fromPortable(known)
    return { root, path: joinInside(root, match[2]), plugin: match[1] }
  }
  return undefined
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

async function walkSkill(items, root, rel, maxFileBytes) {
  for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '.git' || entry.name === 'node_modules') continue
    const child = `${rel}/${entry.name}`
    if (entry.isDirectory()) await walkSkill(items, root, child, maxFileBytes)
    else if (entry.isFile()) {
      const info = await lstatOptional(join(root, child))
      if (info !== undefined && info.size <= maxFileBytes) {
        await addFile(items, `home/skills/${child}`, join(root, child), (info.mode & 0o111) !== 0)
      }
    }
  }
}

/** Every item on this machine. Skills that are symbolic links belong to other tools and are skipped. */
export async function collectLocal(env, keys) {
  const items = new Map()
  for (const key of Object.keys(FIXED)) {
    const [root, name] = FIXED[key](env)
    await addFile(items, key, join(root, name), false)
  }
  if (env.settings.syncSkills !== false) {
    const skills = join(env.home, 'skills')
    let entries = []
    try { entries = await readdir(skills, { withFileTypes: true }) } catch { /* no skills folder */ }
    for (const entry of entries) if (entry.isDirectory()) await walkSkill(items, skills, entry.name, env.maxFileBytes)
  }
  env.roots = await localPluginRoots(env.profileDir, env.selfName, env.selfDir)
  for (const [safe, root] of env.roots) {
    for (const file of await listPluginFiles(root.dir, env.maxFileBytes)) {
      await addFile(items, `plugins/local/${safe}/${file.rel}`, join(root.dir, file.rel), file.executable)
    }
  }
  const state = await readPluginState(env.profileDir, env.selfName)
  const bytes = Buffer.from(stableJson(state), 'utf8')
  items.set(PLUGINS_FILE, { key: PLUGINS_FILE, hash: gitBlobSha(bytes), bytes, state })
  if (env.settings.syncSecrets !== false) {
    for (const [id, value] of await readSecretItems(env.home, env.excludeSecrets)) {
      const key = `secret:${id}`
      items.set(key, { key, hash: secretHash(keys, id, value), value })
    }
  }
  return items
}

/** Remote items from the commit tree and the manifest's secret hashes. */
export function collectRemote(tree, manifest, env) {
  const items = new Map()
  for (const [path, entry] of tree) {
    if (path === MANIFEST || path === SECRETS_FILE || path === 'README.md') continue
    if (!/^(profile|home|plugins)\//u.test(path) || !isSafeRelative(path)) continue
    if (path.startsWith('home/skills/') && env.settings.syncSkills === false) continue
    items.set(path, { key: path, hash: entry.sha, sha: entry.sha, mode: entry.mode })
  }
  if (env.settings.syncSecrets !== false) {
    const skip = new Set(env.excludeSecrets)
    for (const [id, hash] of Object.entries(manifest?.secrets ?? {})) {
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
  const plugin = /^plugins\/local\/([^/]+)\//u.exec(key)
  if (plugin !== null) return { kind: 'plugin-source', name: plugin[1].replace(/__/u, '/') }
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
