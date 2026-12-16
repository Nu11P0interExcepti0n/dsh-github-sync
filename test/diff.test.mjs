// Preview differences: line diffs, hunks, plugin comparison, and the preview route's details.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { diffOps, textDiff, toHunks, pluginDiff, splitLines } = await import('../host/diff.js')

// Line diff
const { ops } = diffOps(['a', 'b', 'c'], ['a', 'x', 'c', 'd'])
assert.deepEqual(ops, [[' ', 'a'], ['-', 'b'], ['+', 'x'], [' ', 'c'], ['+', 'd']])
assert.deepEqual(splitLines('a\nb\n'), ['a', 'b'])
// Hunks keep three lines of context and merge nearby changes
const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
const changed = long.map((s, i) => (i === 4 || i === 25 ? `${s} changed` : s))
const hunks = toHunks(diffOps(long, changed).ops)
assert.equal(hunks.length, 2, 'two separate hunks')
assert.equal(hunks[0][0].o, 2, 'context starts three lines before the change')
assert.deepEqual(hunks[0].filter(l => l.t !== ' ').map(l => l.t), ['-', '+'])
const near = toHunks(diffOps(long, long.map((s, i) => (i === 4 || i === 9 ? 'x' : s))).ops)
assert.equal(near.length, 1, 'changes six lines apart share a hunk')
// Counts, new file and budget
const d = textDiff('a\nb\n', 'a\nB\nc\n', { lines: 100 })
assert.equal(d.added, 2); assert.equal(d.removed, 1)
const big = textDiff('', Array.from({ length: 900 }, (_, i) => `l${i}`).join('\n'), { lines: 3000 })
assert.equal(big.hunks[0].lines.length, 600, 'one item shows at most 600 lines'); assert.equal(big.omittedLines, 300)
const budget = { lines: 10 }; textDiff('', 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl', budget)
assert.equal(budget.lines, 0, 'the shared budget is used up')
assert.equal(textDiff('a\r\nb', 'a\nb', { lines: 10 }).whitespace, true, 'line endings alone are no change')

// Plugin comparison
const pd = pluginDiff(
  { dependencies: { a: { spec: '^1.0.0' }, gone: { spec: '^2.0.0' } }, bundles: ['a', 'gone', 'cua'] },
  { dependencies: { a: { spec: '^1.1.0' }, fresh: { spec: '^3.0.0' } }, bundles: ['a', 'fresh', 'badge'] },
)
assert.deepEqual(pd.plugins.added, [{ name: 'fresh', spec: '^3.0.0', enabled: true }])
assert.deepEqual(pd.plugins.removed, [{ name: 'gone', spec: '^2.0.0' }])
assert.deepEqual(pd.plugins.changed, [{ name: 'a', from: '^1.0.0', to: '^1.1.0' }])
assert.deepEqual(pd.plugins.enabled, ['badge']); assert.deepEqual(pd.plugins.disabled, ['cua'])

// Preview details through the engine
const T = await mkdtemp(join(tmpdir(), 'dgs-diff-'))
try {
  fakeGitHub()
  const A = await machine(T, 'A', { deps: { 'dsh-context': '^0.91.0' }, bundles: ['base', 'dsh-context', 'cua'],
    patch: `- id: ui-theme\n  config:\n    fontSize: 16\n    path: ${join(homedir(), 'Documents', 'x')}\n`, agents: 'rule one\nrule two\n', creds: { K: 'secret-value-123' } })
  await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
  const B = await machine(T, 'B', { deps: { 'b-tool': '^1.0.0' }, bundles: ['base', 'b-tool'], agents: 'rule one\nrule 2\nrule three\n' })
  await B.engine.connect({ token: 't', passphrase: 'pass-word-12' })
  const p = await B.engine.run('preview', { details: true })
  const byKind = Object.fromEntries(p.details.map(x => [x.kind, x]))
  // AGENTS.md differs with no shared history: a conflict shown GitHub → this computer
  assert.equal(byKind.agents.action, 'conflict')
  const agentLines = byKind.agents.diff.hunks.flatMap(hk => hk.lines.map(l => l.t + l.s))
  assert.deepEqual(agentLines, [' rule one', '-rule two', '+rule 2', '+rule three'])
  // The first merge shows the union of plugins coming to this computer
  const pull = p.details.find(x => x.kind === 'plugins' && x.action === 'pull')
  assert.deepEqual(pull.diff.plugins.added.map(x => x.name), ['dsh-context'])
  assert.deepEqual(pull.diff.plugins.enabled, ['cua'])
  assert.deepEqual(pull.diff.plugins.removed, [], 'a merge removes nothing here')
  const push = p.details.find(x => x.kind === 'plugins' && x.action === 'push')
  assert.deepEqual(push.diff.plugins.added.map(x => x.name), ['b-tool'], 'GitHub gains B\'s plugin')
  // API keys never show values
  const secret = p.details.find(x => x.kind === 'api-key')
  assert.deepEqual(secret.diff, { type: 'secret', change: 'added' })
  assert.ok(!JSON.stringify(p).includes('secret-value-123'), 'no secret value in the preview')
  // Home folder paths show as ~/
  assert.ok(byKind['profile-patch'].diff.hunks.flatMap(hk => hk.lines).some(l => l.s.includes('path: ~/')))
  // Without details the agent-facing summary stays short
  const short = await B.engine.run('preview')
  assert.equal(short.details, undefined)
  // After A changes one line, A's preview shows exactly that line
  await writeFile(join(A.home, 'AGENTS.md'), 'rule one\nrule two changed\n')
  const pa = await A.engine.run('preview', { details: true })
  assert.equal(pa.details.length, 1); assert.equal(pa.details[0].action, 'push')
  assert.deepEqual(pa.details[0].diff.hunks[0].lines.map(l => l.t + l.s), [' rule one', '-rule two', '+rule two changed'])
  console.log('DIFF OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
