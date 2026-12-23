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
r = computePlan({
  local: m({
    'home/AGENTS.md': 'local', 'home/skills/local/SKILL.md': 'local',
    'profile/cordis.patch.yml': 'local', 'plugins/plugins.json': 'local',
    'plugins/local/local__p/index.js': 'local', 'secret:credentials/LOCAL': 'local',
  }),
  remote: m({}), base: null, mode: 'two-way', restore: 'remote',
})
assert.deepEqual(r.actions, [
  { key: 'home/AGENTS.md', action: 'delete-local' },
  { key: 'home/skills/local/SKILL.md', action: 'delete-local' },
], 'restore removes local-only settings and skills but never uploads or removes protected data, plugins or secrets')
assert.deepEqual(r.conflicts, [])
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

  // Restore removes local-only settings and skills, while API keys and plugins absent from the
  // backup stay on this computer. Nothing local is pushed back to GitHub.
  const restoreGh = fakeGitHub()
  const source = await machine(T, 'restore-source', { skills: { common: 'common\n' } })
  await source.store.updateSettings({ categories: { plugins: false } })
  await source.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  await source.engine.run('sync')
  const before = new Map(restoreGh.files().map(name => [name, restoreGh.read(name)]))
  const target = await machine(T, 'restore-target', {
    deps: { 'local-only': '^1.0.0' }, bundles: ['base', 'local-only'],
    agents: 'local only\n', skills: { local: 'local only\n' }, creds: { LOCAL: 'keep-me' },
  })
  await target.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  const restored = await target.engine.run('restore')
  assert.deepEqual(restored.warnings, [], JSON.stringify(restored.warnings))
  assert.deepEqual(restoreGh.files(), [...before.keys()], 'restore adds no GitHub files')
  for (const [name, text] of before) assert.equal(restoreGh.read(name), text, `restore leaves GitHub ${name} unchanged`)
  await assert.rejects(target.read('AGENTS.md'), 'local-only settings are removed')
  await assert.rejects(target.read('skills/local/SKILL.md'), 'local-only skills are removed')
  assert.equal(await target.read('skills/common/SKILL.md'), 'common\n', 'restore pulls a skill from GitHub')
  assert.match(await target.read('.credentials.yaml'), /LOCAL: keep-me/, 'local-only secret is kept')
  const targetPlugins = JSON.parse(await target.read('profiles/desktop/package.json'))
  assert.ok(targetPlugins.dependencies['local-only'], 'local-only plugin is kept')
  assert.ok(!target.log.some(entry => entry[0] === 'remove'), 'restore does not uninstall a plugin missing from GitHub')

  // An initialized repository with no dsh-sync.json is not a restorable backup. Restore must
  // stop before planning or pushing so an empty repository cannot delete local-only data or
  // turn itself into a backup containing only the manifest.
  const emptyGh = fakeGitHub()
  const emptySource = await machine(T, 'empty-source', {})
  await emptySource.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  assert.deepEqual(emptyGh.files(), ['README.md'], 'the repository is initialized but has no manifest')
  const emptyBefore = new Map(emptyGh.files().map(name => [name, emptyGh.read(name)]))
  const emptyTarget = await machine(T, 'empty-target', {
    agents: 'local only\n', skills: { local: 'local only\n' }, creds: { LOCAL: 'keep-me' },
  })
  await emptyTarget.engine.connect({ token: 'tok', passphrase: 'pass-word-12' })
  const emptyStateBefore = await emptyTarget.store.state()
  await assert.rejects(emptyTarget.engine.run('restore'), error => {
    assert.equal(error.code, 'no-remote-backup')
    assert.match(error.message, /no backup on GitHub to restore/iu)
    return true
  })
  assert.deepEqual(emptyGh.files(), [...emptyBefore.keys()], 'the failed restore adds no GitHub files')
  for (const [name, text] of emptyBefore) assert.equal(emptyGh.read(name), text, `the failed restore leaves GitHub ${name} unchanged`)
  assert.ok(!emptyGh.files().includes('dsh-sync.json'), 'the failed restore does not write a manifest')
  assert.equal(await emptyTarget.read('AGENTS.md'), 'local only\n', 'the failed restore keeps local-only settings')
  assert.equal(await emptyTarget.read('skills/local/SKILL.md'), 'local only\n', 'the failed restore keeps local-only skills')
  assert.match(await emptyTarget.read('.credentials.yaml'), /LOCAL: keep-me/u, 'the failed restore keeps local secrets')
  const emptyStateAfter = await emptyTarget.store.state()
  assert.equal(emptyStateAfter.base, emptyStateBefore.base, 'the failed restore records no sync base')
  assert.equal(emptyStateAfter.head, emptyStateBefore.head, 'the failed restore records no remote head')
  assert.equal(emptyStateAfter.lastSync, emptyStateBefore.lastSync, 'the failed restore records no completed sync')
  assert.equal(emptyStateAfter.lastBackupName, emptyStateBefore.lastBackupName, 'the failed restore takes no local backup')
  assert.deepEqual(await emptyTarget.engine.localBackups(await emptyTarget.store.settings()).list(), [], 'the failed restore writes no backup file')
  assert.equal(emptyStateAfter.lastResult.ok, false)
  assert.equal(emptyStateAfter.lastResult.error.code, 'no-remote-backup', 'the failure is available to the UI')
  console.log('SYNC OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
