/**
 * Apply pulled items in dependency order: plugin sources (cloning a missing folder
 * first), other files, secrets, installed plugins, and the profile patch last because
 * writing it recomposes the profile.
 */
import { PLUGINS_FILE, PROFILE_PATCH, assertPlainPath, decodeRemote, locate } from './items.js'
import { fromPortable, lstatOptional, writeAtomic } from './paths.js'
import { applyPluginState, cloneIfMissing } from './plugins.js'
import { applySecretItems } from './secrets.js'

const rank = key => (key === PROFILE_PATCH ? 4 : key === PLUGINS_FILE ? 3 : key.startsWith('secret:') ? 2 : key.startsWith('plugins/local/') ? 0 : 1)

const message = error => (error instanceof Error ? error.message : String(error))

export async function applyPulls(engine, gh, repo, { actions, remote, remoteSecrets, env, manifest, backups }) {
  const failed = []
  const warnings = []
  const pulls = actions.filter(a => a.action === 'pull' || a.action === 'delete-local' || a.action === 'apply')
    .sort((a, b) => rank(a.key) - rank(b.key))
  const cloned = new Set()
  const secretChanges = new Map()
  const secretKeys = []

  for (const { key, action, state } of pulls) {
    if (engine.controller.signal.aborted) { failed.push(key); continue }
    if (key.startsWith('secret:')) {
      const id = key.slice(7)
      if (action === 'pull' && typeof remoteSecrets[id] !== 'string') {
        failed.push(key)
        warnings.push({ code: 'secret-missing', key, detail: '' })
        continue
      }
      secretChanges.set(id, action === 'pull' ? remoteSecrets[id] : undefined)
      secretKeys.push(key)
      continue
    }
    if (secretChanges.size > 0) await flushSecrets()
    try {
      if (key === PLUGINS_FILE) await pullPlugins(key, state)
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
      await applySecretItems({ credentials: engine.credentials, home: env.home, changes: secretChanges, backups })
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
    if (where.plugin !== undefined && !cloned.has(where.plugin)) {
      cloned.add(where.plugin)
      const git = manifest?.plugins?.[where.plugin]?.git
      if (await lstatOptional(where.root) === undefined && git !== undefined && await cloneIfMissing(where.root, git, engine.controller.signal)) {
        engine.logger?.info?.('github-sync: cloned', git, 'into', where.root)
      }
    }
    await assertPlainPath(where.root, where.path)
    if (action === 'delete-local') {
      await backups.remove(where.path)
      return
    }
    const entry = remote.get(key)
    const bytes = decodeRemote(key, await gh.blob(repo, entry.sha))
    await backups.save(where.path)
    await writeAtomic(where.path, bytes, { executable: entry.mode === '100755' })
  }

  async function pullPlugins(key, given) {
    const target = given !== undefined ? structuredClone(given) : JSON.parse((await gh.blob(repo, remote.get(key).sha)).toString('utf8'))
    for (const entry of Object.values(target.dependencies ?? {})) {
      if (typeof entry?.spec === 'string') entry.spec = fromPortable(entry.spec)
    }
    const problems = await applyPluginState({
      pluginManager: engine.pluginManager, profileDir: env.profileDir, selfName: env.selfName, target, logger: engine.logger,
    })
    if (problems.length > 0) {
      failed.push(key)
      warnings.push(...problems)
    }
  }
}
