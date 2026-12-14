/**
 * Apply pulled items in dependency order: files, secrets, installed plugins, and the
 * profile patch last because writing it recomposes the profile.
 */
import { mkdir, rm, rmdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { PLUGINS_FILE, PROFILE_PATCH, assertPlainPath, decodeRemote, locate } from './items.js'
import { ensureLocalFolder } from './local-plugins.js'
import { fromPortable, writeAtomic } from './paths.js'
import { applyPluginState } from './plugins.js'
import { applySecretItems } from './secrets.js'

const rank = key => (key === PROFILE_PATCH ? 4 : key === PLUGINS_FILE ? 3 : key.startsWith('secret:') ? 2 : 1)

const message = error => (error instanceof Error ? error.message : String(error))

/**
 * @param {object} source - where pulled content comes from: `readFile(key)` gives bytes as stored,
 *   `fileMode(key)` the Git mode, `secrets` the decrypted secret values, `plugins(key)` the plugin document.
 */
export async function applyPulls(engine, { actions, source, env }) {
  const failed = []
  const warnings = []
  // Deletions before writes of the same rank: on a disk that ignores case (macOS), renaming foo to
  // Foo arrives as "write Foo, delete foo", and deleting last would remove the file just written.
  const pulls = actions.filter(a => a.action === 'pull' || a.action === 'delete-local' || a.action === 'apply')
    .sort((a, b) => rank(a.key) - rank(b.key) || (a.action === 'delete-local' ? 0 : 1) - (b.action === 'delete-local' ? 0 : 1))
  const secretChanges = new Map()
  const secretKeys = []

  for (const { key, action, state, additive } of pulls) {
    if (engine.controller.signal.aborted) { failed.push(key); continue }
    if (action === 'apply' && key !== PLUGINS_FILE) continue
    if (key.startsWith('secret:')) {
      const id = key.slice(7)
      if (action === 'pull' && typeof source.secrets[id] !== 'string') {
        failed.push(key)
        warnings.push({ code: 'secret-missing', key, detail: '' })
        continue
      }
      secretChanges.set(id, action === 'pull' ? source.secrets[id] : undefined)
      secretKeys.push(key)
      continue
    }
    if (secretChanges.size > 0) await flushSecrets()
    try {
      if (key === PLUGINS_FILE) await pullPlugins(state ?? await source.plugins(key), additive === true)
      else await pullFile(key, action)
    } catch (error) {
      failed.push(key)
      warnings.push({ code: 'apply-failed', key, detail: message(error).slice(0, 300) })
      engine.logger?.warn?.('github-sync: could not apply', key, error)
    }
  }
  if (secretChanges.size > 0) await flushSecrets()
  return { failed, warnings }

  async function flushSecrets() {
    try {
      await applySecretItems({ credentials: engine.credentials, home: env.home, changes: secretChanges })
    } catch (error) {
      failed.push(...secretKeys)
      warnings.push({ code: 'secrets-failed', key: '', detail: message(error).slice(0, 300) })
    }
    secretChanges.clear()
    secretKeys.length = 0
  }

  async function pullFile(key, action) {
    const where = locate(key, env)
    if (where === undefined || where.special !== undefined) throw new Error('not a file this plugin manages')
    // A plugin's source files are deleted here only while its pulled entry still carries source:
    // a plugin that became a Git link, or left the list, keeps its folder as it is.
    if (where.plugin !== undefined && action === 'delete-local' && env.pulledFilePlugins?.has(where.plugin) !== true) return
    if (where.plugin !== undefined) await mkdir(where.root, { recursive: true })
    await assertPlainPath(where.root, where.path)
    // A local backup of everything this run may change was taken before any write.
    if (action === 'delete-local') {
      await rm(where.path, { force: true })
      // Empty folders go too, so a folder renamed only in case is written with its new name.
      for (let dir = dirname(where.path); dir.startsWith(`${where.root}/`); dir = dirname(dir)) {
        try { await rmdir(dir) } catch { break }
      }
      return
    }
    const bytes = decodeRemote(key, await source.readFile(key))
    await writeAtomic(where.path, bytes, { executable: source.fileMode(key) === '100755' })
  }

  async function pullPlugins(target, additive) {
    const problems = await applyPluginState({
      pluginManager: engine.pluginManager, profileDir: env.profileDir, selfName: env.selfName,
      target: structuredClone(target), additive, logger: engine.logger, fromPortable, home: env.userHome,
      // A linked plugin is cloned from its remote; a plugin without one got its files above.
      allowLocalRemotes: env.allowLocalRemotes,
      prepareLocal: (name, entry) => ensureLocalFolder(name, entry, engine.controller.signal, env.userHome, { allowLocalRemotes: env.allowLocalRemotes }),
    })
    if (problems.length > 0) {
      failed.push(PLUGINS_FILE)
      warnings.push(...problems)
    }
  }
}
