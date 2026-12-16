/**
 * Plugins installed from a local folder (`link:` or `file:`).
 *
 * A folder with a Git remote is synced as a link: the remote URL, branch and commit.
 * Another computer clones it to the same place and installs it. Its code never goes to
 * the backup repository; commits not pushed and uncommitted changes are reported, because
 * the other computer cannot get them.
 *
 * A folder without a remote has nowhere else to come from, so its source files are
 * uploaded under plugins/local/<name>/ and written back on the other computer.
 */
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { HOME, fromPortable, isDirectory, isSecretFile, lstatOptional, toPortable } from './paths.js'
import { isLocalSpec, run } from './plugins.js'

const IGNORED = new Set(['.git', 'node_modules', '.DS_Store'])
/** Folders under the home folder where a pulled plugin is never placed: apps, system state, and everything hidden. */
const REFUSED_TOP = new Set(['library', 'applications'])
export const LOCAL_PREFIX = 'plugins/local/'

/** Folder-safe name for one package: @local/foo → local__foo. */
export const safeName = name => name.replace(/^@/u, '').replace(/\//gu, '__')

/** Remote URLs a pulled link may clone from: https, ssh, or scp-style git@host:path. Nothing starts with "-". */
const SAFE_URL = /^(?:https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~\-/]+|ssh:\/\/(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~\-/]+|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~\-/]+)$/u
const SAFE_BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/u
const SAFE_COMMIT = /^[0-9a-f]{40}$/u
const SAFE_PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u

/** An npm package name as this plugin accepts it from a backup: `name` or `@scope/name`, nothing a spec could hide in. */
export const isPackageName = name => typeof name === 'string' && name.length <= 214 && SAFE_PACKAGE.test(name)

/**
 * Check one pulled or imported local-plugin entry before anything clones it or writes into it.
 * A backup repository or a .dshbackup file is data from elsewhere: its URL, branch and commit
 * become git arguments, and its path decides where files are written.
 * @returns the folder on this computer, or a warning that refuses the entry.
 */
export function checkLocalEntry(name, entry, home, { allowLocalRemotes = false } = {}) {
  const refuse = detail => ({ warning: { code: 'plugin-entry-refused', name: String(name).slice(0, 120), detail } })
  if (typeof name !== 'string' || !SAFE_PACKAGE.test(name)) return refuse('package name')
  if (entry === null || typeof entry !== 'object' || typeof entry.path !== 'string') return refuse('path')
  const dir = resolve(fromPortable(entry.path))
  // Under the home folder, never the home folder itself, nor any hidden folder (~/.ssh, ~/.dsh,
  // a/.git …), nor ~/Library or ~/Applications, nor inside an app bundle.
  const rel = dir.startsWith(`${home}/`) ? dir.slice(home.length + 1) : null
  const parts = rel === null ? [] : rel.split('/')
  if (rel === null || rel === '' || parts.includes('..') || parts.some(part => part.startsWith('.'))
    || REFUSED_TOP.has(parts[0].toLowerCase()) || parts.some(part => /\.(app|bundle|framework)$/iu.test(part))) {
    return refuse('path outside the home folder')
  }
  if (entry.source === 'git') {
    const localRemote = allowLocalRemotes && typeof entry.url === 'string' && entry.url.startsWith(`${home}/`)
    if (typeof entry.url !== 'string' || (!SAFE_URL.test(entry.url) && !localRemote)) return refuse('remote URL')
    if (entry.branch !== undefined && (typeof entry.branch !== 'string' || !SAFE_BRANCH.test(entry.branch))) return refuse('branch')
    if (entry.commit !== undefined && (typeof entry.commit !== 'string' || !SAFE_COMMIT.test(entry.commit))) return refuse('commit')
  } else if (entry.source !== 'files') {
    return refuse('source')
  }
  return { dir }
}

/**
 * A remote URL without credentials: user name, password, query and fragment are dropped from
 * URL forms (https, ssh, git), so a token written into a remote never reaches the backup.
 * scp-style `user@host:path` keeps its user, which names the account and is no secret.
 */
export function stripUserInfo(url) {
  if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(url)) return url
  try {
    const parsed = new URL(url)
    // ssh://git@host keeps the login name (no password); anything with a password loses both.
    const keepUser = parsed.protocol === 'ssh:' && parsed.password === '' ? parsed.username : ''
    parsed.username = keepUser
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    // Not a URL Node can read: keep only what follows the last @ before the path.
    return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/iu, '$1')
  }
}

async function git(dir, args, timeout = 15_000) {
  const result = await run('git', ['-C', dir, ...args], { timeout })
  return result.ok ? result.stdout.trim() : undefined
}

/** The Git facts of one folder, or null when it is not a repository with a remote. */
export async function gitFacts(dir) {
  const remoteName = (await git(dir, ['config', '--get', `branch.${await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) ?? ''}.remote`])) || 'origin'
  const url = await git(dir, ['remote', 'get-url', remoteName])
  if (url === undefined || url === '') return null
  const branch = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const commit = await git(dir, ['rev-parse', 'HEAD'])
  const porcelain = await git(dir, ['status', '--porcelain', '--untracked-files=normal'])
  // Commits on this branch that its remote branch does not have yet.
  const ahead = await git(dir, ['rev-list', '--count', '@{u}..HEAD'])
  const tracked = ahead !== undefined
  return {
    url: stripUserInfo(url),
    branch: branch === 'HEAD' ? null : branch ?? null,
    commit: commit ?? null,
    dirty: porcelain !== undefined && porcelain !== '',
    unpushed: tracked ? Number(ahead) : null,
  }
}

/** Every local-folder plugin of the profile with its folder and Git facts. */
export async function localPlugins(manifest, profileDir, selfName, selfDir) {
  const out = []
  for (const [name, specRaw] of Object.entries(manifest.dependencies ?? {})) {
    const spec = String(specRaw)
    if (!isLocalSpec(spec) || !/^(link|file):/u.test(spec)) continue
    const dir = resolve(profileDir, spec.slice(5))
    if (!await isDirectory(dir)) continue
    out.push({ name, dir, git: await gitFacts(dir), enabled: (manifest.dsh?.profile?.bundles ?? []).includes(name) })
  }
  // This plugin, when it runs from a local checkout rather than an installed copy.
  if (selfDir && !selfDir.split('/').includes('node_modules') && !out.some(p => p.name === selfName)) {
    out.push({ name: selfName, dir: selfDir, git: await gitFacts(selfDir), enabled: true, self: true })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** The plugins.json entry of one local plugin. */
export function localEntry(plugin) {
  const base = { path: toPortable(plugin.dir) }
  if (plugin.git !== null) {
    return { ...base, source: 'git', url: plugin.git.url, ...(plugin.git.branch ? { branch: plugin.git.branch } : {}), ...(plugin.git.commit ? { commit: plugin.git.commit } : {}) }
  }
  return { ...base, source: 'files' }
}

/** Source files of a plugin without a remote: Git's tracked and unignored files when it is a repository. */
export async function listPluginFiles(dir, maxFileBytes) {
  const listed = await run('git', ['-C', dir, 'ls-files', '-co', '--exclude-standard', '-z'], { timeout: 20_000 })
  let candidates
  if (listed.ok) {
    candidates = listed.stdout.split('\0').filter(Boolean)
  } else {
    candidates = []
    const walk = async (rel) => {
      for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
        if (IGNORED.has(entry.name) || entry.name.endsWith('.sync-tmp')) continue
        const child = rel === '' ? entry.name : `${rel}/${entry.name}`
        if (entry.isDirectory()) await walk(child)
        else if (entry.isFile()) candidates.push(child)
      }
    }
    await walk('')
  }
  const files = []
  // Files that exist but are not uploaded (too large, a link): other computers keep theirs.
  const skipped = []
  for (const rel of candidates) {
      if (rel.split('/').some(part => IGNORED.has(part)) || rel.endsWith('.sync-tmp')) continue
      // Key files stay here: plugin sources are uploaded and backed up without encryption.
      if (isSecretFile(rel.split('/').pop())) { skipped.push(rel); continue }
      const info = await lstatOptional(join(dir, rel))
    if (info === undefined) continue
    if (!info.isFile() || info.size > maxFileBytes) { skipped.push(rel); continue }
    files.push({ rel, executable: (info.mode & 0o111) !== 0 })
  }
  return { files, skipped }
}

/**
 * Make a local plugin's folder exist on this computer before installing it.
 * @returns a warning, or undefined when the folder is ready.
 */
/** @param allowLocalRemotes - tests only: a remote that is a folder under `home` may be cloned. */
export async function ensureLocalFolder(name, entry, signal, home = HOME, { allowLocalRemotes = false } = {}) {
  const checked = checkLocalEntry(name, entry, home, { allowLocalRemotes })
  if (checked.warning !== undefined) return checked.warning
  const { dir } = checked
  if (await lstatOptional(dir) !== undefined) {
    if (entry.source === 'git' && entry.commit) {
      const head = await git(dir, ['rev-parse', 'HEAD'])
      if (head !== undefined && head !== entry.commit) return { code: 'plugin-git-differs', name, detail: dir }
    }
    return undefined
  }
  if (entry.source !== 'git') return { code: 'plugin-folder-missing', name, detail: dir }
  // Only https and ssh transports; "--" ends options, so the URL and folder are never read as flags.
  const args = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always',
    ...(allowLocalRemotes ? ['-c', 'protocol.file.allow=always'] : []),
    'clone', '--quiet', ...(entry.branch ? ['--branch', entry.branch] : []), '--', entry.url, dir]
  const cloned = await run('git', args, { timeout: 180_000, signal })
  if (!cloned.ok) return { code: 'plugin-clone-failed', name, detail: (cloned.stderr || String(cloned.error)).trim().slice(0, 300) }
  if (entry.commit) {
    const head = await git(dir, ['rev-parse', 'HEAD'])
    if (head !== entry.commit) {
      // Stay on a branch at the recorded commit, so later syncs still see a branch and its remote.
      const checkout = entry.branch
        ? await run('git', ['-C', dir, 'checkout', '--quiet', '-B', entry.branch, entry.commit, '--'], { timeout: 30_000 })
        : await run('git', ['-C', dir, 'checkout', '--quiet', entry.commit, '--'], { timeout: 30_000 })
      if (!checkout.ok) return { code: 'plugin-commit-missing', name, detail: entry.commit.slice(0, 7) }
      if (entry.branch) await run('git', ['-C', dir, 'branch', '--quiet', `--set-upstream-to=origin/${entry.branch}`, entry.branch], { timeout: 10_000 })
    }
  }
  return undefined
}
