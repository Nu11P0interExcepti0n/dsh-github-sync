import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, mkdir, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'
const { packArchive, snapshotBody, readHeader, openArchive, describeArchive } = await import('../host/archive.js')
const T = await mkdtemp(join(tmpdir(), 'dgs-v2-'))
try {
  const gh = fakeGitHub()
  const A = await machine(T, 'A', {
    deps: { 'dsh-context': '^0.91.0', '@local/shot': 'link:/Users/x/plugins/shot', 'gitplug': 'github:me/gitplug#abc' },
    bundles: ['base', 'dsh-context', '@local/shot', 'gitplug', 'cua'], patch: 'fontSize: 16\n', agents: 'A rules\n',
    creds: { DEEPSEEK_API_KEY: 'sk-1', MAGPIE_GATEWAY_KEY: 'local' }, skills: { mine: '# mine\n' },
  })
  // A symlinked skill (managed by another app) is never synced
  await mkdir(join(T, 'elsewhere', 'linked'), { recursive: true }); await writeFile(join(T, 'elsewhere', 'linked', 'SKILL.md'), 'x')
  await symlink(join(T, 'elsewhere', 'linked'), join(A.home, 'skills', 'linked'))
  await A.engine.connect({ token: 't', passphrase: 'pass-word-12' })
  const first = await A.engine.run('sync'); assert.equal(first.ok, true)
  const files = gh.files()
  assert.ok(!files.some(f => f.startsWith('plugins/local/')), 'no local plugin sources: ' + files.join(' '))
  assert.ok(!files.some(f => f.includes('linked')), 'symlinked skill not synced')
  const plugins = JSON.parse(gh.read('plugins/plugins.json'))
  assert.deepEqual(Object.keys(plugins.dependencies).sort(), ['dsh-context', 'gitplug'], 'only repository-installed plugins')
  assert.deepEqual(plugins.bundles, ['cua', 'dsh-context', 'gitplug'], 'optional shipped bundle kept, local and core bundles left out')
  assert.equal(first.backupName, null, 'first upload changes nothing locally, so no local backup')

  // Turning a category off: skills stop syncing and nothing is deleted on either side
  await A.engine.store.updateSettings({ categories: { skills: false } })
  await writeFile(join(A.home, 'skills', 'mine', 'SKILL.md'), '# changed\n')
  const s2 = await A.engine.run('sync'); assert.equal(s2.push.length + s2.deleteRemote.length, 0, JSON.stringify(s2))
  assert.ok(gh.files().includes('home/skills/mine/SKILL.md'))
  await A.engine.store.updateSettings({ categories: { skills: true } })
  const s3 = await A.engine.run('sync'); assert.deepEqual(s3.push.map(x => x.kind), ['skill'], 'turning it back on uploads the change')

  // Machine B restores only settings and plugins: no secrets, no skills
  const B = await machine(T, 'B', { deps: { 'b-only': '^2.0.0' }, bundles: ['base', 'b-only'] })
  await B.engine.store.updateSettings({ categories: { secrets: false, skills: false } })
  await B.engine.connect({ token: 't', passphrase: 'pass-word-12' })
  const r = await B.engine.run('restore')
  assert.deepEqual(r.warnings, [], JSON.stringify(r.warnings))
  assert.equal(await B.read('profiles/desktop/cordis.patch.yml'), 'fontSize: 16\n')
  await assert.rejects(B.read('.credentials.yaml')); await assert.rejects(B.read('skills/mine/SKILL.md'))
  assert.ok(B.log.some(x => x[0] === 'install' && x[1] === 'dsh-context@^0.91.0'))
  assert.ok(B.log.some(x => x[0] === 'install' && x[1] === 'github:me/gitplug#abc'))
  assert.ok(B.log.some(x => x[0] === 'enable' && x[1] === 'cua'))
  assert.ok(B.log.some(x => x[0] === 'remove' && x[1] === 'b-only'), 'restore makes the plugin list match GitHub')
  assert.ok(typeof r.backupName === 'string', 'restore took a local backup first')
  const versions = await B.engine.localBackups(await B.store.settings()).list(); assert.equal(versions.length, 1)

  // Restore a local version: brings back the plugin B had before (additive) and its old patch
  const doc = readHeader(await B.engine.localBackups(await B.store.settings()).read(versions[0].name))
  const body = await openArchive(doc, 'pass-word-12')
  assert.deepEqual(Object.keys(body.plugins.dependencies), ['b-only'])
  assert.equal(Buffer.from(body.files['profile/cordis.patch.yml'].data, 'base64').toString(), '[]\n')
  B.log.length = 0
  const rl = await B.engine.run('apply-archive', { body, categories: { settings: true, secrets: false, skills: false, plugins: true }, label: versions[0].name })
  assert.equal(await B.read('profiles/desktop/cordis.patch.yml'), '[]\n')
  assert.deepEqual(B.log.filter(x => x[0] === 'install'), [['install', 'b-only@^2.0.0', true]])
  assert.ok(!B.log.some(x => x[0] === 'remove'), 'import never uninstalls')
  assert.ok(rl.applied.some(i => i.kind === 'profile-patch'))

  // Export from A: encrypted with secrets; unencrypted drops secrets
  const envA = A.engine.env(await A.store.settings(), { settings: true, secrets: true, skills: true, plugins: false })
  const bodyA = await snapshotBody(envA)
  assert.equal(bodyA.secrets['credentials/DEEPSEEK_API_KEY'], 'sk-1'); assert.equal(bodyA.secrets['credentials/MAGPIE_GATEWAY_KEY'], undefined)
  const enc = await packArchive(bodyA, 'pass-word-12'); const plain = await packArchive(bodyA, undefined)
  assert.ok(!enc.includes(Buffer.from('sk-1')) && !plain.includes(Buffer.from('sk-1')))
  const hdr = readHeader(enc); assert.equal(hdr.encrypted, true)
  await assert.rejects(openArchive(hdr, 'nope'), e => e.code === 'wrong-passphrase')
  await assert.rejects(openArchive(hdr, ''), e => e.code === 'archive-passphrase')
  const plainBody = await openArchive(readHeader(plain)); assert.deepEqual(plainBody.secrets, {}); assert.ok(!plainBody.categories.includes('secrets'))
  const d = describeArchive(hdr, await openArchive(hdr, 'pass-word-12')); assert.ok(d.items.some(i => i.kind === 'api-key'))
  await assert.rejects(Promise.resolve().then(() => readHeader(Buffer.from('not a backup'))), e => e.code === 'bad-archive')

  // Import A's export on a third machine: secrets and skills arrive, nothing removed
  const C = await machine(T, 'C', { creds: { OTHER: 'keep' } })
  await C.engine.run('apply-archive', { body: await openArchive(hdr, 'pass-word-12'), categories: { settings: true, secrets: true, skills: true, plugins: false }, label: 'file' })
  const credC = await C.read('.credentials.yaml'); assert.match(credC, /DEEPSEEK_API_KEY: sk-1/); assert.match(credC, /OTHER: keep/)
  assert.equal(await C.read('skills/mine/SKILL.md'), '# changed\n'); assert.equal(await C.read('AGENTS.md'), 'A rules\n')

  // Automatic backups skip unchanged content; manual backups are always written
  await C.engine.store.updateSettings({ backupDir: join(T, 'c-backups') })
  const listC = async () => C.engine.localBackups(await C.store.settings()).list()
  const before = (await listC()).length
  const auto1 = await C.engine.run('backup', { reason: 'auto' }); assert.ok(auto1.name !== null)
  const auto2 = await C.engine.run('backup', { reason: 'auto' }); assert.equal(auto2.unchanged, true, 'unchanged content is not backed up again')
  assert.equal((await listC()).length, before + 1)
  await new Promise(r => setTimeout(r, 1050))
  await writeFile(join(C.home, 'AGENTS.md'), 'edited on C\n')
  const auto3 = await C.engine.run('backup', { reason: 'auto' }); assert.ok(auto3.name !== null, 'a change is backed up')
  await new Promise(r => setTimeout(r, 1050))
  const manual = await C.engine.run('backup', { reason: 'manual' }); assert.ok(manual.name !== null, 'manual backup is always written')
  // Local backups prune to the chosen count
  await C.engine.store.updateSettings({ backupKeep: 7 })
  for (let i = 0; i < 8; i += 1) { await C.engine.run('backup', { reason: 'manual' }); await new Promise(r => setTimeout(r, 1020)) }
  assert.equal((await listC()).length, 7)
  await assert.rejects(C.engine.store.updateSettings({ backupKeep: 10 }), RangeError)
  // Custom backup folder
  await C.engine.store.updateSettings({ backupDir: join(T, 'my-backups') }); await C.engine.run('backup', { reason: 'manual' })
  assert.equal((await readdir(join(T, 'my-backups'))).length, 1)
  // Old backups move from ~/.dsh to the default folder
  const { moveBackups } = await import('../host/archive.js')
  await mkdir(join(T, 'legacy'), { recursive: true })
  await writeFile(join(T, 'legacy', 'dsh-backup-20260101-000000-auto.dshbackup'), 'x'); await writeFile(join(T, 'legacy', 'other.txt'), 'keep')
  assert.equal(await moveBackups(join(T, 'legacy'), join(T, 'new-home')), 1)
  assert.deepEqual(await readdir(join(T, 'legacy')), ['other.txt'], 'only backup files move')
  // Old settings migrate to categories and to the current choices
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({ syncSecrets: false, syncSkills: true, interval: 3, backupInterval: 360, backupKeep: 7 }))
  const migrated = await C.store.settings(); assert.deepEqual(migrated.categories, { settings: true, secrets: false, skills: true, plugins: true })
  assert.equal(migrated.interval, 15); assert.equal(migrated.backupInterval, undefined, 'one schedule now'); assert.equal(migrated.backupKeep, 7)
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({ backupKeep: 100 }))
  assert.equal((await C.store.settings()).backupKeep, 30, 'old 100 becomes 30')
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({}))
  assert.equal((await C.store.settings()).backupKeep, 14, 'default is 14')
  // Sync off but backups on: the backup schedule becomes the one schedule
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({ interval: 0, backupInterval: 1440 }))
  assert.equal((await C.store.settings()).interval, 1440)
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({ interval: 0, backupInterval: 60 }))
  assert.equal((await C.store.settings()).interval, 60)
  await writeFile(join(C.home, 'storages', 'github-sync', 'settings.json'), JSON.stringify({}))
  assert.equal((await C.store.settings()).interval, 60, 'default is hourly')
  await assert.rejects(C.store.updateSettings({ interval: 5 }), RangeError)
  console.log('V2 OK: local plugins excluded, categories on/off, restore by category, local versions, export/import, pruning, custom folder, migration')
} finally {
  await rm(T, { recursive: true, force: true })
}
