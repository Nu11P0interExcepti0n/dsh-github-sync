// Two-computer sync scenarios against the in-memory GitHub. Run: node test/sync.test.mjs
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { computePlan, nextBase } = await import('../host/plan.js')
const { createSyncTool } = await import('../host/tool.js')
const c = await import('../host/crypto.js')
const s = await import('../host/secrets.js')

// Plan rules
const m = o => new Map(Object.entries(o).map(([k, h]) => [k, { hash: h }]))
let r = computePlan({ local: m({ a: '2', b: '1', c: '9' }), remote: m({ a: '1', b: '3', c: '8' }), base: new Map([['a', '1'], ['b', '1'], ['c', '1']]), mode: 'two-way' })
assert.deepEqual(r.actions, [{ key: 'a', action: 'push' }, { key: 'b', action: 'pull' }]); assert.deepEqual(r.conflicts, ['c'])
r = computePlan({ local: m({ x: '1', 'profile/cordis.patch.yml': '1' }), remote: m({}), base: new Map([['x', '1'], ['profile/cordis.patch.yml', '1']]), mode: 'two-way' })
assert.deepEqual(r.actions, [{ key: 'x', action: 'delete-local' }], 'protected profile patch is never deleted')
r = computePlan({ local: m({ a: '1' }), remote: m({ a: '2', b: '3' }), base: new Map([['a', '1']]), mode: 'backup-only' })
assert.deepEqual(r.actions, [{ key: 'a', action: 'push' }], 'upload only never pulls')
const nb = nextBase({ local: m({ a: '2', c: '9' }), remote: m({ a: '1', c: '8' }), base: new Map([['a', '1'], ['c', '1']]), actions: [{ key: 'a', action: 'push' }], conflicts: ['c'], failed: [] })
assert.deepEqual(Object.fromEntries(nb), { a: '2', c: '1' })
// Crypto and parsing
const k1 = await c.deriveKeys('pass-word-12', c.newSalt())
assert.equal(c.decrypt(k1, c.encrypt(k1, '秘密')), '秘密')
assert.equal(c.gitBlobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a')
assert.deepEqual(Object.fromEntries(s.parseCredentialRefs('records:\n  a/b:\n    kind: grant\nrefs:\n  FOO: bar\n  Q: "x y"\nother: 1\n')), { FOO: 'bar', Q: 'x y' })

const T = await mkdtemp(join(tmpdir(), 'dgs-sync-'))
try {
  const gh = fakeGitHub()
  const A = await machine(T, 'A', { deps: { 'dsh-context': '^0.91.0' }, bundles: ['base', 'dsh-context'], patch: 'x: 1\n', agents: 'A rules\n', creds: { K: 'v1' } })
  const a = await A.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  assert.equal(a.firstConnect, true); assert.equal(a.remoteHasData, false)
  await A.engine.run('sync')
  assert.equal((await A.engine.connect({})).firstConnect, false, 'Edit on the same computer is not a first connect')

  const B = await machine(T, 'B', { deps: { 'b-tool': '^1.0.0' }, bundles: ['base', 'b-tool'], agents: 'B only\n' })
  await assert.rejects(B.engine.connect({ token: 'tok' }), e => e.code === 'need-passphrase')
  await B.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  assert.ok((await B.store.state()).pendingChoice, 'an existing backup waits for the user')
  const tool = createSyncTool({ status: async () => ({ pendingChoice: (await B.store.state()).pendingChoice ?? null }), run: k => B.engine.run(k) })
  assert.match(await tool.execute({ action: 'sync' }), /choice-pending/, 'the agent cannot decide restore or merge')

  const merged = await B.engine.run('merge')
  assert.equal((await B.store.state()).pendingChoice, undefined)
  assert.deepEqual(merged.conflicts.map(x => x.kind).sort(), ['agents', 'profile-patch'])
  assert.ok(!B.log.some(x => x[0] === 'remove'), 'merge keeps both plugin lists')
  assert.deepEqual(Object.keys(JSON.parse(gh.read('plugins/plugins.json')).dependencies).sort(), ['b-tool', 'dsh-context'])
  assert.match(await B.read('.credentials.yaml'), /K: v1/)
  assert.equal(await B.read('AGENTS.md'), 'B only\n', 'a conflict leaves local alone')
  await B.engine.run('resolve', { choice: 'remote' })
  assert.equal(await B.read('AGENTS.md'), 'A rules\n')

  A.log.length = 0
  await A.engine.run('sync')
  assert.deepEqual(A.log.filter(x => x[0] === 'install'), [['install', 'b-tool@^1.0.0', true]], 'A installs B\'s plugin')

  await writeFile(join(B.home, 'AGENTS.md'), 'from B\n'); await B.engine.run('sync'); await A.engine.run('sync')
  assert.equal(await A.read('AGENTS.md'), 'from B\n', 'two-way pull')
  await B.credentials.set('K', 'v2'); await B.engine.run('sync'); await A.engine.run('sync')
  assert.match(await A.read('.credentials.yaml'), /K: v2/, 'secret rotation reaches A')

  const C = await machine(T, 'C', { fail: true })
  await C.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  const rc = await C.engine.run('restore')
  assert.ok(rc.warnings.length > 0 && rc.warnings.every(w => w.code === 'plugin-install'))
  C.log.length = 0; await C.engine.run('sync')
  assert.ok(C.log.some(x => x[0] === 'install'), 'a failed install is retried')

  // No passphrase: API keys are skipped, everything else syncs
  const D = await machine(T, 'D', { creds: { LOCAL: 'x' } })
  await D.store.saveSecrets({ token: 'tok', passphrase: '' }); await D.store.updateSettings({ repo: { owner: 'tester', name: 'dsh-backup', branch: 'main' } })
  const pd = await D.engine.run('preview'); assert.equal(pd.secretsSkipped, true)
  console.log('SYNC OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
