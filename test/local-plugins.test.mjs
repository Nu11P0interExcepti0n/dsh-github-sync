// Local-folder plugins: a folder with a Git remote syncs as a link and is cloned on the other
// computer; a folder without one syncs its source. Uses real Git repositories in a temp folder.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, machine } from './fake.mjs'

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim()

const T = await mkdtemp(join(tmpdir(), 'dgs-local-'))
try {
  const gh = fakeGitHub()
  // A bare repository stands in for the plugin's GitHub remote.
  const remote = join(T, 'remote', 'shot.git')
  await mkdir(remote, { recursive: true }); git(remote, 'init', '--bare', '-q', '-b', 'main')
  const shot = join(T, 'A', 'plugins', 'shot')
  await mkdir(shot, { recursive: true })
  git(shot, 'init', '-q', '-b', 'main')
  await writeFile(join(shot, 'package.json'), JSON.stringify({ name: '@local/shot' }))
  await writeFile(join(shot, 'index.js'), 'export const v = 1\n')
  git(shot, 'add', '.'); git(shot, 'commit', '-q', '-m', 'one'); git(shot, 'remote', 'add', 'origin', remote); git(shot, 'push', '-q', '-u', 'origin', 'main')
  // A plugin folder with no remote at all.
  const solo = join(T, 'A', 'plugins', 'solo')
  await mkdir(solo, { recursive: true })
  await writeFile(join(solo, 'package.json'), JSON.stringify({ name: '@local/solo' }))
  await writeFile(join(solo, 'index.js'), 'export const solo = true\n')

  const A = await machine(T, 'A', {
    deps: { '@local/shot': `link:${shot}`, '@local/solo': `link:${solo}`, 'dsh-context': '^0.91.0' },
    bundles: ['base', '@local/shot', '@local/solo', 'dsh-context'],
  })
  await A.engine.connect({ token: 't', passphrase: 'pw-pw-pw-pw-pw' })
  const first = await A.engine.run('sync')
  const files = gh.files()
  const plugins = JSON.parse(gh.read('plugins/plugins.json'))
  // The linked plugin is a link only: no source uploaded
  assert.ok(!files.some(f => f.startsWith('plugins/local/local__shot/')), files.join(' '))
  assert.equal(plugins.local['@local/shot'].source, 'git')
  assert.equal(plugins.local['@local/shot'].url, remote)
  assert.equal(plugins.local['@local/shot'].branch, 'main')
  assert.equal(plugins.local['@local/shot'].commit, git(shot, 'rev-parse', 'HEAD'))
  // The plugin without a remote carries its source
  assert.equal(plugins.local['@local/solo'].source, 'files')
  assert.ok(files.includes('plugins/local/local__solo/index.js') && files.includes('plugins/local/local__solo/package.json'))
  assert.deepEqual(plugins.bundles, ['@local/shot', '@local/solo', 'dsh-context'])
  assert.deepEqual(first.notes, [], 'nothing unpushed or dirty')

  // Unpushed commit and uncommitted change are reported, and the link records the local commit
  await writeFile(join(shot, 'index.js'), 'export const v = 2\n'); git(shot, 'commit', '-qam', 'two')
  await writeFile(join(shot, 'extra.js'), 'x\n')
  const second = await A.engine.run('sync')
  assert.deepEqual(second.notes.map(n => n.code).sort(), ['dirty', 'unpushed'])
  assert.equal(second.notes.find(n => n.code === 'unpushed').n, 1)
  // Push it, so the other computer can check that commit out
  await rm(join(shot, 'extra.js')); git(shot, 'push', '-q')
  const third = await A.engine.run('sync')
  assert.deepEqual(third.notes, [])

  // Computer B has neither folder: shot is cloned at the recorded commit, solo is written from the backup
  await rm(join(T, 'A', 'plugins'), { recursive: true }) // same path on B, so remove A's copies first
  const B = await machine(T, 'B', {})
  await B.engine.connect({ token: 't', passphrase: 'pw-pw-pw-pw-pw' })
  const restored = await B.engine.run('restore')
  assert.deepEqual(restored.warnings, [], JSON.stringify(restored.warnings))
  assert.equal(await readFile(join(shot, 'index.js'), 'utf8'), 'export const v = 2\n', 'cloned at the pushed commit')
  assert.equal(git(shot, 'remote', 'get-url', 'origin'), remote, 'the clone keeps its remote')
  assert.equal(await readFile(join(solo, 'index.js'), 'utf8'), 'export const solo = true\n', 'source written from the backup')
  assert.ok(B.log.some(x => x[0] === 'install' && x[1] === shot && x[2] === true), JSON.stringify(B.log))
  assert.ok(B.log.some(x => x[0] === 'install' && x[1] === solo && x[2] === true))
  assert.ok(B.log.some(x => x[0] === 'install' && x[1] === 'dsh-context@^0.91.0'))

  // A link whose commit is not on the remote: the clone happens but checkout fails with a clear warning
  const C = await machine(T, 'C', {})
  await rm(join(T, 'A', 'plugins'), { recursive: true, force: true })
  const doc = JSON.parse(gh.read('plugins/plugins.json'))
  const { applyPluginState } = await import('../host/plugins.js')
  const { ensureLocalFolder } = await import('../host/local-plugins.js')
  doc.local['@local/shot'].commit = 'f'.repeat(40)
  const warnings = await applyPluginState({ pluginManager: (await import('./fake.mjs')).fakePluginManager(C.profileDir, []), profileDir: C.profileDir,
    selfName: '@local/dsh-github-sync', target: { ...doc, local: { '@local/shot': doc.local['@local/shot'] } }, additive: true,
    home: T, allowLocalRemotes: true,
    prepareLocal: (name, entry) => ensureLocalFolder(name, entry, undefined, T, { allowLocalRemotes: true }), fromPortable: p => p })
  assert.deepEqual(warnings.map(w => w.code), ['plugin-commit-missing'])
  console.log('LOCAL PLUGINS OK')
} finally {
  await rm(T, { recursive: true, force: true })
}
