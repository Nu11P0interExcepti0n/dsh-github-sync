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
import { fromPortable, isDirectory, lstatOptional, toPortable } from './paths.js'
import { isLocalSpec, run } from './plugins.js'

const IGNORED = new Set(['.git', 'node_modules', '.DS_Store'])
export const LOCAL_PREFIX = 'plugins/local/'

/** Folder-safe name for one package: @local/foo → local__foo. */
export const safeName = name => name.replace(/^@/u, '').replace(/\//gu, '__')

const stripUserInfo = url => url.replace(/^(https?:\/\/)[^/@]+@/u, '$1')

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
  for (const rel of candidates) {
    if (rel.split('/').some(part => IGNORED.has(part)) || rel.endsWith('.sync-tmp')) continue
    const info = await lstatOptional(join(dir, rel))
    if (info === undefined || !info.isFile() || info.size > maxFileBytes) continue
    files.push({ rel, executable: (info.mode & 0o111) !== 0 })
  }
  return files
}

/**
 * Make a local plugin's folder exist on this computer before installing it.
 * @returns a warning, or undefined when the folder is ready.
 */
export async function ensureLocalFolder(name, entry, signal) {
  const dir = fromPortable(entry.path)
  if (await lstatOptional(dir) !== undefined) {
    if (entry.source === 'git' && entry.commit) {
      const head = await git(dir, ['rev-parse', 'HEAD'])
      if (head !== undefined && head !== entry.commit) return { code: 'plugin-git-differs', name, detail: dir }
    }
    return undefined
  }
  if (entry.source !== 'git') return { code: 'plugin-folder-missing', name, detail: dir }
  const args = ['clone', '--quiet', ...(entry.branch ? ['--branch', entry.branch] : []), entry.url, dir]
  const cloned = await run('git', args, { timeout: 180_000, signal })
  if (!cloned.ok) return { code: 'plugin-clone-failed', name, detail: (cloned.stderr || String(cloned.error)).trim().slice(0, 300) }
  if (entry.commit) {
    const checkout = await run('git', ['-C', dir, 'checkout', '--quiet', entry.commit], { timeout: 30_000 })
    if (!checkout.ok) return { code: 'plugin-commit-missing', name, detail: entry.commit.slice(0, 7) }
  }
  return undefined
}
