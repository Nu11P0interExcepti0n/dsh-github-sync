// Changing the sync passphrase re-encrypts API keys on GitHub; other computers then need the new one.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { reasonOf } = await import('../host/archive.js')

assert.equal(reasonOf('dsh-backup-20261211-152152-before-sync.dshbackup'), 'before-sync')
assert.equal(reasonOf('dsh-backup-20261211-152152-before-import.dshbackup'), 'before-import')
assert.equal(reasonOf('dsh-backup-20261211-152152-manual.dshbackup'), 'manual')

const T = await mkdtemp(join(tmpdir(), 'dgs-pass-'))
try {
  const gh = fakeGitHub()
  const A = await machine(T, 'A', { creds: { K: 'v1' }, agents: 'a\n' })
  await A.engine.connect({ token: 't', passphrase: 'old-passphrase' })
  await A.engine.run('sync')
  const before = gh.read('secrets/secrets.enc')
  await assert.rejects(A.engine.changePassphrase({ current: 'wrong', next: 'new-passphrase' }), e => e.code === 'wrong-passphrase')
  await assert.rejects(A.engine.changePassphrase({ current: 'old-passphrase', next: 'short' }), e => e.code === 'short-passphrase')
  const r = await A.engine.changePassphrase({ current: 'old-passphrase', next: 'new-passphrase' })
  assert.equal(r.rewrapped, true)
  assert.notEqual(gh.read('secrets/secrets.enc'), before, 'secrets file re-encrypted')
  // A's next sync sees nothing to do: the base was rewritten with the new hashes
  const p = await A.engine.run('preview')
  assert.equal(p.push.length + p.pull.length + p.conflicts.length, 0, JSON.stringify(p))
  // B with the old passphrase is refused; with the new one it gets the key
  const B = await machine(T, 'B', {})
  await assert.rejects(B.engine.connect({ token: 't', passphrase: 'old-passphrase' }), e => e.code === 'wrong-passphrase')
  await B.engine.connect({ token: 't', passphrase: 'new-passphrase' })
  await B.engine.run('restore')
  assert.match(await B.read('.credentials.yaml'), /K: v1/)
  // Not connected and no passphrase yet: setting one needs no current passphrase, but 12 characters
  const C = await machine(T, 'C', {})
  await assert.rejects(C.engine.changePassphrase({ current: '', next: 'short' }), e => e.code === 'short-passphrase')
  assert.deepEqual(await C.engine.changePassphrase({ current: '', next: 'first-passphrase' }), { ok: true, rewrapped: false })
  assert.equal((await C.store.secrets()).passphrase, 'first-passphrase')
  // Connected without a passphrase to a backup that has one: entering it must match, nothing is re-encrypted
  const D = await machine(T, 'D', {})
  await D.store.saveSecrets({ token: 't', passphrase: '' }); await D.store.updateSettings({ repo: { owner: 'tester', name: 'dsh-backup', branch: 'main' } })
  const head = gh.read('secrets/secrets.enc')
  await assert.rejects(D.engine.changePassphrase({ current: '', next: 'old-passphrase' }), e => e.code === 'wrong-passphrase')
  assert.deepEqual(await D.engine.changePassphrase({ current: '', next: 'new-passphrase' }), { ok: true, rewrapped: false, matched: true })
  assert.equal(gh.read('secrets/secrets.enc'), head, 'matching does not re-encrypt')
  // The connect form follows the same rule: a short new passphrase is refused on an empty repository
  fakeGitHub()
  const E = await machine(T, 'E', {})
  await assert.rejects(E.engine.connect({ token: 't', passphrase: 'short' }), e => e.code === 'short-passphrase')
  console.log('PASSPHRASE OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
