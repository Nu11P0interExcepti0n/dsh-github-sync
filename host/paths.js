/** Locations, home-relative path portability and careful file writes. */
import { link, lstat, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

export const HOME = homedir()
/** Stands for the user's home directory in synced text, so another user name still works. */
export const HOME_MARKER = '{{DSH_SYNC_HOME}}'

export function dshHome() {
  return resolve(process.env.DSH_HOME || join(HOME, '.dsh'))
}

export const toPortable = text => text.split(`${HOME}/`).join(`${HOME_MARKER}/`)
export const fromPortable = text => text.split(`${HOME_MARKER}/`).join(`${HOME}/`)
/** A path for display, with the home folder as `~`. */
export const tildify = path => (path === HOME ? '~' : path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path)

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/**
 * Files that hold keys by convention. They stay on this computer: skills and plugin sources are
 * uploaded and backed up without encryption.
 */
export const isSecretFile = name => /^\.env(\..*)?$/iu.test(name) || /\.(pem|key|p12|pfx)$/iu.test(name)
  || /^id_(rsa|dsa|ecdsa|ed25519)$/iu.test(name) || /^\.(netrc|npmrc|pypirc)$/iu.test(name)

export async function readOptional(path) {
  try {
    return await readFile(path)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined
    throw error
  }
}

export async function lstatOptional(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined
    throw error
  }
}

/** Write through a temporary file and rename, keeping an existing file's permissions. */
export async function writeAtomic(path, bytes, { mode, executable } = {}) {
  await mkdir(dirname(path), { recursive: true })
  const existing = await lstatOptional(path)
  let fileMode = mode ?? (existing?.isFile() ? existing.mode & 0o777 : 0o644)
  if (executable === true) fileMode |= 0o111
  if (executable === false && mode === undefined && existing === undefined) fileMode &= ~0o111
  const temporary = `${path}.${randomBytes(4).toString('hex')}.sync-tmp`
  await writeFile(temporary, bytes, { mode: fileMode })
  try {
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * O_EXCL fallback for file systems without hard links. The file is removed when writing it
 * fails, so a partial final name is never left behind.
 */
async function writeExclusive(path, bytes, mode) {
  const handle = await open(path, 'wx', mode)
  try {
    await handle.writeFile(bytes)
    await handle.sync()
    await handle.close()
  } catch (error) {
    await handle.close().catch(() => {})
    await rm(path, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Create a file without replacing an existing one; `EEXIST` tells the caller to pick another name.
 * Bytes go to a complete same-directory `.tmp` file first, then a hard link publishes it
 * atomically and without overwriting. Where hard links are unavailable, O_EXCL writes the final
 * file and cleans it up if that write fails. A temporary file never has a backup's suffix.
 */
export async function writeNew(path, bytes, { mode = 0o600 } = {}) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(temporary, bytes, { mode, flag: 'wx' })
    try {
      await link(temporary, path)
    } catch (error) {
      if (error?.code === 'EEXIST') throw error
      await writeExclusive(path, bytes, mode)
    }
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

/**
 * A synced relative path: forward slashes, no empty, `.` or `..` segments, and no `.git` or
 * `node_modules` folder in any letter case (APFS folds case: `.GIT/config` is `.git/config`).
 */
export function isSafeRelative(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.length > 1024 || rel.includes('\\') || rel.includes('\0')) return false
  if (rel.startsWith('/')) return false
  return rel.split('/').every((part) => {
    const folded = part.normalize('NFC').toLowerCase()
    return part !== '' && part !== '.' && part !== '..' && folded !== '.git' && folded !== 'node_modules'
  })
}

/** Join a synced relative path under a directory, refusing anything that escapes it. */
export function joinInside(root, rel) {
  if (!isSafeRelative(rel)) throw new Error(`unsafe path in backup: ${String(rel)}`)
  const target = resolve(root, rel)
  const back = relative(root, target)
  if (back === '' || back.startsWith('..') || isAbsolute(back)) throw new Error(`unsafe path in backup: ${rel}`)
  return target
}

export async function isDirectory(path) {
  try { return (await stat(path)).isDirectory() } catch { return false }
}

/** Local time as YYYYMMDD-HHMMSS, for file names. */
export function stamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}
