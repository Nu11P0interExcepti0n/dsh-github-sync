/**
 * Per-machine data: settings and sync state under `$DSH_HOME/storages/github-sync`
 * (never synced), and the token and passphrase as one credentials record.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readOptional, writeAtomic } from './paths.js'

export const CREDENTIAL_KEY = 'github-sync/default'
export const INTERVALS = [0, 3, 15, 30, 60]

export const DEFAULT_SETTINGS = {
  repo: null,
  login: null,
  interval: 15,
  mode: 'two-way',
  syncSecrets: true,
  syncSkills: true,
  excludeSecrets: ['MAGPIE_GATEWAY_KEY'],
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
  }

  get backupsDir() {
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
    if (!INTERVALS.includes(settings.interval)) settings.interval = DEFAULT_SETTINGS.interval
    if (settings.mode !== 'backup-only') settings.mode = 'two-way'
    if (!Array.isArray(settings.excludeSecrets)) settings.excludeSecrets = DEFAULT_SETTINGS.excludeSecrets
    return settings
  }

  /** Merge validated fields into the saved settings. */
  async updateSettings(patch) {
    const current = await this.settings()
    const next = { ...current }
    if (patch.interval !== undefined) {
      if (!INTERVALS.includes(patch.interval)) throw new RangeError('interval must be one of 0, 3, 15, 30, 60')
      next.interval = patch.interval
    }
    if (patch.mode !== undefined) {
      if (patch.mode !== 'two-way' && patch.mode !== 'backup-only') throw new RangeError('mode must be two-way or backup-only')
      next.mode = patch.mode
    }
    for (const field of ['syncSecrets', 'syncSkills']) {
      if (patch[field] !== undefined) {
        if (typeof patch[field] !== 'boolean') throw new TypeError(`${field} must be a boolean`)
        next[field] = patch[field]
      }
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
    await this.writeJson('state.json', state)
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

  async forget() {
    await this.credentials?.deleteRecord(CREDENTIAL_KEY)
    const settings = await this.settings()
    await this.writeJson('settings.json', { ...settings, repo: null })
    await this.saveState({})
  }
}
