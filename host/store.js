/**
 * Per-machine data: settings and sync state under `$DSH_HOME/storages/github-sync`
 * (never synced), and the token and passphrase as one credentials record.
 */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { HOME, readOptional, writeAtomic } from './paths.js'

export const CREDENTIAL_KEY = 'github-sync/default'
/**
 * One automatic schedule, in minutes; 0 turns it off. At each tick this computer is backed
 * up locally (skipped when nothing changed) and, when connected, synced with GitHub, which
 * keeps only the latest state. Local edits still upload about a minute after they happen.
 */
export const INTERVALS = [0, 15, 60, 1440]
/** Local versions kept. GitHub keeps one, the latest. */
export const BACKUP_KEEP = [3, 7, 14, 30]
/** Values earlier versions saved, mapped to the nearest current choice. */
const MIGRATE = {
  interval: { 3: 15, 5: 15, 30: 60 },
  backupKeep: { 10: 7, 100: 30 },
}

export const DEFAULT_SETTINGS = {
  repo: null,
  login: null,
  interval: 60,
  mode: 'two-way',
  categories: { settings: true, secrets: true, skills: true, plugins: true },
  excludeSecrets: ['MAGPIE_GATEWAY_KEY'],
  backupKeep: 14,
  backupDir: null,
}

/**
 * Where local backups go unless the user picks a folder. Backups must outlive the folder they
 * back up: DSH's uninstall cleanup deletes ~/.dsh, so the default sits beside the DSH workspace
 * in ~/Documents/deepseek-harness when that folder exists.
 */
export function defaultBackupsDir(root) {
  const documents = join(HOME, 'Documents', 'deepseek-harness')
  return existsSync(documents) ? join(documents, 'backups') : join(root, 'backups')
}

export function parseRepo(text) {
  const match = /^\s*(?:https:\/\/github\.com\/|github:\/\/|git@github\.com:)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?\s*$/u.exec(String(text ?? ''))
  if (match === null || match[2] === '.' || match[2] === '..') return null
  return { owner: match[1], name: match[2], branch: 'main' }
}

export const repoKey = repo => `${repo.owner}/${repo.name}#${repo.branch}`.toLowerCase()

export class Store {
  constructor(root, credentials) {
    this.root = root
    this.credentials = credentials
    /** Read-modify-write of state.json, one at a time, so two writers never drop each other's fields. */
    this.stateQueue = Promise.resolve()
    /** Settings get the same protection: quick choices on the page can arrive together. */
    this.settingsQueue = Promise.resolve()
  }

  /** The folder local backups go to: the chosen one, else the default beside the workspace. */
  backupsDir(settings) {
    return settings?.backupDir ? settings.backupDir : defaultBackupsDir(this.root)
  }

  /** The folder version 2 wrote backups to by default, inside ~/.dsh. */
  get legacyBackupsDir() {
    return join(this.root, 'backups')
  }

  async readJson(name, fallback) {
    const bytes = await readOptional(join(this.root, name))
    if (bytes === undefined) return fallback
    try { return JSON.parse(bytes.toString('utf8')) } catch { return fallback }
  }

  async writeJson(name, value) {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await writeAtomic(join(this.root, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  }

  async settings() {
    const saved = await this.readJson('settings.json', {})
    const settings = { ...DEFAULT_SETTINGS, ...saved }
    // Settings written by version 1 kept two switches instead of categories.
    settings.categories = { ...DEFAULT_SETTINGS.categories, ...(saved.categories ?? {}) }
    if (saved.categories === undefined) {
      if (saved.syncSecrets === false) settings.categories.secrets = false
      if (saved.syncSkills === false) settings.categories.skills = false
    }
    delete settings.syncSecrets
    delete settings.syncSkills
    // Version 3 had separate sync and backup schedules. Keep the one that was chosen: a turned-off
    // backup schedule with sync on keeps sync's interval, and the reverse keeps backup's.
    if (saved.backupInterval !== undefined) {
      const sync = saved.interval ?? 0
      const backup = saved.backupInterval
      if (sync === 0 && backup > 0) settings.interval = backup >= 1440 ? 1440 : 60
    }
    delete settings.backupInterval
    for (const [field, map] of Object.entries(MIGRATE)) {
      if (map[settings[field]] !== undefined) settings[field] = map[settings[field]]
    }
    if (!INTERVALS.includes(settings.interval)) settings.interval = DEFAULT_SETTINGS.interval
    if (settings.mode !== 'backup-only') settings.mode = 'two-way'
    if (!Array.isArray(settings.excludeSecrets)) settings.excludeSecrets = DEFAULT_SETTINGS.excludeSecrets
    if (!BACKUP_KEEP.includes(settings.backupKeep)) settings.backupKeep = DEFAULT_SETTINGS.backupKeep
    if (typeof settings.backupDir !== 'string' || !isAbsolute(settings.backupDir)) settings.backupDir = null
    return settings
  }

  /** Merge validated fields into the saved settings, one writer at a time. */
  updateSettings(patch) {
    const work = this.settingsQueue.then(() => this.applySettings(patch))
    this.settingsQueue = work.catch(() => {})
    return work
  }

  async applySettings(patch) {
    const next = await this.settings()
    const pick = (field, allowed) => {
      if (patch[field] === undefined) return
      if (!allowed.includes(patch[field])) throw new RangeError(`${field} must be one of ${allowed.join(', ')}`)
      next[field] = patch[field]
    }
    pick('interval', INTERVALS)
    pick('mode', ['two-way', 'backup-only'])
    pick('backupKeep', BACKUP_KEEP)
    if (patch.categories !== undefined) {
      for (const [category, on] of Object.entries(patch.categories)) {
        if (!Object.hasOwn(DEFAULT_SETTINGS.categories, category)) throw new RangeError(`unknown category ${category}`)
        if (typeof on !== 'boolean') throw new TypeError(`${category} must be a boolean`)
        next.categories[category] = on
      }
    }
    if (patch.backupDir !== undefined) {
      if (patch.backupDir !== null && (typeof patch.backupDir !== 'string' || !isAbsolute(patch.backupDir))) {
        throw new TypeError('backupDir must be an absolute path')
      }
      next.backupDir = patch.backupDir === null ? null : resolve(patch.backupDir.replace(/^~(?=\/|$)/u, HOME))
    }
    if (patch.repo !== undefined) next.repo = patch.repo
    if (patch.login !== undefined) next.login = patch.login
    await this.writeJson('settings.json', next)
    return next
  }

  async state() {
    return this.readJson('state.json', {})
  }

  async saveState(state) {
    await this.updateState(() => state)
  }

  /**
   * Change the saved state with `fn(current) => next`, queued behind every other state write.
   * A route that closes a notice and a sync that finishes at the same moment both keep their change.
   */
  updateState(fn) {
    const work = this.stateQueue.then(async () => {
      const next = await fn(await this.state())
      if (next !== undefined) await this.writeJson('state.json', next)
      return next
    })
    this.stateQueue = work.catch(() => {})
    return work
  }

  async secrets() {
    if (this.credentials === undefined) return {}
    const record = await this.credentials.readRecord(CREDENTIAL_KEY)
    const payload = record?.kind === 'grant' ? record.payload : undefined
    return payload !== null && typeof payload === 'object' ? payload : {}
  }

  async saveSecrets(patch) {
    if (this.credentials === undefined) throw new Error('The credentials service is not available in this profile.')
    await this.credentials.modifyRecord(CREDENTIAL_KEY, async (current) => {
      const payload = current?.kind === 'grant' && current.payload !== null && typeof current.payload === 'object' ? current.payload : {}
      return { kind: 'grant', payload: { ...payload, ...patch } }
    })
  }

  /** Forget the GitHub connection; local backups, the passphrase and categories stay. */
  async forget() {
    await this.saveSecrets({ token: '' })
    await this.updateSettings({ repo: null, login: null })
    await this.updateState(state => ({ lastBackup: state.lastBackup }))
  }
}
