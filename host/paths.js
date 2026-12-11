/** Locations, home-relative path portability and careful file writes. */
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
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

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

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

/** A synced relative path: forward slashes, no empty, `.` or `..` segments. */
export function isSafeRelative(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.length > 1024 || rel.includes('\\') || rel.includes('\0')) return false
  if (rel.startsWith('/')) return false
  return rel.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/** Join a synced relative path under a directory, refusing anything that escapes it. */
export function joinInside(root, rel) {
  if (!isSafeRelative(rel)) throw new Error(`unsafe path in backup: ${String(rel)}`)
  const target = resolve(root, rel)
  const back = relative(root, target)
  if (back === '' || back.startsWith('..') || isAbsolute(back)) throw new Error(`unsafe path in backup: ${rel}`)
  return target
}

export const safeName = pkg => pkg.replace(/^@/u, '').replace(/\//gu, '__')

/** Copies of local files this plugin overwrote or removed, one folder per sync. */
export class Backups {
  constructor(root, keep = 20) {
    this.root = root
    this.keep = keep
    this.dir = undefined
    this.used = false
  }

  target(path) {
    if (this.dir === undefined) {
      const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
      this.dir = join(this.root, `${stamp}-${randomBytes(2).toString('hex')}`)
    }
    const rel = path.startsWith(`${HOME}/`) ? join('home', path.slice(HOME.length + 1)) : join('root', path.replace(/^\/+/u, ''))
    return join(this.dir, rel)
  }

  /** Copy a file before it is overwritten. */
  async save(path) {
    const info = await lstatOptional(path)
    if (info === undefined || !info.isFile()) return
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const target = this.target(path)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(path, target)
    this.used = true
  }

  /** Move a file or folder out of the way instead of deleting it. */
  async remove(path) {
    const info = await lstatOptional(path)
    if (info === undefined) return
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const target = this.target(path)
    await mkdir(dirname(target), { recursive: true })
    try {
      await rename(path, target)
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error
      if (info.isDirectory()) await copyDirectory(path, target)
      else await copyFile(path, target)
      await rm(path, { recursive: true, force: true })
    }
    this.used = true
  }

  /** Keep only the newest sync folders. */
  async prune() {
    let names
    try { names = (await readdir(this.root)).sort() } catch { return }
    for (const name of names.slice(0, Math.max(0, names.length - this.keep))) {
      await rm(join(this.root, name), { recursive: true, force: true }).catch(() => {})
    }
  }
}

async function copyDirectory(from, to) {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) await copyDirectory(source, target)
    else if (entry.isFile()) await copyFile(source, target)
  }
}

export async function isDirectory(path) {
  try { return (await stat(path)).isDirectory() } catch { return false }
}
