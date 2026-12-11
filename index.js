/**
 * Host half of GitHub sync. Routes (inside Connection's authentication fence):
 *   GET  /api/github-sync/status       connection, settings, last result, conflicts
 *   POST /api/github-sync/connect      {token, repo?, passphrase?}
 *   POST /api/github-sync/settings     {interval?, mode?, syncSecrets?, syncSkills?, passphrase?}
 *   POST /api/github-sync/preview      plan only; waits for the result
 *   POST /api/github-sync/sync         202; poll status
 *   POST /api/github-sync/restore      202; GitHub's version of every differing item
 *   POST /api/github-sync/resolve      {choice: 'local'|'remote'}; 202
 *   POST /api/github-sync/disconnect   forget the token, passphrase and sync state
 *   POST /api/github-sync/reveal       open the local backups folder
 */
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SyncEngine, SyncError } from './host/engine.js'
import { GitHubError } from './host/github.js'
import { summarize } from './host/items.js'
import { dshHome, toPortable } from './host/paths.js'
import { realDir } from './host/plugins.js'
import { Store } from './host/store.js'
import { createSyncTool } from './host/tool.js'

export const inject = ['connection', 'credentials']

const PACKAGE = '@local/dsh-github-sync'
const BASE = '/api/github-sync'
const HOST_VERSION = 1
const TICK_MS = 20_000

const NO_STORE = { 'cache-control': 'no-store' }
const json = (status, body) => Response.json(body, { status, headers: NO_STORE })

function errorStatus(error) {
  if (error instanceof SyncError) return error.code === 'busy' ? 409 : error.code === 'not-connected' ? 412 : 400
  if (error instanceof GitHubError) return 502
  if (error instanceof RangeError || error instanceof TypeError) return 400
  return 500
}

const errorBody = error => ({
  code: error?.code ?? 'failed',
  message: error instanceof Error ? error.message : String(error),
})

export function apply(ctx, config = {}) {
  const home = dshHome()
  const profileDir = process.env.DSH_PROFILE_DIR || join(home, 'profiles', process.env.DSH_PROFILE || 'desktop')
  const store = new Store(join(home, 'storages', 'github-sync'), ctx.credentials)
  const options = {
    apiBase: config.apiBase ?? 'https://api.github.com',
    requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
    maxFileBytes: config.maxFileBytes ?? 5 * 1024 * 1024,
    keepBackups: config.keepBackups ?? 20,
    startupDelayMs: config.startupDelayMs ?? 30_000,
  }
  const selfDirPromise = realDir(dirname(fileURLToPath(import.meta.url)))
  let engine
  const ready = selfDirPromise.then((selfDir) => {
    engine = new SyncEngine({
      store, credentials: ctx.credentials, logger: ctx.logger, home, profileDir, selfName: PACKAGE, selfDir, config: options,
    })
    Object.defineProperty(engine, 'pluginManager', { get: () => ctx.get('pluginManager') })
    return engine
  })

  let lastAttempt = 0
  async function run(kind, input) {
    const current = await ready
    if (kind !== 'preview') lastAttempt = Date.now()
    return current.run(kind, input)
  }
  /** Start an operation in the background; its outcome lands in the saved state. */
  async function start(kind, input) {
    const current = await ready
    if (current.busy) throw new SyncError('busy', 'A sync is already running.')
    void run(kind, input).catch(error => ctx.logger?.warn?.(`github-sync: ${kind} failed:`, error?.message ?? error))
    return { started: kind }
  }

  async function status() {
    const current = await ready
    const [settings, secrets, state] = await Promise.all([store.settings(), store.secrets(), store.state()])
    const connected = settings.repo !== null && typeof secrets.token === 'string' && secrets.token !== ''
    const interval = settings.interval * 60_000
    return {
      version: HOST_VERSION,
      connected,
      login: settings.login ?? null,
      repo: settings.repo,
      settings: {
        interval: settings.interval, mode: settings.mode, syncSecrets: settings.syncSecrets,
        syncSkills: settings.syncSkills, excludeSecrets: settings.excludeSecrets,
      },
      hasPassphrase: typeof secrets.passphrase === 'string' && secrets.passphrase !== '',
      running: current.currentKind,
      lastSync: state.lastSync ?? null,
      lastResult: state.lastResult ?? null,
      pendingChoice: state.pendingChoice ?? null,
      conflicts: summarize(state.conflicts ?? []),
      nextSyncAt: connected && interval > 0 ? new Date(Math.max(Date.now(), lastAttempt + interval)).toISOString() : null,
      backupsDir: store.backupsDir,
      pluginDir: toPortable(current.selfDir).replace('{{DSH_SYNC_HOME}}', '~'),
    }
  }

  async function readBody(request) {
    try {
      const body = await request.json()
      return body !== null && typeof body === 'object' ? body : {}
    } catch {
      return {}
    }
  }

  const routes = [
    ['status', 'GET', () => status()],
    ['connect', 'POST', async (request) => {
      const current = await ready
      if (current.busy) throw new SyncError('busy', 'A sync is already running.')
      const result = await current.connect(await readBody(request))
      // An empty or new repository gets its first backup at once; an existing backup waits for the user.
      if (result.firstConnect && !result.remoteHasData) void run('sync').catch(() => {})
      return { ...result, status: { ...await status(), running: result.firstConnect && !result.remoteHasData ? 'sync' : current.currentKind } }
    }],
    ['settings', 'POST', async (request) => {
      const body = await readBody(request)
      const patch = {}
      for (const field of ['interval', 'mode', 'syncSecrets', 'syncSkills']) if (body[field] !== undefined) patch[field] = body[field]
      if (typeof body.passphrase === 'string' && body.passphrase !== '') {
        const current = await ready
        const secrets = await store.secrets()
        if (typeof secrets.token === 'string' && (await store.settings()).repo !== null) {
          const remote = await current.readRemote(current.client(secrets.token), (await store.settings()).repo)
          await current.checkPassphrase(body.passphrase, remote.manifest)
        }
        await store.saveSecrets({ passphrase: body.passphrase })
        if (patch.syncSecrets === undefined) patch.syncSecrets = true
      }
      if (patch.syncSecrets === true && typeof body.passphrase !== 'string' && !(await status()).hasPassphrase) {
        throw new SyncError('need-passphrase', 'Set a sync passphrase to sync API keys.')
      }
      await store.updateSettings(patch)
      return status()
    }],
    ['preview', 'POST', () => run('preview')],
    ['sync', 'POST', () => start('sync')],
    ['merge', 'POST', () => start('merge')],
    ['restore', 'POST', () => start('restore')],
    ['dismiss', 'POST', async () => {
      // "Later": keep the backup untouched and leave automatic sync paused until a choice is made.
      const state = await store.state()
      await store.saveState({ ...state, pendingChoice: { ...state.pendingChoice, dismissed: true } })
      return status()
    }],
    ['resolve', 'POST', async request => start('resolve', { choice: (await readBody(request)).choice })],
    ['disconnect', 'POST', async () => {
      const current = await ready
      if (current.busy) throw new SyncError('busy', 'A sync is already running.')
      await store.forget()
      return status()
    }],
    ['reveal', 'POST', async () => {
      await mkdir(store.backupsDir, { recursive: true })
      await new Promise((resolve) => { execFile('/usr/bin/open', [store.backupsDir], () => resolve()) })
      return { ok: true }
    }],
  ]
  for (const [name, method, handler] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: `${BASE}/${name}`,
      methods: [method],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          return json(200, await handler(request))
        } catch (error) {
          if (!(error instanceof SyncError)) ctx.logger?.warn?.(`github-sync: ${name} failed`, error)
          return json(errorStatus(error), { error: errorBody(error) })
        }
      },
    }), `github-sync: ${name} route`)
  }

  ctx.inject(['tools'], (sub) => {
    sub.effect(() => sub.tools.register(createSyncTool({ status, run })), 'github-sync: tool')
  })

  // Automatic sync: check every 20 s whether the chosen interval has passed since the last attempt.
  ctx.effect(() => {
    let stopped = false
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (stopped || Date.now() - startedAt < options.startupDelayMs) return
      void (async () => {
        const current = await ready
        if (current.busy) return
        const settings = await store.settings()
        if (settings.repo === null || settings.interval === 0) return
        const state = await store.state()
        // A backup made on another computer waits for Restore or Merge; automatic sync never decides that.
        if (state.pendingChoice !== undefined) return
        if (lastAttempt === 0) lastAttempt = Date.parse(state.lastResult?.at ?? '') || 1
        if (Date.now() - lastAttempt < settings.interval * 60_000) return
        const secrets = await store.secrets()
        if (typeof secrets.token !== 'string' || secrets.token === '') return
        await run('sync').catch(() => {})
      })().catch(error => ctx.logger?.warn?.('github-sync: automatic sync check failed', error))
    }, TICK_MS)
    timer.unref?.()
    return () => {
      stopped = true
      clearInterval(timer)
      engine?.dispose()
    }
  }, 'github-sync: automatic sync')
}
