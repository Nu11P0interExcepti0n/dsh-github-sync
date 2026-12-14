/**
 * What each category holds on this computer, by name, for the settings page; and a cheap
 * fingerprint of everything sync reads, so local edits can be uploaded soon after they happen.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { localPlugins } from './local-plugins.js'
import { lstatOptional } from './paths.js'
import { isLocalSpec } from './plugins.js'
import { readSecretItems } from './secrets.js'

const SETTINGS_FILES = env => [
  ['profile-patch', join(env.profileDir, 'cordis.patch.yml')],
  ['home-patch', join(env.home, 'cordis.patch.yml')],
  ['agents', join(env.home, 'AGENTS.md')],
  ['compatibility', join(env.profileDir, 'compatibility.json')],
]

/** A plugin's display title: Plugin Manager gives a string or a per-language object such as { en, zh }. */
function titleOf(bundle, name) {
  const title = bundle?.meta?.title
  if (typeof title === 'string' && title !== '') return { en: title }
  if (title !== null && typeof title === 'object' && typeof title.en === 'string') return title
  return { en: name }
}

/**
 * @param bundles - Plugin Manager's listBundles() result, or null when unavailable.
 */
export async function inventory(env, bundles) {
  const settings = []
  for (const [kind, path] of SETTINGS_FILES(env)) if (await lstatOptional(path) !== undefined) settings.push(kind)

  // One entry per name: a key can sit in both .credentials.yaml and .env.
  const secrets = []
  const seen = new Set()
  for (const id of (await readSecretItems(env.home, [])).keys()) {
    const [kind, name] = id.split('/')
    if (seen.has(name)) continue
    seen.add(name)
    secrets.push({ name, env: kind === 'env', excluded: env.excludeSecrets.includes(name) })
  }

  const skills = []
  const linkedSkills = []
  try {
    for (const entry of await readdir(join(env.home, 'skills'), { withFileTypes: true })) {
      if (entry.isDirectory()) skills.push(entry.name)
      else if (entry.isSymbolicLink()) linkedSkills.push(entry.name)
    }
  } catch { /* no skills folder */ }

  const manifest = JSON.parse(await readFile(join(env.profileDir, 'package.json'), 'utf8'))
  const byName = new Map((bundles ?? []).map(bundle => [bundle.name, bundle]))
  const selected = new Set(manifest.dsh?.profile?.bundles ?? [])
  const plugins = []
  for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (name === env.selfName || isLocalSpec(String(spec))) continue
    plugins.push({ name, title: titleOf(byName.get(name), name), enabled: selected.has(name) })
  }
  // Local-folder plugins: synced as a link when the folder has a Git remote, else with their source.
  // This plugin itself is not synced: another computer must install it before it can sync, and a
  // sync reinstalling the plugin that runs it would stop that sync. It is listed apart, as not synced.
  const localPluginsHere = (await localPlugins(manifest, env.profileDir, env.selfName, env.selfDir))
    .filter(plugin => !plugin.self && plugin.name !== env.selfName).map(plugin => ({
    name: plugin.name,
    title: titleOf(byName.get(plugin.name), plugin.name),
    enabled: plugin.enabled,
    self: plugin.self === true,
    via: plugin.git === null ? 'files' : 'git',
    url: plugin.git?.url ?? null,
    unpushed: plugin.git?.unpushed ?? null,
    dirty: plugin.git?.dirty === true,
  }))
  for (const bundle of bundles ?? []) {
    if (bundle.optional === true && bundle.availability === 'installation' && selected.has(bundle.name)) {
      plugins.push({ name: bundle.name, title: titleOf(bundle, bundle.name), enabled: true, official: true })
    }
  }
  const selfPlugin = { name: env.selfName, title: titleOf(byName.get(env.selfName), env.selfName) }
  return { settings, secrets, skills: skills.sort(), linkedSkills: linkedSkills.sort(), plugins, localPlugins: localPluginsHere, selfPlugin }
}

/** Sizes and modification times of every file sync reads; equal fingerprints mean nothing changed. */
export async function fingerprint(env) {
  const parts = []
  const add = async (path) => {
    try {
      const info = await stat(path)
      parts.push(`${path}:${info.size}:${info.mtimeMs}`)
    } catch { parts.push(`${path}:-`) }
  }
  for (const [, path] of SETTINGS_FILES(env)) await add(path)
  await add(join(env.home, '.credentials.yaml'))
  await add(join(env.home, '.env'))
  await add(join(env.profileDir, 'package.json'))
  const walk = async (dir, depth) => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.DS_Store') continue
      const path = join(dir, entry.name)
      if (entry.isDirectory() && depth < 8) await walk(path, depth + 1)
      else if (entry.isFile()) await add(path)
    }
  }
  await walk(join(env.home, 'skills'), 0)
  // Local plugins: a new commit changes the link; a file edit changes uploaded source.
  try {
    const manifest = JSON.parse(await readFile(join(env.profileDir, 'package.json'), 'utf8'))
    for (const [, spec] of Object.entries(manifest.dependencies ?? {})) {
      if (!/^(link|file):/u.test(String(spec))) continue
      const dir = resolve(env.profileDir, String(spec).slice(5))
      await add(join(dir, '.git', 'HEAD'))
      await add(join(dir, '.git', 'index'))
      await add(join(dir, '.git', 'logs', 'HEAD'))
    }
  } catch { /* no manifest */ }
  return parts.join('\n')
}
