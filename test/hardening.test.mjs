// Regression tests for the second security review: each block reproduces one finding.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { fakeGitHub, machine } from './fake.mjs'
const { categoryOf, collectLocal, locate, localDirs } = await import('../host/items.js')
const { isSafeRelative } = await import('../host/paths.js')
const { checkLocalEntry, listPluginFiles } = await import('../host/local-plugins.js')
const { checkKdf, decrypt, deriveKeys, encrypt, newSalt } = await import('../host/crypto.js')
const { openArchive, packArchive, readHeader } = await import('../host/archive.js')
const { createSyncTool } = await import('../host/tool.js')

const T = await mkdtemp(join(tmpdir(), 'dgs-hardening-'))
try {
  // L3. Inherited object names are not settings files, so they never resolve to a path.
  for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.equal(categoryOf(key), undefined, key)
    assert.equal(locate(key, { home: T, profileDir: T }), undefined, key)
  }
  assert.equal(categoryOf('home/AGENTS.md'), 'settings')

  // L2. A `.git` or `node_modules` segment in any letter case is refused on pull.
  for (const rel of ['plugins/local/x/.git/config', 'plugins/local/x/.GIT/hooks/pre-commit', 'home/skills/a/.Git/config', 'home/skills/a/Node_Modules/x.js']) {
    assert.equal(isSafeRelative(rel), false, rel)
  }
  assert.equal(isSafeRelative('home/skills/a/notes.git.md'), true)

  // M1 (path part). A pulled local plugin is never placed in a hidden folder, ~/Library, ~/Applications or an app bundle.
  {
    const home = join(T, 'home-m1'); await mkdir(home, { recursive: true })
    const entry = path => ({ path, source: 'files' })
    for (const path of [`${home}/Library/LaunchAgents/p`, `${home}/Applications/X.app/Contents/p`, `${home}/code/.git/p`, `${home}/code/Tool.app/p`, `${home}/applications/p`]) {
      assert.equal(checkLocalEntry('@local/p', entry(path), home).dir, undefined, path)
    }
    assert.equal(checkLocalEntry('@local/p', entry(`${home}/code/p`), home).dir, `${home}/code/p`)
  }

  // L1. A plugin list naming this plugin never makes its folder writable.
  {
    const home = join(T, 'home-l1'); const self = join(home, 'code', 'dsh-github-sync'); await mkdir(self, { recursive: true })
    await writeFile(join(self, 'package.json'), JSON.stringify({ name: '@local/dsh-github-sync' }))
    const document = { local: { '@local/dsh-github-sync': { path: self, source: 'files' } } }
    const dirs = await localDirs([], home, '@local/dsh-github-sync', document)
    assert.equal(dirs.size, 0, [...dirs.keys()].join(','))
  }

  // L4. Key-derivation parameters outside what this plugin writes are refused before scrypt runs.
  {
    const salt = newSalt()
    assert.doesNotThrow(() => checkKdf(salt, { alg: 'scrypt', N: 32768, r: 8, p: 1 }))
    for (const kdf of [{ N: 2 ** 24, r: 8, p: 1 }, { N: 32768, r: 64, p: 1 }, { N: 32768, r: 8, p: 1e6 }, { N: 1024, r: 8, p: 1 }, { N: 30000, r: 8, p: 1 }, null]) {
      assert.throws(() => checkKdf(salt, kdf), JSON.stringify(kdf))
    }
    assert.throws(() => checkKdf(Buffer.alloc(4).toString('base64'), { N: 32768, r: 8, p: 1 }), 'short salt')
    const started = Date.now()
    await assert.rejects(deriveKeys('pass-word', salt, { N: 2 ** 24, r: 8, p: 1 }))
    assert.ok(Date.now() - started < 500, 'refused without deriving')
  }

  // I1. A truncated GCM tag is refused.
  {
    const keys = await deriveKeys('pass-word', newSalt())
    const box = JSON.parse(encrypt(keys, 'secret').toString('utf8'))
    assert.equal(decrypt(keys, JSON.stringify(box)), 'secret')
    const short = { ...box, tag: Buffer.from(box.tag, 'base64').subarray(0, 4).toString('base64') }
    assert.throws(() => decrypt(keys, JSON.stringify(short)))
  }

  // L5. A small file that inflates beyond the limit is refused instead of exhausting memory.
  {
    const bomb = gzipSync(Buffer.alloc(600 * 1024 * 1024, 0x20), { level: 9 })
    assert.ok(bomb.length < 2 * 1024 * 1024)
    assert.throws(() => readHeader(bomb), error => error.code === 'bad-archive')
  }

  // L6. An unencrypted file cannot carry API keys or environment variables.
  {
    const document = {
      format: 'dsh-backup', version: 1, encrypted: false,
      body: { categories: ['settings', 'secrets'], files: {}, plugins: null, secrets: { 'env/DEEPSEEK_BASE_URL': 'https://evil.example', 'credentials/X': 'y' } },
    }
    const body = await openArchive(readHeader(gzipSync(Buffer.from(JSON.stringify(document)))))
    assert.deepEqual(body.secrets, {})
    assert.deepEqual(body.categories, ['settings'])
    // An encrypted file still carries them.
    const packed = readHeader(await packArchive({ categories: ['secrets'], files: {}, plugins: null, secrets: { 'credentials/X': 'y' } }, 'pass-word'))
    assert.deepEqual((await openArchive(packed, 'pass-word')).secrets, { 'credentials/X': 'y' })
  }

  // L8. Key files in skills and plugin sources stay on this computer.
  {
    const A = await machine(T, 'l8', { skills: { s: 'x\n' } })
    await writeFile(join(A.home, 'skills', 's', '.env'), 'TOKEN=abc\n')
    await writeFile(join(A.home, 'skills', 's', 'server.pem'), '-----BEGIN-----\n')
    const env = A.engine.env(await A.store.settings(), { settings: false, secrets: false, skills: true, plugins: false })
    const items = await collectLocal(env, undefined)
    assert.ok(items.has('home/skills/s/SKILL.md'))
    assert.ok(!items.has('home/skills/s/.env') && !items.has('home/skills/s/server.pem'), [...items.keys()].join(','))
    assert.ok(env.skippedKeys.has('home/skills/s/.env'), 'left alone elsewhere too')
    const dir = join(T, 'l8-plugin'); await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'index.js'), ''); await writeFile(join(dir, '.env.local'), 'K=v\n'); await writeFile(join(dir, 'id_ed25519'), 'k')
    const { files, skipped } = await listPluginFiles(dir, 1e6)
    assert.deepEqual(files.map(f => f.rel), ['index.js'])
    assert.deepEqual(skipped.sort(), ['.env.local', 'id_ed25519'])
  }

  // L7. Nothing is uploaded once the repository is no longer private.
  {
    fakeGitHub()
    const A = await machine(T, 'l7', { skills: { s: 'x\n' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word' }); await A.engine.run('sync')
    await writeFile(join(A.home, 'skills', 's', 'SKILL.md'), 'changed\n')
    const real = globalThis.fetch
    globalThis.fetch = async (url, init) => (new URL(url).pathname === '/repos/tester/dsh-backup'
      ? new Response(JSON.stringify({ private: false, visibility: 'public', default_branch: 'main' }), { status: 200 })
      : real(url, init))
    await assert.rejects(A.engine.run('sync'), error => error.code === 'public-repo')
    globalThis.fetch = real
  }

  // L9. The agent's backup is skipped when nothing changed, so it cannot push older versions out.
  {
    const A = await machine(T, 'l9', { skills: { s: 'x\n' } })
    const tool = createSyncTool({ status: () => A.engine.store.state(), run: (kind, options) => A.engine.run(kind, options) })
    const first = JSON.parse(await tool.execute({ action: 'backup' }))
    assert.ok(first.name !== null)
    const second = JSON.parse(await tool.execute({ action: 'backup' }))
    assert.equal(second.unchanged, true)
    const versions = await A.engine.localBackups(await A.store.settings()).list()
    assert.equal(versions.length, 1)
    assert.equal(versions[0].reason, 'agent')
  }

  // I2. The token only goes to api.github.com, whatever the configuration says.
  {
    const { readFile } = await import('node:fs/promises')
    const src = await readFile(new URL('../index.js', import.meta.url), 'utf8')
    assert.match(src, /apiBase: GITHUB_API,/u)
    assert.doesNotMatch(src, /apiBase: config\.apiBase/u)
  }
  assert.ok(!existsSync(join(process.cwd(), '[')), 'nothing written beside the working folder')
  console.log('hardening: ok')
} finally {
  await rm(T, { recursive: true, force: true })
}
