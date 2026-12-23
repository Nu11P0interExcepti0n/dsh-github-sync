// Render the settings page to text with a stub React, for the main statuses. Run: node test/render.cjs [zh|en]
const fs = require('fs'), vm = require('vm'), path = require('path')
let mod; globalThis.window = { __ModuleLoader__: { load: m => { mod = m } } }
const src = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
  .replace('function SyncSection({ t }) {', 'globalThis.__stores = { statusStore, inventoryStore }\n    function SyncSection({ t }) {')
vm.runInThisContext(src)
const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) })
let idx = 0; const states = []
const React = { createElement: h, Fragment: 'frag', useId: () => 'id', useRef: () => ({ current: null }), useEffect: () => {},
  useState: v => { const i = idx++; if (!(i in states)) states[i] = v; return [states[i], nv => { states[i] = typeof nv === 'function' ? nv(states[i]) : nv }] },
  useSyncExternalStore: (s, get) => get(), forwardRef: f => p => f(p, null) }
const plugin = mod.factory(n => (n === 'react' ? React : n === 'react-dom' ? { createPortal: node => node } : null))
const dicts = {}; let Section
globalThis.document = { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} }, body: {} }
plugin.apply({ effect: f => f(), locale: { register: (ns, l, d) => { dicts[l] = d; return () => {} }, bind: () => k => k },
  slots: { inject: (n, f) => f(), register: (o, c) => { if (o.name === 'settings.section') Section = c } } })
const lang = process.argv[2] === 'en' ? 'en' : 'zh'
const missing = new Set()
const t = (k, p = {}) => { const v = dicts[lang][k]; if (v === undefined) { missing.add(k); return k } return v.replace(/\{(\w+)\}/g, (_, x) => String(p[x] ?? '')) }
const text = n => { if (n == null || n === false || n === true) return ''; if (typeof n !== 'object') return String(n)
  if (typeof n.type === 'function') return text(n.type({ ...n.props, children: n.children })); return n.children.map(text).filter(Boolean).join(' | ') }
const { statusStore, inventoryStore } = globalThis.__stores
const rendered = []
const show = (label, status, inv) => {
  idx = 0; states.length = 0
  statusStore.snapshot = { value: status, error: undefined }
  inventoryStore.snapshot = inv
  const out = text(h(Section, { t })).replace(/ \| /g, ' · ')
  rendered.push(out)
  console.log(`\n### ${label}\n` + out)
}
const ago = m => new Date(Date.now() - m * 60_000).toISOString()
const backups = Array.from({ length: 7 }, (_, i) => ({ name: `dsh-backup-2026121${i}-150000-auto.dshbackup`, size: 2400 + i * 10, at: ago(60 * 24 * i + 5), reason: i === 0 ? 'manual' : 'auto' }))
const inv = {
  settings: ['profile-patch', 'agents'],
  secrets: [{ name: 'DEEPSEEK_API_KEY', env: false, excluded: false }, { name: 'CC_SWITCH_DSH_PROXY_KEY', env: false, excluded: false }, { name: 'MAGPIE_GATEWAY_KEY', env: true, excluded: true }],
  skills: [], linkedSkills: Array.from({ length: 100 }, (_, i) => `s${i}`),
  plugins: [{ name: 'dsh-context', title: { en: 'dsh-context' }, enabled: true }, { name: '@deepseek-ai/dsh-cua-bundle', title: { en: 'Computer Use', zh: '电脑操作' }, enabled: true, official: true }],
  selfPlugin: { name: '@local/dsh-github-sync', title: { en: 'GitHub sync', zh: 'GitHub 同步' } },
  localPlugins: [{ name: '@local/dsh-screenshot', title: { en: 'Screenshot', zh: '截图' }, enabled: true, via: 'git', url: 'https://github.com/Nu11P0interExcepti0n/dsh-screenshot.git', unpushed: 0, dirty: false }, { name: '@local/notes', title: { en: 'notes' }, enabled: true, via: 'files', url: null, unpushed: null, dirty: false }],
}
const base = { version: 2, connected: true, login: 'me', repo: { owner: 'me', name: 'dsh-backup', branch: 'main' }, hasPassphrase: true,
  settings: { interval: 60, mode: 'two-way', categories: { settings: true, secrets: true, skills: true, plugins: true }, excludeSecrets: ['MAGPIE_GATEWAY_KEY'], backupKeep: 14 },
  running: null, lastSync: ago(3), lastResult: null, pendingChoice: null, conflicts: [], nextCheckAt: new Date(Date.now() + 12 * 60_000).toISOString(),
  backupDir: '~/Documents/deepseek-harness/backups', backupDirCustom: false, backups, lastBackup: backups[0].at, canChooseFolder: true }
show('未连接', { ...base, connected: false, repo: null, login: null, hasPassphrase: false, lastSync: null, backups: [] }, inv)
show('已连接，正常', base, inv)
show('新电脑：已有备份待选择', { ...base, lastSync: null, pendingChoice: { updatedAt: ago(90), updatedBy: 'MacBook-Pro' } }, inv)
show('冲突', { ...base, conflicts: [{ kind: 'agents', name: 'AGENTS.md', count: 1 }] }, inv)
show('同步失败', { ...base, lastResult: { ok: false, kind: 'sync', at: ago(2), error: { code: 'network', message: 'fetch failed' } } }, inv)
show('正在同步', { ...base, running: 'sync' }, null)
show('稍后处理', { ...base, lastSync: null, pendingChoice: { updatedAt: ago(90), updatedBy: 'MacBook-Pro', dismissed: true } }, inv)
show('无口令', { ...base, hasPassphrase: false }, inv)
show('备份失败', { ...base, backupError: { ok: false, kind: 'backup', at: ago(30), error: { code: 'failed', message: 'EACCES: permission denied' } } }, inv)
show('清单读取失败', base, { error: new Error('temporary') })
// One failure line for the whole section, not one copy in every category.
const failure = t('inv.failed')
const failureCount = rendered.at(-1).split(failure).length - 1
if (failureCount !== 1) { console.log('\nINVENTORY FAILURE COUNT:', failureCount); process.exitCode = 1 }
if (missing.size) { console.log('\nMISSING KEYS:', [...missing].join(', ')); process.exitCode = 1 }
const zh = Object.keys(dicts.zh), en = Object.keys(dicts.en)
console.log('\nkeys zh/en:', zh.length, en.length, '| zh-only:', zh.filter(k => !en.includes(k)).join(',') || 'none', '| en-only:', en.filter(k => !zh.includes(k)).join(',') || 'none')
