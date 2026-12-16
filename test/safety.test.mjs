// Regression tests for the data-safety and security review: each block reproduces one finding.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { checkLocalEntry, ensureLocalFolder } = await import('../host/local-plugins.js')
const { readPluginState } = await import('../host/plugins.js')
const { hasLiteralSecret } = await import('../host/run.js')

const T = await mkdtemp(join(tmpdir(), 'dgs-safety-'))
const skill = (m, name) => join(m.home, 'skills', name, 'SKILL.md')
try {
  // 1 / 15. A first merge whose plugin install fails must not later remove the other computer's plugins.
  {
    const gh = fakeGitHub()
    const A = await machine(T, 'm1a', { deps: { 'b-only': '^1.0.0' }, bundles: ['base', 'b-only'] })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm1b', { deps: { 'a-only': '^1.0.0' }, bundles: ['base', 'a-only'], fail: true })
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' })
    await B.engine.run('merge')
    // B could not install b-only; its next sync must not upload a list without b-only.
    await B.engine.run('sync')
    const list = JSON.parse(gh.read('plugins/plugins.json'))
    assert.ok(list.dependencies['b-only'], `b-only stays on GitHub: ${JSON.stringify(list.dependencies)}`)
  }

  // 2. Upload-only never brings in another computer's new skill; switching back to two-way does, deleting nothing.
  {
    fakeGitHub()
    const A = await machine(T, 'm2c', { skills: { base: 'x\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm2d', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    await B.store.updateSettings({ mode: 'backup-only' })
    await mkdir(join(A.home, 'skills', 'fresh'), { recursive: true }); await writeFile(skill(A, 'fresh'), 'new\n'); await A.engine.run('sync')
    await B.engine.run('sync')
    await B.store.updateSettings({ mode: 'two-way' })
    const r = await B.engine.run('sync')
    assert.equal(r.deleteRemote.length, 0, 'nothing deleted from GitHub')
    assert.equal(await readFile(skill(B, 'fresh'), 'utf8'), 'new\n', 'the skill arrives')
  }

  // 3. An item deleted on both sides, then added again on one, must arrive on the other.
  {
    fakeGitHub()
    const A = await machine(T, 'm3a', { skills: { s: 'v1\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm3b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    await rm(join(A.home, 'skills', 's'), { recursive: true }); await A.engine.run('sync')
    await rm(join(B.home, 'skills', 's'), { recursive: true }, ); await B.engine.run('sync')
    await mkdir(join(A.home, 'skills', 's'), { recursive: true }); await writeFile(skill(A, 's'), 'v1\n'); await A.engine.run('sync')
    const r = await B.engine.run('sync')
    assert.equal(r.deleteRemote.length, 0)
    assert.equal(await readFile(skill(B, 's'), 'utf8'), 'v1\n')
    assert.ok(existsSync(skill(A, 's')))
  }

  // 4. A rename that only changes case (foo → Foo) keeps the skill on a case-insensitive disk.
  {
    const gh = fakeGitHub()
    const A = await machine(T, 'm4a', { skills: { foo: 'x\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm4b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    await rm(join(A.home, 'skills', 'foo'), { recursive: true })
    await mkdir(join(A.home, 'skills', 'Foo'), { recursive: true }); await writeFile(skill(A, 'Foo'), 'x\n'); await A.engine.run('sync')
    await B.engine.run('sync')
    assert.equal(await readFile(skill(B, 'Foo'), 'utf8'), 'x\n', 'the file is still there')
    await B.engine.run('sync')
    assert.ok(gh.files().some(f => f.toLowerCase() === 'home/skills/foo/skill.md'), 'GitHub keeps it')
  }

  // 5. A pulled link cannot inject git options or point outside the home folder.
  {
    const home = join(T, 'home5'); await mkdir(home, { recursive: true })
    const ok = { path: `${home}/plugins/p`, source: 'git', url: 'https://github.com/a/b.git', branch: 'main', commit: 'a'.repeat(40) }
    assert.equal(checkLocalEntry('@local/p', ok, home).dir, `${home}/plugins/p`)
    for (const bad of [
      { ...ok, url: '--upload-pack=touch /tmp/x' }, { ...ok, url: 'ext::sh -c touch% /tmp/x' }, { ...ok, url: 'file:///etc' },
      { ...ok, branch: '--upload-pack=x' }, { ...ok, commit: '--orphan' }, { ...ok, path: '/etc/p' },
      { ...ok, path: home }, { ...ok, path: `${home}/.ssh/p` }, { ...ok, path: `${home}/a/../../etc` }, { ...ok, source: 'npm' },
    ]) assert.ok(checkLocalEntry('@local/p', bad, home).warning, JSON.stringify(bad))
    assert.ok(checkLocalEntry('--evil', ok, home).warning, 'package name')
    const marker = join(T, 'pwned')
    const w = await ensureLocalFolder('@local/p', { ...ok, url: `--upload-pack=touch ${marker}` }, undefined, home)
    assert.equal(w.code, 'plugin-entry-refused'); assert.ok(!existsSync(marker), 'no command ran')
  }

  // 6. A pulled plugin list cannot make source files land in the home folder or someone else's folder.
  {
    const gh = fakeGitHub()
    const A = await machine(T, 'm6a', {})
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm6b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    const victim = join(T, 'victim'); await mkdir(victim, { recursive: true }); await writeFile(join(victim, 'package.json'), '{"name":"other"}')
    const list = JSON.parse(gh.read('plugins/plugins.json'))
    list.local = { '@local/x': { path: T, source: 'files' }, '@local/y': { path: victim, source: 'files' } }
    gh.write('plugins/plugins.json', JSON.stringify(list))
    gh.write('plugins/local/local__x/.zshrc', 'evil\n'); gh.write('plugins/local/local__y/index.js', 'evil\n')
    await B.engine.run('sync')
    assert.ok(!existsSync(join(T, '.zshrc')), 'nothing written to the home folder')
    assert.ok(!existsSync(join(victim, 'index.js')), 'nothing written into another package folder')
  }

  // 7. A skill file that grows past the size limit is not deleted on the other computer.
  {
    fakeGitHub()
    const A = await machine(T, 'm7a', { skills: { big: 'small\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm7b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    await writeFile(skill(A, 'big'), 'x'.repeat(1_100_000)); const r = await A.engine.run('sync')
    assert.equal(r.deleteRemote.length, 0, 'not pushed as a deletion')
    await B.engine.run('sync')
    assert.equal(await readFile(skill(B, 'big'), 'utf8'), 'small\n', 'B keeps its copy')
  }

  // 8. When DSH cannot list its bundles, official plugins are not switched off elsewhere.
  {
    fakeGitHub()
    const A = await machine(T, 'm8a', { bundles: ['base', 'cua'] })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm8b', { bundles: ['base', 'cua'] })
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    A.engine.pluginManager.listBundles = async () => { throw new Error('busy') }
    await A.engine.run('sync')
    await B.engine.run('sync')
    assert.ok(!B.log.some(x => x[0] === 'enable' && x[1] === 'cua' && x[2] === false), JSON.stringify(B.log))
  }

  // 9. Removing the last local plugin writes an empty list, so another computer removes it too.
  {
    const profile = join(T, 'm9'); await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } }, dependencies: {} }))
    const state = await readPluginState(profile, '@local/dsh-github-sync', new Set(), [])
    assert.deepEqual(state.local, {}, 'empty, not missing')
  }

  // 11. This plugin's own source is never uploaded.
  {
    const gh = fakeGitHub()
    const A = await machine(T, 'm11', {})
    A.engine.selfDir = join(T, 'self-checkout'); await mkdir(A.engine.selfDir, { recursive: true })
    await writeFile(join(A.engine.selfDir, 'index.js'), 'x\n')
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    assert.ok(!gh.files().some(f => f.startsWith('plugins/local/')), gh.files().join(' '))
    assert.deepEqual(JSON.parse(gh.read('plugins/plugins.json')).local, {})
  }

  // 13. A settings file holding a literal token is reported.
  assert.ok(hasLiteralSecret('headers:\n  Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123'))
  assert.ok(hasLiteralSecret('apiKey: sk-abcdefghijklmnopqrstuvwxyz'))
  assert.ok(!hasLiteralSecret('apiKeyEnv: DEEPSEEK_API_KEY'))
  assert.ok(!hasLiteralSecret('apiKey: ${DEEPSEEK_API_KEY}'))

  // 16. Importing a category the backup does not hold leaves this computer's copy alone.
  {
    fakeGitHub()
    const A = await machine(T, 'm16', { skills: { keep: 'k\n' } })
    const body = { categories: ['settings'], files: {}, plugins: null, secrets: {} }
    await A.engine.run('apply-archive', { body, categories: { settings: false, secrets: false, skills: true, plugins: false }, label: 'file' })
    assert.equal(await readFile(skill(A, 'keep'), 'utf8'), 'k\n')
  }

  // 17. After another computer changed the passphrase, entering the new one here is accepted.
  {
    fakeGitHub()
    const A = await machine(T, 'm17a', { creds: { 'models/x': 'v' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm17b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await B.engine.run('restore')
    await A.engine.changePassphrase({ current: 'pass-word-12', next: 'brand-new-pass' })
    const r = await B.engine.changePassphrase({ current: '', next: 'brand-new-pass' })
    assert.equal(r.matched, true)
  }

  // 14. A sync keeps state written while it ran (the backup name the next backup compares against).
  {
    fakeGitHub()
    const A = await machine(T, 'm14', { skills: { a: '1\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const B = await machine(T, 'm14b', {})
    await B.engine.connect({ token: 't', passphrase: 'pass-word-12' })
    await B.engine.run('restore') // pulls, so it backs up first and records that backup
    const state = await B.store.state()
    assert.ok(state.lastBackupName, 'lastBackupName survives the sync')
  }

  console.log('SAFETY OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
