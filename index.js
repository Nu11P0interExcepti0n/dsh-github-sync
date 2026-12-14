/**
 * Host half of GitHub sync. Routes (inside Connection's authentication fence):
 *   GET  status                     connection, settings, last result, conflicts, local backups
 *   POST connect      {token?, repo?, passphrase?}
 *   POST settings     {interval?, mode?, categories?, backupKeep?, backupDir?, passphrase?}
 *   POST preview                    plan only; waits for the result
 *   POST sync | merge | restore     started in the background; poll status
 *   POST resolve      {choice}      'local' | 'remote' for every pending conflict
 *   POST dismiss                    keep a found backup's prompt for later
 *   POST disconnect                 forget the token; local backups stay
 *   POST backup                     write a local backup now
 *   GET  export?categories=a,b&encrypt=1   download a .dshbackup file
 *   POST inspect      file bytes, ?passphrase via header   describe an archive before importing
 *   POST import       file bytes, ?categories=   apply an archive file
 *   POST restore-local {name, categories}       apply one local backup
 *   POST choose-folder              native folder chooser for the backup folder
 *   POST reveal                     open the backup folder in Finder
 */
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describeArchive, moveBackups, openArchive, packArchive, readHeader, snapshotBody, EXTENSION } from './host/archive.js'
import { SyncEngine, SyncError } from './host/engine.js'
import { GitHubError } from './host/github.js'
import { CATEGORIES, summarize } from './host/items.js'
import { dshHome, stamp, tildify } from './host/paths.js'
import { fingerprint, inventory } from './host/inventory.js'
import { realDir } from './host/plugins.js'
import { Store } from './host/store.js'
import { createSyncTool } from './host/tool.js'

export const inject = ['connection', 'credentials']

const PACKAGE = '@local/dsh-github-sync'
const BASE = '/api/github-sync'
const HOST_VERSION = 2
const TICK_MS = 20_000
const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024

const NO_STORE = { 'cache-control': 'no-store' }
const json = (status, body) => Response.json(body, { status, headers: NO_STORE })

function errorStatus(error) {
  if (error instanceof SyncError) return error.code === 'busy' ? 409 : error.code === 'not-connected' ? 412 : 400
  if (error instanceof GitHubError) return 502
  if (error instanceof RangeError || error instanceof TypeError) return 400
  return 500
}

const errorBody = error => ({ code: error?.code ?? 'failed', message: error instanceof Error ? error.message : String(error) })

/** Categories from a comma list or an object; unknown names are refused. */
function parseCategories(value) {
  const names = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',').filter(Boolean) : null
  if (names === null) {
    if (value !== null && typeof value === 'object') return Object.fromEntries(CATEGORIES.map(c => [c, value[c] === true]))
    throw new SyncError('bad-categories', 'Choose what to include.')
  }
  for (const name of names) if (!CATEGORIES.includes(name)) throw new SyncError('bad-categories', `Unknown category ${name}.`)
  if (names.length === 0) throw new SyncError('bad-categories', 'Choose at least one category.')
  return Object.fromEntries(CATEGORIES.map(c => [c, names.includes(c)]))
}

export function apply(ctx, config = {}) {
  const home = dshHome()
  const profileDir = process.env.DSH_PROFILE_DIR || join(home, 'profiles', process.env.DSH_PROFILE || 'desktop')
  const store = new Store(join(home, 'storages', 'github-sync'), ctx.credentials)
  const options = {
    apiBase: config.apiBase ?? 'https://api.github.com',
    requestTimeoutMs: config.requestTimeoutMs ?? 30_000,
    maxFileBytes: config.maxFileBytes ?? 5 * 1024 * 1024,
    startupDelayMs: config.startupDelayMs ?? 30_000,
  }
  let engine
  const ready = realDir(dirname(fileURLToPath(import.meta.url))).then((selfDir) => {
    engine = new SyncEngine({ store, credentials: ctx.credentials, logger: ctx.logger, home, profileDir, selfName: PACKAGE, selfDir, config: options })
    Object.defineProperty(engine, 'pluginManager', { get: () => ctx.get('pluginManager') })
    return engine
  })

  let lastAttempt = 0
  async function run(kind, input) {
    const current = await ready
    if (kind === 'sync' || kind === 'merge' || kind === 'restore' || kind === 'resolve') lastAttempt = Date.now()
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
    const backups = await current.localBackups(settings).list()
    return {
      version: HOST_VERSION,
      connected,
      login: settings.login ?? null,
      repo: settings.repo,
      settings: {
        interval: settings.interval, mode: settings.mode, categories: settings.categories, excludeSecrets: settings.excludeSecrets,
        backupKeep: settings.backupKeep,
      },
      hasPassphrase: typeof secrets.passphrase === 'string' && secrets.passphrase !== '',
      running: current.currentKind,
      lastSync: state.lastSync ?? null,
      lastResult: state.lastResult ?? null,
      pendingChoice: state.pendingChoice ?? null,
      conflicts: summarize(state.conflicts ?? []),
      backupDir: tildify(store.backupsDir(settings)),
      backupDirCustom: settings.backupDir !== null,
      backups: backups.slice(0, 100),
      lastBackup: state.lastBackup ?? null,
      backupError: state.backupError ?? null,
      // The next scheduled run: GitHub's when connected, else the next local backup.
      nextCheckAt: settings.interval === 0 ? null
        : connected && state.pendingChoice === undefined && lastAttempt > 0 ? new Date(lastAttempt + settings.interval * 60_000).toISOString()
          : !connected && (state.lastBackupCheck ?? state.lastBackup) ? new Date(Date.parse(state.lastBackupCheck ?? state.lastBackup) + settings.interval * 60_000).toISOString()
            : null,
      canChooseFolder: ctx.get('directoryPicker')?.capability?.().kind === 'native',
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

  async function readArchiveRequest(request) {
    const bytes = Buffer.from(await request.arrayBuffer())
    if (bytes.length === 0) throw new SyncError('bad-archive', 'Choose a backup file.')
    if (bytes.length > MAX_ARCHIVE_BYTES) throw new SyncError('bad-archive', 'The file is too large.')
    const document = readHeader(bytes)
    const passphrase = decodeURIComponent(request.headers.get('x-sync-passphrase') ?? '')
    return { document, passphrase }
  }

  const routes = [
    ['status', 'GET', () => status()],
    ['inventory', 'GET', async () => {
      const current = await ready
      const settings = await store.settings()
      let bundles = null
      try { bundles = await current.pluginManager?.listBundles() ?? null } catch { /* plugin names fall back to package names */ }
      return inventory(current.env(settings), bundles)
    }],
    ['connect', 'POST', async (request) => {
      const current = await ready
      if (current.busy) throw new SyncError('busy', 'A sync is already running.')
      const result = await current.connect(await readBody(request))
      // An empty or new repository gets its first backup at once; an existing backup waits for the user.
      const first = result.firstConnect && !result.remoteHasData
      if (first) void run('sync').catch(() => {})
      return { ...result, status: { ...await status(), running: first ? 'sync' : current.currentKind } }
    }],
    ['settings', 'POST', async (request) => {
      const body = await readBody(request)
      const patch = {}
      for (const field of ['interval', 'mode', 'backupKeep', 'backupDir']) if (body[field] !== undefined) patch[field] = body[field]
      if (body.categories !== undefined) {
        if (body.categories === null || typeof body.categories !== 'object') throw new SyncError('bad-categories', 'Choose what to sync.')
        patch.categories = body.categories
      }
      if (typeof body.passphrase === 'string' && body.passphrase !== '') {
        const current = await ready
        const secrets = await store.secrets()
        const settings = await store.settings()
        if (typeof secrets.token === 'string' && secrets.token !== '' && settings.repo !== null) {
          const remote = await current.readRemote(current.client(secrets.token), settings.repo)
          await current.checkPassphrase(body.passphrase, remote.manifest)
        }
        await store.saveSecrets({ passphrase: body.passphrase })
      }
      await store.updateSettings(patch)
      return status()
    }],
    ['passphrase', 'POST', async (request) => {
      const body = await readBody(request)
      const current = await ready
      const result = await current.changePassphrase({ current: typeof body.current === 'string' ? body.current : '', next: body.next })
      return { ...result, status: await status() }
    }],
    ['dismiss-result', 'POST', async () => {
      const state = await store.state()
      if (state.lastResult) await store.saveState({ ...state, lastResult: { ...state.lastResult, dismissed: true } })
      return status()
    }],
    ['preview', 'POST', async request => run('preview', { details: (await readBody(request)).details === true })],
    ['sync', 'POST', () => start('sync')],
    ['merge', 'POST', async (request) => {
      const choice = (await readBody(request)).choice
      return start('merge', choice === undefined ? {} : { choice })
    }],
    ['restore', 'POST', () => start('restore')],
    ['resolve', 'POST', async request => start('resolve', { choice: (await readBody(request)).choice })],
    ['dismiss', 'POST', async () => {
      const state = await store.state()
      if (state.pendingChoice) await store.saveState({ ...state, pendingChoice: { ...state.pendingChoice, dismissed: true } })
      return status()
    }],
    ['undismiss', 'POST', async () => {
      const state = await store.state()
      if (state.pendingChoice) await store.saveState({ ...state, pendingChoice: { ...state.pendingChoice, dismissed: false } })
      return status()
    }],
    ['disconnect', 'POST', async () => {
      const current = await ready
      if (current.busy) throw new SyncError('busy', 'A sync is already running.')
      await store.forget()
      return status()
    }],
    ['backup', 'POST', async () => {
      const result = await run('backup', { reason: 'manual' })
      return { ...result, status: await status() }
    }],
    ['export', 'GET', async (request) => {
      const current = await ready
      const params = new URL(request.url).searchParams
      const categories = parseCategories(params.get('categories') ?? '')
      const settings = await store.settings()
      const secrets = await store.secrets()
      const encrypt = params.get('encrypt') === '1'
      if (categories.secrets && !encrypt) categories.secrets = false
      if (encrypt && !(typeof secrets.passphrase === 'string' && secrets.passphrase !== '')) {
        throw new SyncError('need-passphrase', 'Set a sync passphrase to export API keys.')
      }
      const env = current.env(settings, categories)
      env.optionalBundles = await current.optionalBundles()
      const bytes = await packArchive(await snapshotBody(env), encrypt ? secrets.passphrase : undefined)
      return new Response(bytes, {
        status: 200,
        headers: {
          ...NO_STORE, 'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="dsh-backup-${stamp()}${EXTENSION}"`,
        },
      })
    }],
    ['inspect', 'POST', async (request) => {
      const { document, passphrase } = await readArchiveRequest(request)
      if (document.encrypted && passphrase === '') return { ...describeArchive(document, undefined), needsPassphrase: true }
      return { ...describeArchive(document, await openArchive(document, passphrase)), needsPassphrase: false }
    }],
    ['import', 'POST', async (request) => {
      const { document, passphrase } = await readArchiveRequest(request)
      const categories = parseCategories(new URL(request.url).searchParams.get('categories') ?? '')
      const body = await openArchive(document, passphrase)
      return run('apply-archive', { body, categories, label: 'file' })
    }],
    ['restore-local', 'POST', async (request) => {
      const current = await ready
      const input = await readBody(request)
      const settings = await store.settings()
      const document = readHeader(await current.localBackups(settings).read(String(input.name ?? '')))
      const categories = parseCategories(input.categories ?? '')
      const secrets = await store.secrets()
      const body = await openArchive(document, typeof input.passphrase === 'string' && input.passphrase !== '' ? input.passphrase : secrets.passphrase)
      return run('apply-archive', { body, categories, label: input.name })
    }],
    ['inspect-local', 'POST', async (request) => {
      const current = await ready
      const input = await readBody(request)
      const document = readHeader(await current.localBackups(await store.settings()).read(String(input.name ?? '')))
      const secrets = await store.secrets()
      const passphrase = typeof input.passphrase === 'string' && input.passphrase !== '' ? input.passphrase : secrets.passphrase
      try {
        return { ...describeArchive(document, await openArchive(document, passphrase)), needsPassphrase: false }
      } catch (error) {
        if (error?.code === 'archive-passphrase' || error?.code === 'wrong-passphrase') return { ...describeArchive(document, undefined), needsPassphrase: true }
        throw error
      }
    }],
    ['choose-folder', 'POST', async (request) => {
      const picker = ctx.get('directoryPicker')?.capability?.()
      if (picker?.kind !== 'native') throw new SyncError('no-picker', 'This computer has no folder chooser; type the path instead.')
      const path = await picker.pick(request.signal)
      if (path === null) return status()
      await mkdir(path, { recursive: true })
      await store.updateSettings({ backupDir: path })
      return status()
    }],
    ['reveal', 'POST', async () => {
      const dir = store.backupsDir(await store.settings())
      await mkdir(dir, { recursive: true })
      await new Promise((resolve) => { execFile('/usr/bin/open', [dir], () => resolve()) })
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
          const result = await handler(request)
          return result instanceof Response ? result : json(200, result)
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

  // Backups written before version 3 lived inside ~/.dsh; move them to the current default folder once.
  ctx.effect(() => {
    void (async () => {
      const settings = await store.settings()
      const target = store.backupsDir(settings)
      if (settings.backupDir !== null || target === store.legacyBackupsDir) return
      const moved = await moveBackups(store.legacyBackupsDir, target)
      if (moved > 0) ctx.logger?.info?.(`github-sync: moved ${moved} local backups to ${target}`)
    })().catch(error => ctx.logger?.warn?.('github-sync: could not move old backups', error))
    return () => {}
  }, 'github-sync: backup folder migration')

  /**
   * Every 20 s, once the startup delay has passed. One schedule (`interval`) drives both:
   * - when it is due: a local backup (skipped when nothing changed), then, when connected,
   *   a GitHub sync that brings in other computers' changes;
   * - between ticks, a local edit that stayed unchanged for one more check uploads to GitHub
   *   within about a minute.
   */
  let syncedPrint
  let seenPrint
  ctx.effect(() => {
    let stopped = false
    const startedAt = Date.now()
    const tick = async () => {
      const current = await ready
      if (current.busy) return
      const settings = await store.settings()
      if (settings.interval === 0) return
      const state = await store.state()
      const every = settings.interval * 60_000
      const lastBackup = Date.parse(state.lastBackupCheck ?? state.lastBackup ?? '') || 0
      if (Date.now() - lastBackup >= every) {
        await run('backup', { reason: 'auto' }).catch(error => ctx.logger?.warn?.('github-sync: automatic backup failed', error))
        return
      }
      if (settings.repo === null) return
      // A backup made on another computer waits for Restore or Merge; automatic sync never decides that.
      if (state.pendingChoice !== undefined) return
      const secrets = await store.secrets()
      if (typeof secrets.token !== 'string' || secrets.token === '') return
      const print = await fingerprint(current.env(settings))
      const due = lastAttempt === 0 || Date.now() - lastAttempt >= every
      const changed = syncedPrint !== undefined && print !== syncedPrint && print === seenPrint
      seenPrint = print
      if (!due && !changed) return
      await run('sync').catch(() => {})
      // What the sync itself wrote is the new baseline, so a pull does not trigger another sync.
      syncedPrint = await fingerprint(current.env(await store.settings()))
      seenPrint = syncedPrint
    }
    const timer = setInterval(() => {
      if (stopped || Date.now() - startedAt < options.startupDelayMs) return
      void tick().catch(error => ctx.logger?.warn?.('github-sync: automatic check failed', error))
    }, TICK_MS)
    timer.unref?.()
    return () => {
      stopped = true
      clearInterval(timer)
      engine?.dispose()
    }
  }, 'github-sync: automatic sync and backup')
}
