/**
 * Differences for the sync preview: line diffs of text files, shaped into hunks with
 * three lines of context, and a plugin-level comparison of two plugin lists.
 */

const CONTEXT = 3
/** Above this many cells (lines × lines after trimming common ends) the diff is one replaced block. */
const MAX_CELLS = 4_000_000
const MAX_LINE_CHARS = 1000
/** Lines of hunks shown for one item. */
export const PER_ITEM_LINES = 600

export function splitLines(text) {
  if (text === '') return []
  const lines = text.split(/\r?\n/u)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Edit script from a to b: [' ', line] kept, ['-', line] removed, ['+', line] added. */
export function diffOps(a, b) {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }
  const A = a.slice(start, endA)
  const B = b.slice(start, endB)
  let middle
  let coarse = false
  if (A.length === 0 || B.length === 0 || A.length * B.length > MAX_CELLS) {
    coarse = A.length > 0 && B.length > 0
    middle = [...A.map(s => ['-', s]), ...B.map(s => ['+', s])]
  } else {
    middle = lcsOps(A, B)
  }
  return {
    ops: [...a.slice(0, start).map(s => [' ', s]), ...middle, ...a.slice(endA).map(s => [' ', s])],
    coarse,
  }
}

/** Longest common subsequence by dynamic programming; removals come before additions in each change. */
function lcsOps(a, b) {
  const n = a.length
  const m = b.length
  const width = m + 1
  const table = new Uint16Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push([' ', a[i]]); i += 1; j += 1 }
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { ops.push(['-', a[i]]); i += 1 }
    else { ops.push(['+', b[j]]); j += 1 }
  }
  while (i < n) { ops.push(['-', a[i]]); i += 1 }
  while (j < m) { ops.push(['+', b[j]]); j += 1 }
  return ops
}

const clip = line => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line)

/** Group changed lines with their context; each line carries its old (o) and new (n) line number. */
export function toHunks(ops, context = CONTEXT) {
  let oldNo = 1
  let newNo = 1
  const lines = ops.map(([t, s]) => {
    const line = { t, s: clip(s) }
    if (t !== '+') { line.o = oldNo; oldNo += 1 }
    if (t !== '-') { line.n = newNo; newNo += 1 }
    return line
  })
  const changed = []
  lines.forEach((line, index) => { if (line.t !== ' ') changed.push(index) })
  const hunks = []
  for (let i = 0; i < changed.length; i += 1) {
    const start = Math.max(0, changed[i] - context)
    let last = changed[i]
    while (i + 1 < changed.length && changed[i + 1] - last <= 2 * context + 1) { i += 1; last = changed[i] }
    hunks.push(lines.slice(start, Math.min(lines.length, last + context + 1)))
  }
  return hunks
}

/**
 * The diff from one text to another, within a shared line budget.
 * @param budget - `{ lines }`, decreased by the lines this diff shows.
 */
export function textDiff(fromText, toText, budget) {
  const { ops, coarse } = diffOps(splitLines(fromText ?? ''), splitLines(toText ?? ''))
  let added = 0
  let removed = 0
  for (const [t] of ops) {
    if (t === '+') added += 1
    else if (t === '-') removed += 1
  }
  if (added === 0 && removed === 0) return { type: 'text', added, removed, hunks: [], whitespace: true }
  const limit = Math.max(0, Math.min(PER_ITEM_LINES, budget.lines))
  const hunks = []
  let used = 0
  let omitted = 0
  for (const lines of toHunks(ops)) {
    const room = limit - used
    if (room <= 0) { omitted += lines.length; continue }
    hunks.push({ lines: lines.slice(0, room) })
    omitted += Math.max(0, lines.length - room)
    used += Math.min(room, lines.length)
  }
  budget.lines -= used
  return { type: 'text', added, removed, coarse, hunks, omittedLines: omitted }
}

/** How a plugin is installed, as one short string: an npm spec, a Git link at a commit, or uploaded source. */
function describeSpec(entry) {
  if (typeof entry?.spec === 'string') return entry.spec
  if (entry?.source === 'git') return `${entry.url.replace(/^https?:\/\/(www\.)?github\.com\//u, '').replace(/\.git$/u, '')}${entry.commit ? ` @ ${entry.commit.slice(0, 7)}` : ''}`
  if (entry?.source === 'files') return 'source in backup'
  return ''
}

/** Plugins and switched-on bundles that differ between two plugin lists. */
export function pluginDiff(from, to) {
  const fromDeps = { ...(from?.dependencies ?? {}), ...(from?.local ?? {}) }
  const toDeps = { ...(to?.dependencies ?? {}), ...(to?.local ?? {}) }
  const spec = describeSpec
  const fromBundles = new Set(from?.bundles ?? [])
  const toBundles = new Set(to?.bundles ?? [])
  const added = Object.keys(toDeps).filter(name => fromDeps[name] === undefined).sort()
    .map(name => ({ name, spec: spec(toDeps[name]), enabled: toBundles.has(name) }))
  const removed = Object.keys(fromDeps).filter(name => toDeps[name] === undefined).sort()
    .map(name => ({ name, spec: spec(fromDeps[name]) }))
  const changed = Object.keys(toDeps).filter(name => fromDeps[name] !== undefined && spec(fromDeps[name]) !== spec(toDeps[name])).sort()
    .map(name => ({ name, from: spec(fromDeps[name]), to: spec(toDeps[name]) }))
  const addedNames = new Set(added.map(entry => entry.name))
  const removedNames = new Set(removed.map(entry => entry.name))
  const enabled = [...toBundles].filter(name => !fromBundles.has(name) && !addedNames.has(name)).sort()
  const disabled = [...fromBundles].filter(name => !toBundles.has(name) && !removedNames.has(name)).sort()
  return {
    type: 'plugins', added: added.length + enabled.length + changed.length, removed: removed.length + disabled.length,
    plugins: { added, removed, changed, enabled, disabled },
  }
}
