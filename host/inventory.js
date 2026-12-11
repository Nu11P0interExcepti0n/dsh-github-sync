/**
 * What each category holds on this computer, by name, for the settings page; and a cheap
 * fingerprint of everything sync reads, so local edits can be uploaded soon after they happen.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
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
  const localPlugins = []
  for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (name === env.selfName) continue
    const entry = { name, title: titleOf(byName.get(name), name), enabled: selected.has(name) }
    if (isLocalSpec(String(spec))) localPlugins.push(entry)
    else plugins.push(entry)
  }
  for (const bundle of bundles ?? []) {
    if (bundle.optional === true && bundle.availability === 'installation' && selected.has(bundle.name)) {
      plugins.push({ name: bundle.name, title: titleOf(bundle, bundle.name), enabled: true, official: true })
    }
  }
  return { settings, secrets, skills: skills.sort(), linkedSkills: linkedSkills.sort(), plugins, localPlugins }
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
  return parts.join('\n')
}
