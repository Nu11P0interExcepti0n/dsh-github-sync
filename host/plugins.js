/**
 * Installed plugins: the profile's bundle selection and dependencies as one portable
 * JSON document, the source folders of locally linked plugins, and applying a pulled
 * document through Plugin Manager.
 */
import { execFile } from 'node:child_process'
import { readdir, readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fromPortable, isDirectory, lstatOptional, safeName, toPortable } from './paths.js'

const IGNORED = new Set(['.git', 'node_modules', '.DS_Store'])

export function run(command, args, { cwd, timeout = 60_000, signal } = {}) {
  return new Promise((resolvePromise) => {
    execFile(command, args, {
      cwd, timeout, signal, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
    }, (error, stdout, stderr) => {
      resolvePromise({ ok: error === null, stdout: String(stdout), stderr: String(stderr), error })
    })
  })
}

async function readProfileManifest(profileDir) {
  return JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
}

const stripUserInfo = url => url.replace(/^(https?:\/\/)[^/@]+@/u, '$1')

async function gitRemote(dir) {
  const result = await run('git', ['-C', dir, 'remote', 'get-url', 'origin'], { timeout: 10_000 })
  return result.ok ? stripUserInfo(result.stdout.trim()) || undefined : undefined
}

/** The profile's plugins, without this plugin itself, in a form two machines compare equal. */
export async function readPluginState(profileDir, selfName) {
  const manifest = await readProfileManifest(profileDir)
  const bundles = [...new Set(manifest.dsh?.profile?.bundles ?? [])].filter(name => name !== selfName).sort()
  const dependencies = {}
  for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
    if (name === selfName) continue
    let spec = String(manifest.dependencies[name])
    if (spec.startsWith('link:') || spec.startsWith('file:')) spec = `link:${resolve(profileDir, spec.slice(5))}`
    const entry = { spec: toPortable(spec) }
    if (spec.startsWith('link:')) {
      const git = await gitRemote(spec.slice(5))
      if (git !== undefined) entry.git = git
    }
    dependencies[name] = entry
  }
  return { version: 1, bundles, dependencies }
}

/** Source folders to sync: every linked plugin plus this plugin, keyed by a folder-safe name. */
export async function localPluginRoots(profileDir, selfName, selfDir) {
  const roots = new Map()
  // An installed copy of this plugin lives in the profile's packages; only a local checkout is source worth syncing.
  if (!selfDir.split('/').includes('node_modules')) {
    roots.set(safeName(selfName), { name: selfName, dir: selfDir, git: await gitRemote(selfDir) })
  }
  const manifest = await readProfileManifest(profileDir).catch(() => ({}))
  for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (name === selfName || !String(spec).startsWith('link:')) continue
    const dir = resolve(profileDir, String(spec).slice(5))
    if (await isDirectory(dir)) roots.set(safeName(name), { name, dir, git: await gitRemote(dir) })
  }
  return roots
}

/** Files of one plugin folder: Git's tracked and unignored files when it is a repository. */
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
 * Both computers' plugins, for a first merge: every bundle either side selects and every
 * dependency either side installs. Where both install the same package differently, GitHub's spec wins.
 */
export function unionPluginState(local, remote) {
  return {
    version: 1,
    bundles: [...new Set([...(local.bundles ?? []), ...(remote.bundles ?? [])])].sort(),
    dependencies: Object.fromEntries(Object.entries({ ...local.dependencies, ...remote.dependencies }).sort(([a], [b]) => a.localeCompare(b))),
  }
}

/** Clone a missing local plugin folder from its recorded remote, so it keeps its Git history. */
export async function cloneIfMissing(dir, git, signal) {
  if (git === undefined || await lstatOptional(dir) !== undefined) return false
  const result = await run('git', ['clone', '--quiet', git, dir], { timeout: 120_000, signal })
  return result.ok
}

function installSpec(name, spec) {
  if (spec.startsWith('link:') || spec.startsWith('file:')) return resolve(spec.slice(5))
  if (/^(git\+|git:|github:|https?:|ssh:)/u.test(spec)) return spec
  return `${name}@${spec}`
}

function problem(result) {
  if (result === undefined || result === null) return 'no result'
  if (result.application === 'failed' || result.application === 'cancelled' || result.error !== undefined) {
    return result.error?.diagnostic ?? result.error?.code ?? result.packageResult?.output?.slice(-300) ?? result.application
  }
  return undefined
}

/**
 * Make this profile's plugins match a pulled document.
 * @returns warnings; an empty list means every step succeeded.
 */
export async function applyPluginState({ pluginManager, profileDir, selfName, target, logger }) {
  if (pluginManager === undefined) return [{ code: 'no-plugin-manager', name: '', detail: '' }]
  const warnings = []
  const step = async (label, action) => {
    const [code, name] = label.split(' ')
    try {
      const reason = problem(await action())
      if (reason !== undefined) warnings.push({ code: `plugin-${code}`, name, detail: String(reason).slice(0, 300) })
    } catch (error) {
      warnings.push({ code: `plugin-${code}`, name, detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
    }
  }
  const local = await readPluginState(profileDir, selfName)
  const wanted = target.dependencies ?? {}
  const selected = new Set(target.bundles ?? [])
  for (const name of Object.keys(local.dependencies)) {
    if (wanted[name] === undefined) {
      logger?.info?.('github-sync: removing plugin', name)
      await step(`remove ${name}`, () => pluginManager.removeBundle(name))
    }
  }
  for (const [name, entry] of Object.entries(wanted)) {
    if (name === selfName || typeof entry?.spec !== 'string') continue
    const spec = fromPortable(entry.spec)
    const current = local.dependencies[name]
    if (current !== undefined && fromPortable(current.spec) === spec) continue
    if (spec.startsWith('link:') && !await isDirectory(resolve(spec.slice(5)))) {
      warnings.push({ code: 'plugin-folder-missing', name, detail: spec.slice(5) })
      continue
    }
    if (current !== undefined) await step(`remove ${name}`, () => pluginManager.removeBundle(name))
    logger?.info?.('github-sync: installing plugin', name)
    await step(`install ${name}`, () => pluginManager.installBundle(installSpec(name, spec), { enabled: selected.has(name) }))
  }
  const after = await readPluginState(profileDir, selfName)
  const now = new Set(after.bundles)
  for (const name of selected) {
    if (!now.has(name)) await step(`enable ${name}`, () => pluginManager.setBundleEnabled(name, true))
  }
  for (const name of now) {
    if (!selected.has(name)) await step(`disable ${name}`, () => pluginManager.setBundleEnabled(name, false))
  }
  return warnings
}

export async function realDir(path) {
  try { return await realpath(path) } catch { return resolve(path) }
}
