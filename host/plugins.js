/**
 * Installed plugins as one portable JSON document, and applying a pulled document
 * through Plugin Manager. Only plugins another computer can install the same way are
 * listed: packages from npm or a Git repository, and the optional bundles DSH ships.
 * Plugins installed from a local folder stay on their own computer.
 */
import { execFile } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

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

/**
 * The profile's syncable plugins, in a form two machines compare equal.
 * @param optional - names of shipped optional bundles; null keeps only installed packages.
 */
export async function readPluginState(profileDir, selfName, optional) {
  const manifest = JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
  const dependencies = {}
  for (const name of Object.keys(manifest.dependencies ?? {}).sort()) {
    const spec = String(manifest.dependencies[name])
    if (name === selfName || isLocalSpec(spec)) continue
    dependencies[name] = { spec }
  }
  const bundles = [...new Set(manifest.dsh?.profile?.bundles ?? [])]
    .filter(name => dependencies[name] !== undefined || optional?.has(name) === true)
    .sort()
  return { version: 2, bundles, dependencies }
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
 * @returns structured warnings; an empty list means every step succeeded.
 */
export async function applyPluginState({ pluginManager, profileDir, selfName, target, additive = false, logger }) {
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
  const local = await readPluginState(profileDir, selfName, optional)
  const wanted = target.dependencies ?? {}
  const selected = new Set(target.bundles ?? [])
  if (!additive) {
    for (const name of Object.keys(local.dependencies)) {
      if (wanted[name] === undefined) {
        logger?.info?.('github-sync: removing plugin', name)
        await step('remove', name, () => pluginManager.removeBundle(name))
      }
    }
  }
  for (const [name, entry] of Object.entries(wanted)) {
    if (name === selfName || typeof entry?.spec !== 'string' || isLocalSpec(entry.spec)) continue
    const current = local.dependencies[name]
    if (current !== undefined && (current.spec === entry.spec || additive)) continue
    if (current !== undefined) await step('remove', name, () => pluginManager.removeBundle(name))
    logger?.info?.('github-sync: installing plugin', name)
    await step('install', name, () => pluginManager.installBundle(installSpec(name, entry.spec), { enabled: selected.has(name) }))
  }
  const now = new Set((await readPluginState(profileDir, selfName, optional)).bundles)
  for (const name of selected) {
    // An optional bundle this installation does not ship cannot be enabled here.
    if (now.has(name) || (wanted[name] === undefined && optional !== null && !optional.has(name))) continue
    await step('enable', name, () => pluginManager.setBundleEnabled(name, true))
  }
  if (!additive) {
    for (const name of now) {
      if (!selected.has(name)) await step('disable', name, () => pluginManager.setBundleEnabled(name, false))
    }
  }
  return warnings
}

/** Both documents' plugins: every bundle either selects and every package either installs. */
export function unionPluginState(local, remote) {
  return {
    version: 2,
    bundles: [...new Set([...(local.bundles ?? []), ...(remote.bundles ?? [])])].sort(),
    dependencies: Object.fromEntries(Object.entries({ ...local.dependencies, ...remote.dependencies })
      .filter(([, entry]) => typeof entry?.spec === 'string' && !isLocalSpec(entry.spec))
      .sort(([a], [b]) => a.localeCompare(b))),
  }
}

/** The plugin names a document would install or enable, for showing before an import. */
export function pluginNames(state) {
  return [...new Set([...Object.keys(state?.dependencies ?? {}), ...(state?.bundles ?? [])])].sort()
}

export async function realDir(path) {
  try { return await realpath(path) } catch { return resolve(path) }
}
