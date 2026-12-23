/**
 * Backup archives: one file holding every item of the chosen categories. Exports and
 * the local automatic backups use the same format. Files are gzip-compressed JSON;
 * with a passphrase the whole body is encrypted, otherwise API keys are left out.
 *
 *   { format: 'dsh-backup', version: 1, createdAt, host, encrypted: false, body: {...} }
 *   { format: 'dsh-backup', version: 1, createdAt, host, encrypted: true, crypto: {salt, kdf}, box: {...} }
 *   body = { categories, files: {key: {data, mode}}, plugins, secrets: {id: value} }
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { hostname } from 'node:os'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { KDF, decrypt, deriveKeys, encrypt, newSalt } from './crypto.js'
import { SyncError } from './errors.js'
import { CATEGORIES, PLUGINS_FILE, categoryOf, collectLocal, summarize } from './items.js'
import { isSafeRelative, readOptional, stamp, writeNew } from './paths.js'
import { pluginNames } from './plugins.js'
import { isSecretId, riskyEnvIds } from './secrets.js'

export const EXTENSION = '.dshbackup'
const PREFIX = 'dsh-backup-'
// Old: dsh-backup-YYYYMMDD-HHMMSS-<reason>.dshbackup. New names add milliseconds and, on a
// collision within that millisecond, a sequence: ...-SSS[-N]-<reason>.dshbackup.
const BACKUP_NAME = /^dsh-backup-(\d{8})-(\d{6})(?:-(\d{3}))?(?:-(\d+))?-([a-z-]+)\.dshbackup$/u
// writeNew publishes completed files with link(), so a listed .dshbackup is never a partial write.
/** Largest decompressed archive: well above any real backup, far below what would exhaust memory. */
const MAX_ARCHIVE_TEXT = 256 * 1024 * 1024
/**
 * Most objects and arrays one archive may hold. File contents are base64 strings, so a real
 * backup has about one object per file; a file of nothing but `{}` would otherwise parse into
 * tens of millions of objects and take gigabytes of memory.
 */
const MAX_ARCHIVE_NODES = 200_000

/** JSON.parse with the node limit above; the count is an upper bound (brackets inside strings count too). */
function parseBounded(text) {
  let nodes = 0
  for (let i = text.indexOf('{'); i !== -1 && nodes <= MAX_ARCHIVE_NODES; i = text.indexOf('{', i + 1)) nodes += 1
  for (let i = text.indexOf('['); i !== -1 && nodes <= MAX_ARCHIVE_NODES; i = text.indexOf('[', i + 1)) nodes += 1
  if (nodes > MAX_ARCHIVE_NODES) throw new SyncError('bad-archive', 'The backup holds more entries than this plugin writes.')
  return JSON.parse(text)
}

/** Every item of the chosen categories on this machine, as an archive body. */
export async function snapshotBody(env) {
  const items = await collectLocal(env, undefined)
  const files = {}
  let plugins = null
  const secrets = {}
  for (const [key, item] of items) {
    if (key === PLUGINS_FILE) plugins = item.state
    else if (key.startsWith('secret:')) secrets[key.slice(7)] = item.value
    else files[key] = { data: item.bytes.toString('base64'), mode: item.executable === true ? '100755' : '100644' }
  }
  return { categories: CATEGORIES.filter(c => env.categories[c] !== false), files, plugins, secrets }
}

/** Serialize a body; secrets are dropped when there is no passphrase to protect them. */
export async function packArchive(body, passphrase) {
  const header = { format: 'dsh-backup', version: 1, createdAt: new Date().toISOString(), host: hostname() }
  let document
  if (typeof passphrase === 'string' && passphrase !== '') {
    const keys = await deriveKeys(passphrase, newSalt(), KDF)
    document = { ...header, encrypted: true, crypto: { salt: keys.salt, kdf: keys.kdf }, box: JSON.parse(encrypt(keys, JSON.stringify(body)).toString('utf8')) }
  } else {
    const plain = { ...body, secrets: {}, categories: body.categories.filter(c => c !== 'secrets') }
    document = { ...header, encrypted: false, body: plain }
  }
  return gzipSync(Buffer.from(JSON.stringify(document), 'utf8'))
}

/** Read an archive file's header without the passphrase. */
export function readHeader(bytes) {
  let document
  try {
    document = parseBounded(gunzipSync(bytes, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString('utf8'))
  } catch (error) {
    if (error instanceof SyncError) throw error
    throw new SyncError('bad-archive', 'This file is not a DeepSeek Harness backup.')
  }
  if (document?.format !== 'dsh-backup') throw new SyncError('bad-archive', 'This file is not a DeepSeek Harness backup.')
  if (document.version !== 1) throw new SyncError('format', 'A newer version of the plugin wrote this backup.')
  return document
}

/**
 * The body of an archive; an encrypted one needs its passphrase. This plugin never writes API
 * keys into an unencrypted file, so any it holds came from elsewhere and are dropped.
 */
export async function openArchive(document, passphrase) {
  if (document.encrypted !== true) {
    const body = validate(document.body)
    return { ...body, secrets: {}, categories: body.categories.filter(c => c !== 'secrets') }
  }
  if (typeof passphrase !== 'string' || passphrase === '') throw new SyncError('archive-passphrase', 'This backup is encrypted; enter its passphrase.')
  let keys
  try {
    keys = await deriveKeys(passphrase, document.crypto?.salt, document.crypto?.kdf)
  } catch {
    throw new SyncError('bad-archive', 'The backup uses encryption settings this plugin does not write.')
  }
  let text
  try {
    text = decrypt(keys, JSON.stringify(document.box))
  } catch {
    throw new SyncError('wrong-passphrase', 'The passphrase does not match this backup.')
  }
  return validate(parseBounded(text))
}

function validate(body) {
  if (body === null || typeof body !== 'object' || typeof body.files !== 'object') throw new SyncError('bad-archive', 'The backup is damaged.')
  for (const [key, file] of Object.entries(body.files ?? {})) {
    if (!isSafeRelative(key) || categoryOf(key) === undefined) throw new SyncError('bad-archive', `The backup holds an unexpected path: ${key}`)
    if (file === null || typeof file !== 'object' || typeof file.data !== 'string') throw new SyncError('bad-archive', 'The backup is damaged.')
  }
  // Only string values under valid ids: anything else would be written as "[object Object]".
  const secrets = {}
  if (body.secrets !== null && typeof body.secrets === 'object') {
    for (const [id, value] of Object.entries(body.secrets)) if (isSecretId(id) && typeof value === 'string') secrets[id] = value
  }
  return {
    categories: Array.isArray(body.categories) ? body.categories.filter(c => CATEGORIES.includes(c)) : [],
    files: body.files ?? {}, plugins: body.plugins !== null && typeof body.plugins === 'object' ? body.plugins : null, secrets,
  }
}

/** What an archive holds, grouped for display, with the exact secret names and plugin sources it would write. */
export function describeArchive(document, body) {
  const keys = [...Object.keys(body?.files ?? {}), ...Object.keys(body?.secrets ?? {}).map(id => `secret:${id}`)]
  if (body?.plugins !== null && body?.plugins !== undefined) keys.push(PLUGINS_FILE)
  return {
    createdAt: document.createdAt ?? null, host: document.host ?? null, encrypted: document.encrypted === true,
    categories: body?.categories ?? null, items: body === undefined ? null : summarize(keys),
    plugins: body?.plugins ? pluginNames(body.plugins) : [],
    secretNames: Object.keys(body?.secrets ?? {}).map(id => id.split('/').slice(1).join('/')).sort(),
    // Variables an import from a file leaves out (see riskyEnvIds); the dialog names them.
    riskyEnv: riskyEnvIds(body?.secrets).map(id => id.slice(4)),
    pluginSources: body?.plugins ? pluginSources(body.plugins) : [],
  }
}

/**
 * Where each plugin of a backup would come from: an npm spec, a Git remote, or a folder. This is
 * what the user checks before plugins are installed, so the spec is shown as the installer reads it.
 */
function pluginSources(state) {
  const out = []
  for (const [name, entry] of Object.entries(state?.dependencies ?? {})) {
    const spec = entry !== null && typeof entry === 'object' ? entry.spec : entry
    out.push({ name: String(name).slice(0, 214), source: typeof spec === 'string' ? spec.slice(0, 300) : '?' })
  }
  for (const [name, entry] of Object.entries(state?.local ?? {})) {
    const source = entry?.source === 'git' ? String(entry.url ?? '') : String(entry?.path ?? '')
    out.push({ name: String(name).slice(0, 214), source: source.slice(0, 300), local: true })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** Move this plugin's backup files (and nothing else) from one folder to another; returns how many moved. */
export async function moveBackups(from, to) {
  let names
  try { names = await readdir(from) } catch { return 0 }
  const ours = names.filter(name => name.startsWith(PREFIX) && name.endsWith(EXTENSION))
  if (ours.length === 0) return 0
  await mkdir(to, { recursive: true, mode: 0o700 })
  let moved = 0
  for (const name of ours) {
    const source = join(from, name)
    const target = join(to, name)
    try {
      await rename(source, target)
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error
      await copyFile(source, target)
      await rm(source, { force: true })
    }
    moved += 1
  }
  return moved
}

function nameParts(name) {
  const match = BACKUP_NAME.exec(name)
  if (match === null) return null
  return {
    stamp: `${match[1]}${match[2]}`, ms: match[3] === undefined ? 0 : Number(match[3]),
    sequence: match[4] === undefined ? 0 : Number(match[4]), reason: match[5],
  }
}

/** Why a backup was written, from its name; old and new file names both keep their reason. */
export function reasonOf(name) {
  return nameParts(name)?.reason ?? 'auto'
}

/** Newest first, using the timestamp in the name so old second-resolution names still fit. */
function newestFirst(a, b) {
  const pa = nameParts(a.name)
  const pb = nameParts(b.name)
  if (pa === null || pb === null) return b.name.localeCompare(a.name)
  return pb.stamp.localeCompare(pa.stamp) || pb.ms - pa.ms || pb.sequence - pa.sequence
    || b.name.localeCompare(a.name)
}

/** Timestamped local backups in one folder, newest first. */
export class LocalBackups {
  constructor(dir) {
    this.dir = dir
  }

  async list() {
    let names
    try { names = await readdir(this.dir) } catch { return [] }
    const out = []
    for (const name of names) {
      if (!name.startsWith(PREFIX) || !name.endsWith(EXTENSION)) continue
      try {
        const info = await stat(join(this.dir, name))
        out.push({ name, size: info.size, at: info.mtime.toISOString(), reason: reasonOf(name) })
      } catch { /* removed meanwhile */ }
    }
    return out.sort(newestFirst)
  }

  /** Write a backup of the given body; `reason` is auto, manual or before-sync. */
  async create(body, passphrase, reason, keep) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const now = new Date()
    const base = `${PREFIX}${stamp(now)}-${String(now.getMilliseconds()).padStart(3, '0')}`
    const bytes = await packArchive(body, passphrase)
    let sequence = 0
    let name
    for (;;) {
      name = `${base}${sequence === 0 ? '' : `-${sequence}`}-${reason}${EXTENSION}`
      try {
        await writeNew(join(this.dir, name), bytes, { mode: 0o600 })
        break
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
        sequence += 1
      }
    }
    await this.prune(keep)
    return name
  }

  async read(name) {
    if (!name.startsWith(PREFIX) || !name.endsWith(EXTENSION) || name.includes('/')) throw new SyncError('bad-archive', 'Unknown backup.')
    const bytes = await readOptional(join(this.dir, name))
    if (bytes === undefined) throw new SyncError('bad-archive', 'This backup no longer exists.')
    return bytes
  }

  async prune(keep) {
    const all = await this.list()
    for (const entry of all.slice(Math.max(1, keep))) await rm(join(this.dir, entry.name), { force: true })
  }
}
