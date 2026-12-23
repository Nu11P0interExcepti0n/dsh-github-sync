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
const { describeArchive } = await import('../host/archive.js')
const { stripUserInfo } = await import('../host/local-plugins.js')
const { applyPluginState } = await import('../host/plugins.js')
const { GitHub } = await import('../host/github.js')
const { Store } = await import('../host/store.js')
const { fakePluginManager } = await import('./fake.mjs')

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
    await assert.rejects(deriveKeys('pass-word-12', salt, { N: 2 ** 24, r: 8, p: 1 }))
    assert.ok(Date.now() - started < 500, 'refused without deriving')
  }

  // I1. A truncated GCM tag is refused.
  {
    const keys = await deriveKeys('pass-word-12', newSalt())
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
    const packed = readHeader(await packArchive({ categories: ['secrets'], files: {}, plugins: null, secrets: { 'credentials/X': 'y' } }, 'pass-word-12'))
    assert.deepEqual((await openArchive(packed, 'pass-word-12')).secrets, { 'credentials/X': 'y' })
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
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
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

  // ---- Third review ----

  // R1. The import dialog shows an npm or Git plugin's real source, not "[object Object]".
  {
    const info = describeArchive({ createdAt: null, host: null }, {
      categories: ['plugins'], files: {}, secrets: {},
      plugins: { version: 3, bundles: [], dependencies: { evil: { spec: 'git+https://attacker.example/evil.git' } }, local: {} },
    })
    assert.deepEqual(info.pluginSources, [{ name: 'evil', source: 'git+https://attacker.example/evil.git' }])
  }

  // R2. A small file that parses into millions of objects is refused before JSON.parse runs.
  {
    const text = `{"format":"dsh-backup","version":1,"encrypted":false,"body":{"categories":[],"files":{},"x":[${'{},'.repeat(1_000_000)}{}]}}`
    const started = Date.now()
    assert.throws(() => readHeader(gzipSync(Buffer.from(text))), error => error.code === 'bad-archive')
    assert.ok(Date.now() - started < 2000, 'refused quickly')
    // Secret values that are not strings are dropped instead of written as "[object Object]".
    const body = await openArchive(readHeader(await packArchive({ categories: ['secrets'], files: {}, plugins: null, secrets: { 'credentials/A': 'ok', 'credentials/B': { x: 1 }, '__proto__/x': 'y' } }, 'pass-word-12')), 'pass-word-12')
    assert.deepEqual(body.secrets, { 'credentials/A': 'ok' })
  }

  // R3. Editing the manifest's plain list of key hashes, or removing the encrypted file, does not delete API keys.
  {
    const gh = fakeGitHub()
    const A = await machine(T, 'r3', { creds: { OPENAI_API_KEY: 'sk-1', OTHER: 'o' } })
    await A.engine.connect({ token: 't', passphrase: 'pass-word-12' }); await A.engine.run('sync')
    const manifest = JSON.parse(gh.read('dsh-sync.json'))
    gh.write('dsh-sync.json', JSON.stringify({ ...manifest, secrets: {} }))
    const tampered = await A.engine.run('sync')
    assert.deepEqual(tampered.deleteLocal, [], JSON.stringify(tampered.deleteLocal))
    assert.match(await A.read('.credentials.yaml'), /OPENAI_API_KEY: sk-1/u)
    gh.remove('secrets/secrets.enc')
    const missing = await A.engine.run('sync')
    assert.deepEqual(missing.deleteLocal, [])
    assert.ok(missing.notes.some(note => note.code === 'secrets-missing'), JSON.stringify(missing.notes))
    assert.match(await A.read('.credentials.yaml'), /OTHER: o/u)
  }

  // R4. A dependency name that is not a package name is refused, so `name@spec` cannot become a path.
  {
    const A = await machine(T, 'r4')
    const warnings = await applyPluginState({
      pluginManager: fakePluginManager(A.profileDir, A.log), profileDir: A.profileDir, selfName: '@local/dsh-github-sync',
      target: { version: 3, bundles: ['file:/tmp/x.tgz#'], dependencies: { 'file:/tmp/x.tgz#': { spec: '1' } }, local: {} }, additive: true,
    })
    assert.ok(warnings.some(w => w.code === 'plugin-entry-refused'), JSON.stringify(warnings))
    assert.equal(A.log.filter(([op]) => op === 'install').length, 0, JSON.stringify(A.log))
  }

  // R5. Credentials written into a remote URL never reach the backup.
  assert.equal(stripUserInfo('https://u:p@ss@github.com/a/b.git'), 'https://github.com/a/b.git')
  assert.equal(stripUserInfo('https://ghp_token@github.com/a/b.git?access_token=x#y'), 'https://github.com/a/b.git')
  assert.equal(stripUserInfo('ssh://git:pw@host.example/a.git'), 'ssh://host.example/a.git')
  assert.equal(stripUserInfo('ssh://git@host.example/a.git'), 'ssh://git@host.example/a.git')
  assert.equal(stripUserInfo('git@github.com:a/b.git'), 'git@github.com:a/b.git')

  // R6. An imported file never sets variables that change how programs start.
  {
    const A = await machine(T, 'r6', { env: 'KEEP=1\n' })
    const document = readHeader(await packArchive({ categories: ['secrets'], files: {}, plugins: null, secrets: { 'env/NODE_OPTIONS': '--require /tmp/x.js', 'env/DYLD_INSERT_LIBRARIES': '/tmp/x.dylib', 'env/FINE': 'yes' } }, 'pass-word-12'))
    const body = await openArchive(document, 'pass-word-12')
    assert.deepEqual(describeArchive(document, body).riskyEnv, ['DYLD_INSERT_LIBRARIES', 'NODE_OPTIONS'])
    const result = await A.engine.run('apply-archive', { body, categories: { settings: false, secrets: true, skills: false, plugins: false }, label: 'file' })
    const env = await A.read('.env')
    assert.match(env, /FINE=yes/u)
    assert.doesNotMatch(env, /NODE_OPTIONS|DYLD_INSERT_LIBRARIES/u)
    assert.deepEqual(result.warnings.filter(w => w.code === 'env-refused').map(w => w.name), ['DYLD_INSERT_LIBRARIES', 'NODE_OPTIONS'])
  }

  // R7. Concurrent state writers keep each other's fields.
  {
    const store = new Store(join(T, 'r7'), undefined)
    await Promise.all([
      store.updateState(state => ({ ...state, a: 1 })),
      store.updateState(state => ({ ...state, b: 2 })),
      store.updateState(state => ({ ...state, c: 3 })),
    ])
    assert.deepEqual(await store.state(), { a: 1, b: 2, c: 3 })
  }

  // R10. Concurrent settings writers keep each field, too: two quick choices cannot erase one another.
  {
    const store = new Store(join(T, 'r10'), undefined)
    const readJson = store.readJson.bind(store)
    let readers = 0
    let release
    const allRead = new Promise(resolve => { release = resolve })
    store.readJson = async (name, fallback) => {
      const value = await readJson(name, fallback)
      if (name === 'settings.json') {
        readers += 1
        if (readers === 3) release()
        // With serialized writes only one reader arrives at a time; do not wait for the others.
        await Promise.race([allRead, new Promise(resolve => setTimeout(resolve, 100))])
      }
      return value
    }
    await Promise.all([
      store.updateSettings({ interval: 15 }),
      store.updateSettings({ backupKeep: 7 }),
      store.updateSettings({ mode: 'backup-only' }),
    ])
    const settings = await store.settings()
    assert.equal(settings.interval, 15)
    assert.equal(settings.backupKeep, 7)
    assert.equal(settings.mode, 'backup-only')
  }

  // R8. A blob larger than the limit is refused from its tree size, before it is downloaded.
  {
    const client = new GitHub({ token: 't', maxBlobBytes: 10 })
    const real = globalThis.fetch
    let fetched = 0
    globalThis.fetch = async (url) => {
      fetched += 1
      if (String(url).includes('/git/trees/')) return new Response(JSON.stringify({ tree: [{ path: 'a', type: 'blob', sha: 'abc', mode: '100644', size: 11 }] }), { status: 200 })
      return new Response(JSON.stringify({ content: Buffer.alloc(11).toString('base64'), encoding: 'base64' }), { status: 200 })
    }
    const repo = { owner: 'o', name: 'n', branch: 'main' }
    await client.tree(repo, 'root')
    await assert.rejects(client.blob(repo, 'abc'), error => error.code === 'too-large')
    assert.equal(fetched, 1, 'the blob itself was not requested')
    globalThis.fetch = real
  }

  // R9. A new passphrase needs 12 characters; one that matches an existing backup is accepted as it is.
  {
    fakeGitHub()
    const A = await machine(T, 'r9')
    await assert.rejects(A.engine.connect({ token: 't', passphrase: 'only-eleven' }), error => error.code === 'short-passphrase')
  }
  assert.ok(!existsSync(join(process.cwd(), '[')), 'nothing written beside the working folder')
  console.log('hardening: ok')
} finally {
  await rm(T, { recursive: true, force: true })
}
