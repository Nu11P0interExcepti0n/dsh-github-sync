/**
 * Three-way comparison of local items, remote items and the hashes both sides had at
 * the last successful sync on this machine.
 */
import { PROTECTED, categoryOf } from './items.js'

/**
 * @param {object} input
 * @param {Map} input.local - key to { hash }.
 * @param {Map} input.remote - key to { hash }.
 * @param {Map|null} input.base - key to hash at the last sync, or null before the first one.
 * @param {'two-way'|'backup-only'} input.mode
 * @param {'remote'|undefined} input.restore - make this computer match GitHub without ever
 *   pushing or deleting on GitHub; local-only API keys and plugin sources stay here.
 * @param {Map|undefined} input.choices - key to 'local' or 'remote' for resolved conflicts.
 * @param {'local'|'remote'|undefined} input.choiceForAll - the side every conflict takes.
 * @returns {{ actions: Array<{ key: string, action: string }>, conflicts: string[] }}
 */
export function computePlan({ local, remote, base, mode, restore, choices, choiceForAll }) {
  const actions = []
  const conflicts = []
  const keys = new Set([...local.keys(), ...remote.keys()])
  const take = (key, side) => {
    const L = local.get(key)?.hash
    const R = remote.get(key)?.hash
    if (side === 'local') actions.push({ key, action: L === undefined ? 'delete-remote' : 'push' })
    else if (R !== undefined) actions.push({ key, action: 'pull' })
    else if (!PROTECTED.has(key)) actions.push({ key, action: 'delete-local' })
  }
  for (const key of [...keys].sort()) {
    const L = local.get(key)?.hash
    const R = remote.get(key)?.hash
    if (L === R) continue
    const B = base?.get(key)
    if (restore === 'remote') {
      if (R !== undefined) take(key, 'remote')
      else if (!PROTECTED.has(key)) {
        // Restore never writes to GitHub. Settings and skills missing there are removed here;
        // API keys and plugin sources are left alone, like an archive import.
        const category = categoryOf(key)
        if (category === 'settings' || category === 'skills') take(key, 'remote')
      }
      continue
    }
    if (mode === 'backup-only') {
      if (L !== undefined) take(key, 'local')
      else if (B !== undefined) take(key, 'local')
      continue
    }
    let side
    if (base !== null && L === B) side = 'remote'
    else if (base !== null && R === B) side = 'local'
    else if (base === null && R === undefined) side = 'local'
    else if (base === null && L === undefined) side = 'remote'
    const choice = choices?.get(key) ?? choiceForAll
    if (side === undefined && choice !== undefined) side = choice
    if (side === undefined) conflicts.push(key)
    else take(key, side)
  }
  return { actions, conflicts }
}

/**
 * The hashes both sides hold once the actions are applied. Conflicts and items whose
 * local write failed keep their previous base, so the next sync treats them the same way.
 */
export function nextBase({ local, remote, base, actions, conflicts, failed }) {
  const next = new Map()
  const acted = new Set(actions.map(a => a.key))
  for (const [key, item] of remote) {
    // A GitHub item this computer neither has nor took (upload-only mode skips other computers'
    // items) keeps its previous base. Recording it would make it look deleted here, so switching
    // to two-way later would delete it from GitHub instead of bringing it in.
    if (local.get(key)?.hash !== item.hash && !acted.has(key)) {
      const previous = base?.get(key)
      if (previous !== undefined) next.set(key, previous)
      continue
    }
    next.set(key, item.hash)
  }
  for (const { key, action } of actions) {
    if (action === 'push') next.set(key, local.get(key).hash)
    else if (action === 'delete-remote' || action === 'delete-local') next.delete(key)
  }
  // A conflict keeps its old base, so it stays a conflict until the user picks a side.
  for (const key of conflicts) {
    const previous = base?.get(key)
    if (previous === undefined) next.delete(key)
    else next.set(key, previous)
  }
  // A local write that failed records the local hash, so the next sync pulls it again.
  for (const key of failed) {
    const hash = local.get(key)?.hash
    if (hash === undefined) next.delete(key)
    else next.set(key, hash)
  }
  return next
}
