/**
 * What a sync would change, item by item, with the content difference of each:
 * line diffs for text files, added and removed plugins for the plugin list, and only
 * the kind of change for API keys. Each diff reads from the side that changes:
 * a pull shows this computer now → after, a push shows GitHub now → after, and a
 * conflict shows GitHub's version → this computer's version.
 */
import { pluginDiff, textDiff } from './diff.js'
import { PLUGINS_FILE, describe, isText } from './items.js'
import { HOME_MARKER } from './paths.js'

const MAX_FETCH = 60
const MAX_BYTES = 512 * 1024
const TOTAL_LINES = 3000
const ORDER = { conflict: 0, pull: 1, push: 2, 'delete-local': 3, 'delete-remote': 4 }
const EMPTY = Buffer.alloc(0)
const NO_PLUGINS = { dependencies: {}, bundles: [] }
const display = text => text.split(`${HOME_MARKER}/`).join('~/')

/**
 * @param ownPlugins - this computer's plugin list before a first merge replaced it with both lists.
 */
export async function previewDetails({ gh, repo, local, remote, actions, conflicts, ownPlugins }) {
  const budget = { lines: TOTAL_LINES }
  const cache = new Map()
  let fetches = 0
  const remoteBytes = async (key) => {
    const item = remote.get(key)
    if (item === undefined) return EMPTY
    if (cache.has(key)) return cache.get(key)
    if (fetches >= MAX_FETCH) return null
    fetches += 1
    const bytes = await gh.blob(repo, item.sha)
    cache.set(key, bytes)
    return bytes
  }
  const remoteJson = async (key) => {
    if (!remote.has(key)) return NO_PLUGINS
    const bytes = await remoteBytes(key)
    if (bytes === null) return null
    try { return JSON.parse(bytes.toString('utf8')) } catch { return NO_PLUGINS }
  }

  async function diffFor({ key, action, state }) {
    if (key.startsWith('secret:')) {
      const change = action === 'delete-local' || action === 'delete-remote' ? 'removed'
        : action === 'push' ? (remote.has(key) ? 'changed' : 'added')
          : action === 'pull' ? (local.has(key) ? 'changed' : 'added') : 'changed'
      return { type: 'secret', change }
    }
    if (key === PLUGINS_FILE) {
      const github = await remoteJson(key)
      if (github === null) return { type: 'skipped' }
      const mine = ownPlugins ?? local.get(key)?.state ?? NO_PLUGINS
      const next = local.get(key)?.state ?? mine
      if (action === 'pull') return pluginDiff(mine, state ?? github)
      if (action === 'push') return pluginDiff(github, next)
      if (action === 'delete-remote') return pluginDiff(github, NO_PLUGINS)
      if (action === 'delete-local') return pluginDiff(mine, NO_PLUGINS)
      return pluginDiff(github, mine)
    }
    const mine = local.get(key)?.bytes ?? EMPTY
    const github = action === 'delete-local' ? EMPTY : await remoteBytes(key)
    if (github === null) return { type: 'skipped' }
    const [from, to] = action === 'push' ? [github, mine]
      : action === 'pull' ? [mine, github]
        : action === 'delete-remote' ? [github, EMPTY]
          : action === 'delete-local' ? [mine, EMPTY]
            : [github, mine]
    if (from.length > MAX_BYTES || to.length > MAX_BYTES) return { type: 'large' }
    if (!isText(from) || !isText(to)) return { type: 'binary' }
    const diff = textDiff(from.toString('utf8'), to.toString('utf8'), budget)
    for (const hunk of diff.hunks) for (const line of hunk.lines) line.s = display(line.s)
    return { ...diff, newFile: from.length === 0, deletedFile: to.length === 0 }
  }

  const entries = []
  for (const { key, action, state } of actions) {
    // A first merge pushes both computers' plugins and applies them here: shown as one upload and one download.
    entries.push({ key, action: action === 'apply' ? 'pull' : action, state })
  }
  for (const key of conflicts) entries.push({ key, action: 'conflict' })
  entries.sort((a, b) => ORDER[a.action] - ORDER[b.action] || a.key.localeCompare(b.key))

  const details = []
  for (const entry of entries) {
    const { kind, name } = describe(entry.key)
    const detail = { key: entry.key, action: entry.action, kind, name }
    const skill = /^home\/skills\/[^/]+\/(.+)$/u.exec(entry.key)
    if (skill !== null) detail.file = skill[1]
    detail.diff = await diffFor(entry)
    details.push(detail)
  }
  return details
}
