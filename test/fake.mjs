// Shared test fixtures: an in-memory GitHub, a credentials service and a fake Plugin Manager.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export function fakeGitHub() {
  const blobs = new Map(), trees = new Map(), commits = new Map(); let head = null, n = 0
  const sha = s => createHash('sha1').update(s).digest('hex'); const bsha = b => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex')
  const res = (s, b) => new Response(b === undefined ? '' : JSON.stringify(b), { status: s })
  globalThis.fetch = async (url, init = {}) => { const p = new URL(url).pathname, b = init.body ? JSON.parse(init.body) : undefined; let x
    if (p === '/user') return res(200, { login: 'tester' })
    if (p === '/repos/tester/dsh-backup') return res(200, { private: true, default_branch: 'main' })
    if (p.endsWith('/contents/README.md')) { const buf = Buffer.from(b.content, 'base64'), s = bsha(buf); blobs.set(s, buf); const t = sha('t' + n++); trees.set(t, new Map([['README.md', { sha: s, mode: '100644' }]])); const c = sha('c' + n++); commits.set(c, t); head = c; return res(201, {}) }
    if (p.endsWith('/git/ref/heads/main')) return head ? res(200, { object: { sha: head } }) : res(409, {})
    if ((x = /commits\/(\w+)$/.exec(p))) return res(200, { tree: { sha: commits.get(x[1]) } })
    if ((x = /trees\/(\w+)$/.exec(p))) return res(200, { tree: [...trees.get(x[1])].map(([path, e]) => ({ path, type: 'blob', ...e })) })
    if ((x = /blobs\/(\w+)$/.exec(p))) return res(200, { content: blobs.get(x[1]).toString('base64'), encoding: 'base64' })
    if (p.endsWith('/git/blobs')) { const buf = Buffer.from(b.content, 'base64'), s = bsha(buf); blobs.set(s, buf); return res(201, { sha: s }) }
    if (p.endsWith('/git/trees')) { const mp = new Map(trees.get(b.base_tree)); for (const e of b.tree) e.sha === null ? mp.delete(e.path) : mp.set(e.path, { sha: e.sha, mode: e.mode }); const t = sha('t' + n++); trees.set(t, mp); return res(201, { sha: t }) }
    if (p.endsWith('/git/commits')) { const c = sha('c' + n++); commits.set(c, b.tree); return res(201, { sha: c }) }
    if (p.endsWith('/git/refs/heads/main')) { head = b.sha; return res(200, {}) }
    return res(404, { message: p }) }
  // write: a commit made outside the plugin (another tool, or someone tampering with the repository).
  const write = (path, text) => { const buf = Buffer.from(text), s = bsha(buf); blobs.set(s, buf); const mp = new Map(trees.get(commits.get(head))); mp.set(path, { sha: s, mode: '100644' }); const t = sha('t' + n++); trees.set(t, mp); const c = sha('c' + n++); commits.set(c, t); head = c }
  const remove = (path) => { const mp = new Map(trees.get(commits.get(head))); mp.delete(path); const t = sha('t' + n++); trees.set(t, mp); const c = sha('c' + n++); commits.set(c, t); head = c }
  return { files: () => [...trees.get(commits.get(head)).keys()].sort(), read: path => blobs.get(trees.get(commits.get(head)).get(path).sha).toString('utf8'), write, remove }
}
export class FakeCredentials {
  constructor(home) { this.home = home; this.records = new Map() }
  async readRecord(k) { return this.records.get(k) }
  async modifyRecord(k, f) { const v = await f(this.records.get(k)); if (v) this.records.set(k, v); return this.records.get(k) }
  async deleteRecord(k) { this.records.delete(k) }
  async text() { try { return await readFile(join(this.home, '.credentials.yaml'), 'utf8') } catch { return 'version: 1\nrefs:\n' } }
  async set(name, value) { const t = (await this.text()).split('\n').filter(l => !l.startsWith(`  ${name}:`)); t.splice(t.indexOf('refs:') + 1, 0, `  ${name}: ${value}`); await writeFile(join(this.home, '.credentials.yaml'), t.join('\n')) }
  async unset(name) { const t = (await this.text()).split('\n').filter(l => !l.startsWith(`  ${name}:`)); await writeFile(join(this.home, '.credentials.yaml'), t.join('\n')) }
}
export function fakePluginManager(profileDir, log, { fail = false } = {}) {
  const readPj = async () => JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
  const writePj = pj => writeFile(join(profileDir, 'package.json'), JSON.stringify(pj))
  return {
    async listBundles() { return [{ name: 'cua', optional: true, availability: 'installation' }, { name: 'base', optional: false, availability: 'installation' }] },
    async installBundle(spec, o) { log.push(['install', spec, o.enabled]); if (fail) return { application: 'failed', error: { code: 'operation-error', diagnostic: 'offline' } }
      const pj = await readPj()
      // A folder installs as link:<folder> under the name in its package.json, like Plugin Manager.
      let name, saved
      if (spec.startsWith('/')) { name = JSON.parse(await readFile(join(spec, 'package.json'), 'utf8')).name; saved = `link:${spec}` }
      else if (/^(github:|git\+|https?:)/u.test(spec)) { name = spec.replace(/^github:[^/]+\//u, '').replace(/#.*$/u, ''); saved = spec }
      else { name = spec.replace(/@[^@/]+$/, ''); saved = spec.slice(name.length + 1) }
      pj.dependencies[name] = saved; if (o.enabled) pj.dsh.profile.bundles.push(name); await writePj(pj); return { application: 'applied' } },
    async removeBundle(name) { log.push(['remove', name]); const pj = await readPj(); delete pj.dependencies[name]; pj.dsh.profile.bundles = pj.dsh.profile.bundles.filter(x => x !== name); await writePj(pj); return { application: 'applied' } },
    async setBundleEnabled(name, on) { log.push(['enable', name, on]); const pj = await readPj(); pj.dsh.profile.bundles = on ? [...new Set([...pj.dsh.profile.bundles, name])] : pj.dsh.profile.bundles.filter(x => x !== name); await writePj(pj); return { application: 'applied' } },
  }
}
export async function machine(T, name, { deps = {}, bundles = ['base'], patch = '[]\n', agents, creds, env, skills = {}, fail = false } = {}) {
  const { SyncEngine } = await import('../host/engine.js'); const { Store } = await import('../host/store.js')
  const home = join(T, name, '.dsh'), profileDir = join(home, 'profiles', 'desktop'), selfDir = join(profileDir, 'node_modules', '@local', 'dsh-github-sync')
  await mkdir(selfDir, { recursive: true })
  await writeFile(join(profileDir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles } }, dependencies: deps }))
  await writeFile(join(profileDir, 'cordis.patch.yml'), patch)
  if (agents !== undefined) await writeFile(join(home, 'AGENTS.md'), agents)
  if (creds !== undefined) await writeFile(join(home, '.credentials.yaml'), `version: 1\nrefs:\n${Object.entries(creds).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`)
  if (env !== undefined) await writeFile(join(home, '.env'), env)
  for (const [skill, text] of Object.entries(skills)) { await mkdir(join(home, 'skills', skill), { recursive: true }); await writeFile(join(home, 'skills', skill, 'SKILL.md'), text) }
  const credentials = new FakeCredentials(home), log = []
  const store = new Store(join(home, 'storages', 'github-sync'), credentials)
  // Each test machine keeps its own backups; the real default folder is never touched.
  await store.updateSettings({ backupDir: join(T, name, 'backups') })
  // The test folder stands in for the user's home folder: pulled local plugins must live under it.
  const engine = new SyncEngine({ store, credentials, pluginManager: fakePluginManager(profileDir, log, { fail }), home, profileDir, selfName: '@local/dsh-github-sync', selfDir,
    userHome: T, allowLocalRemotes: true, config: { maxFileBytes: 1e6, requestTimeoutMs: 5000, apiBase: 'https://api.github.com' } })
  return { home, profileDir, engine, store, log, credentials, read: p => readFile(join(home, p), 'utf8') }
}
