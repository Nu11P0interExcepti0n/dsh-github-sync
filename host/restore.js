/**
 * Write an archive's items to this machine for the chosen categories. A restore of a
 * category replaces it: settings files and skills the archive lacks are removed, while
 * plugins and API keys are only added, never removed, so an import cannot uninstall
 * plugins or delete keys this computer still uses.
 */
import { readdir, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PLUGINS_FILE, categoryOf, collectLocal, summarize } from './items.js'
import { applyPulls } from './pull.js'

export async function applyArchive(engine, { body, env, categories }) {
  // Only categories the archive holds: choosing one it lacks would delete this computer's copy.
  const held = new Set(Array.isArray(body.categories) ? body.categories : [])
  const on = category => categories[category] === true && held.has(category)
  const actions = []
  const files = body.files ?? {}
  for (const key of Object.keys(files)) {
    if (on(categoryOf(key))) actions.push({ key, action: 'pull' })
  }
  // Settings files and skill files the archive lacks are removed, so the category matches the archive.
  const local = await collectLocal({ ...env, categories: { settings: on('settings'), skills: on('skills'), secrets: false, plugins: false } }, undefined)
  for (const key of local.keys()) {
    if (files[key] === undefined && key !== 'profile/cordis.patch.yml') actions.push({ key, action: 'delete-local' })
  }
  if (on('secrets')) {
    for (const id of Object.keys(body.secrets ?? {})) actions.push({ key: `secret:${id}`, action: 'pull' })
  }
  if (on('plugins') && body.plugins) actions.push({ key: PLUGINS_FILE, action: 'apply', state: body.plugins, additive: true })

  // Bytes as stored in the archive; the pull step replaces the home-folder marker.
  const source = {
    readFile: async key => Buffer.from(files[key].data, 'base64'),
    fileMode: key => files[key]?.mode,
    secrets: body.secrets ?? {},
    plugins: async () => body.plugins,
  }
  const { failed, warnings } = await applyPulls(engine, { actions, source, env })
  await removeEmptySkillFolders(join(env.home, 'skills'))
  const done = actions.filter(a => !failed.includes(a.key)).map(a => a.key)
  return { warnings, applied: summarize(done) }
}

async function removeEmptySkillFolders(root) {
  let entries
  try { entries = await readdir(root, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      if ((await readdir(join(root, entry.name))).length === 0) await rmdir(join(root, entry.name))
    } catch { /* not empty or gone */ }
  }
}
