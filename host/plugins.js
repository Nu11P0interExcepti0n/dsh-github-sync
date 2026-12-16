/**
 * Installed plugins as one portable JSON document, and applying a pulled document
 * through Plugin Manager:
 * - `dependencies`: packages from npm or a Git repository, installed by spec;
 * - `local`: plugins installed from a folder; a link to the folder's Git remote, or a
 *   note that its source files are in the backup (see local-plugins.js);
 * - `bundles`: which of them, and of DSH's optional bundles, are switched on.
 */
import { execFile } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { checkLocalEntry, isPackageName } from './local-plugins.js'
import { HOME } from './paths.js'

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

/** A dependency spec installed from this computer's disk rather than a repository. */
export const isLocalSpec = spec => /^(link|file|portal|workspace):/u.test(spec) || spec.startsWith('/') || spec.startsWith('.')

/** Optional bundles the installation ships, or null when Plugin Manager cannot list them. */
export async function optionalBundles(pluginManager) {
  if (pluginManager === undefined) return null
  try {
    const bundles = await pluginManager.listBundles()
    return new Set(bundles.filter(b => b.optional === true && b.availability === 'installation').map(b => b.name))
  } catch {
    return null
  }
}

export async function readProfileManifest(profileDir) {
  return JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
}

/**
 * The profile's syncable plugins, in a form two machines compare equal.
 * @param optional - names of shipped optional bundles; null keeps only installed packages.
 * @param local - local-folder plugins (from local-plugins.js) and their plugins.json entries, or undefined to leave them out.
 */
export async function readPluginState(profileDir, selfName, optional, local) {
  const manifest = await readProfileManifest(profileDir)
  const dependencies = {}
  for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
    const spec = String(manifest.dependencies[name])
    if (name === selfName || isLocalSpec(spec)) continue
    dependencies[name] = { spec }
  }
  const localEntries = {}
  for (const plugin of local ?? []) {
    if (plugin.name === selfName && !plugin.self) continue
    localEntries[plugin.name] = plugin.entry
  }
  const bundles = [...new Set(manifest.dsh?.profile?.bundles ?? [])]
    .filter(name => name !== selfName && (dependencies[name] !== undefined || localEntries[name] !== undefined || optional?.has(name) === true))
    .sort()
  // `local` is always written once local plugins are read, even empty: a document without it is
  // from before version 3 and leaves local plugins alone, so removing the last one must still say so.
  const state = { version: 3, bundles, dependencies }
  if (local !== undefined) state.local = Object.fromEntries(Object.entries(localEntries).sort(([a], [b]) => a.localeCompare(b)))
  return state
}

function installSpec(name, spec) {
  if (/^(git\+|git:|github:|gitlab:|bitbucket:|https?:|ssh:)/u.test(spec)) return spec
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
 * Make this profile's plugins match a document.
 * @param additive - install and enable what the document lists, but remove and disable nothing (imports, first merge).
 * @param prepareLocal - async (name, entry) => warning | undefined; makes a local plugin's folder exist before it is installed.
 * @returns structured warnings; an empty list means every step succeeded.
 */
export async function applyPluginState({ pluginManager, profileDir, selfName, target, additive = false, prepareLocal, fromPortable = p => p, logger, home = HOME, allowLocalRemotes = false }) {
  if (pluginManager === undefined) return [{ code: 'no-plugin-manager', name: '', detail: '' }]
  const warnings = []
  const step = async (code, name, action) => {
    try {
      const reason = problem(await action())
      if (reason !== undefined) warnings.push({ code: `plugin-${code}`, name, detail: String(reason).slice(0, 300) })
    } catch (error) {
      warnings.push({ code: `plugin-${code}`, name, detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
    }
  }
  const optional = await optionalBundles(pluginManager)
  const manifest = await readProfileManifest(profileDir)
  const installed = manifest.dependencies ?? {}
  // Names come from a backup: one that is not a package name could turn `name@spec` into a path
  // or a URL the installer reads differently, so it is refused before anything is installed.
  const refuseName = name => warnings.push({ code: 'plugin-entry-refused', name: String(name).slice(0, 120), detail: 'package name' })
  const validNames = (object) => {
    const out = {}
    for (const [name, value] of Object.entries(object !== null && typeof object === 'object' ? object : {})) {
      if (isPackageName(name)) out[name] = value
      else refuseName(name)
    }
    return out
  }
  const wanted = validNames(target.dependencies)
  const wantedLocal = validNames(target.local)
  const selected = new Set((Array.isArray(target.bundles) ? target.bundles : []).filter((name) => {
    if (isPackageName(name)) return true
    if (wanted[name] === undefined && wantedLocal[name] === undefined) refuseName(name)
    return false
  }))
  if (!additive) {
    for (const [name, spec] of Object.entries(installed)) {
      if (name === selfName) continue
      const keep = isLocalSpec(String(spec)) ? wantedLocal[name] !== undefined : wanted[name] !== undefined
      // A local plugin missing from a document written before version 3 is left alone: that document did not list local plugins.
      if (keep || (isLocalSpec(String(spec)) && target.local === undefined)) continue
      logger?.info?.('github-sync: removing plugin', name)
      await step('remove', name, () => pluginManager.removeBundle(name))
    }
  }
  for (const [name, entry] of Object.entries(wanted)) {
    if (name === selfName || typeof entry?.spec !== 'string' || isLocalSpec(entry.spec)) continue
    const current = installed[name]
    if (current !== undefined && (String(current) === entry.spec || additive)) continue
    if (current !== undefined) await step('remove', name, () => pluginManager.removeBundle(name))
    logger?.info?.('github-sync: installing plugin', name)
    await step('install', name, () => pluginManager.installBundle(installSpec(name, entry.spec), { enabled: selected.has(name) }))
  }
  for (const [name, entry] of Object.entries(wantedLocal)) {
    if (name === selfName) continue
    // An entry from a backup is checked before its path is installed or written to.
    const checked = checkLocalEntry(name, entry, home, { allowLocalRemotes })
    if (checked.warning !== undefined) { warnings.push(checked.warning); continue }
    const dir = checked.dir
    const current = installed[name]
    const sameFolder = current !== undefined && isLocalSpec(String(current)) && resolve(profileDir, String(current).slice(5)) === dir
    // Prepare first: a folder that cannot be cloned or written is reported, not installed.
    const problemAtFolder = prepareLocal === undefined ? undefined : await prepareLocal(name, entry)
    if (problemAtFolder !== undefined) { warnings.push(problemAtFolder); continue }
    if (sameFolder || (current !== undefined && additive)) continue
    if (current !== undefined) await step('remove', name, () => pluginManager.removeBundle(name))
    logger?.info?.('github-sync: installing local plugin', name, dir)
    await step('install', name, () => pluginManager.installBundle(dir, { enabled: selected.has(name) }))
  }
  const now = new Set((await readProfileManifest(profileDir)).dsh?.profile?.bundles ?? [])
  for (const name of selected) {
    // An optional bundle this installation does not ship cannot be enabled here.
    const known = wanted[name] !== undefined || wantedLocal[name] !== undefined || optional === null || optional.has(name)
    if (now.has(name) || !known) continue
    if (installed[name] === undefined && wanted[name] === undefined && wantedLocal[name] === undefined && optional?.has(name) !== true) continue
    await step('enable', name, () => pluginManager.setBundleEnabled(name, true))
  }
  if (!additive) {
    for (const name of now) {
      const syncable = wanted[name] !== undefined || wantedLocal[name] !== undefined || optional?.has(name) === true || (installed[name] !== undefined && !isLocalSpec(String(installed[name])))
      if (name === selfName || !syncable || selected.has(name)) continue
      await step('disable', name, () => pluginManager.setBundleEnabled(name, false))
    }
  }
  return warnings
}

/** Both documents' plugins: every bundle either selects and every package either installs. */
export function unionPluginState(local, remote) {
  const state = {
    version: 3,
    bundles: [...new Set([...(local.bundles ?? []), ...(remote.bundles ?? [])])].sort(),
    dependencies: Object.fromEntries(Object.entries({ ...local.dependencies, ...remote.dependencies })
      .filter(([, entry]) => typeof entry?.spec === 'string' && !isLocalSpec(entry.spec))
      .sort(([a], [b]) => a.localeCompare(b))),
  }
  const localPlugins = { ...(local.local ?? {}), ...(remote.local ?? {}) }
  if (local.local !== undefined || remote.local !== undefined) state.local = Object.fromEntries(Object.entries(localPlugins).sort(([a], [b]) => a.localeCompare(b)))
  return state
}

/** The plugin names a document would install or enable, for showing before an import. */
export function pluginNames(state) {
  return [...new Set([...Object.keys(state?.dependencies ?? {}), ...Object.keys(state?.local ?? {}), ...(state?.bundles ?? [])])].sort()
}

export async function realDir(path) {
  try { return await realpath(path) } catch { return resolve(path) }
}
