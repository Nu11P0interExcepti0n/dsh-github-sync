// Final review fixes: closed notes stay closed, a wrong typed passphrase is an error, and a
// restored version records its own backup reason.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { readHeader, openArchive } = await import('../host/archive.js')
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim()

const T = await mkdtemp(join(tmpdir(), 'dgs-review-'))
try {
  fakeGitHub()
  const remote = join(T, 'remote.git'); await mkdir(remote); git(remote, 'init', '--bare', '-q', '-b', 'main')
  const plug = join(T, 'plug'); await mkdir(plug)
  git(plug, 'init', '-q', '-b', 'main'); await writeFile(join(plug, 'package.json'), '{"name":"@local/plug"}')
  git(plug, 'add', '.'); git(plug, 'commit', '-qm', 'one'); git(plug, 'remote', 'add', 'origin', remote); git(plug, 'push', '-qu', 'origin', 'main')
  await writeFile(join(plug, 'dirty.txt'), 'x')
  const A = await machine(T, 'A', { deps: { '@local/plug': `link:${plug}` }, bundles: ['base', '@local/plug'], agents: 'a\n' })
  await A.engine.connect({ token: 't', passphrase: 'pass-word-12' })
  const first = await A.engine.run('sync')
  assert.deepEqual(first.notes.map(n => n.code), ['dirty'])
  assert.equal(first.dismissed, undefined, 'a new note shows')
  const state = await A.store.state(); await A.store.saveState({ ...state, lastResult: { ...state.lastResult, dismissed: true } })
  const again = await A.engine.run('sync')
  assert.equal(again.dismissed, true, 'the same note, closed before, stays closed')
  git(plug, 'add', '.'); git(plug, 'commit', '-qm', 'two')
  const newer = await A.engine.run('sync')
  assert.deepEqual(newer.notes.map(n => n.code), ['unpushed'])
  assert.equal(newer.dismissed, undefined, 'a different note shows again')

  // A local version encrypted with the passphrase before a change
  await A.engine.run('backup', { reason: 'manual' })
  const settings = await A.store.settings()
  const [oldest] = await A.engine.localBackups(settings).list()
  await A.engine.changePassphrase({ current: 'pass-word-12', next: 'new-pass-word' })
  const doc = readHeader(await A.engine.localBackups(settings).read(oldest.name))
  await assert.rejects(openArchive(doc, 'new-pass-word'), e => e.code === 'wrong-passphrase')
  const body = await openArchive(doc, 'pass-word-12')
  // Restoring it records "before-restore" for the backup it takes first (after a change, so it is not skipped)
  await writeFile(join(A.home, 'AGENTS.md'), 'changed before the restore\n')
  await A.engine.run('apply-archive', { body, categories: { settings: true, secrets: false, skills: false, plugins: false }, label: oldest.name })
  const reasons = (await A.engine.localBackups(settings).list()).map(b => b.reason)
  assert.ok(reasons.includes('before-restore'), reasons.join(','))
  console.log('REVIEW OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
