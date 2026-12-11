// Render the settings page to text with a stub React, for every main status. Run: node test/render.cjs
const fs = require('fs'), vm = require('vm'), path = require('path')
let mod; globalThis.window = { __ModuleLoader__: { load: m => { mod = m } } }
const src = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8').replace('function SyncSection({ t }) {', 'globalThis.__store = statusStore\n    function SyncSection({ t }) {')
vm.runInThisContext(src)
const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) })
let idx = 0; const states = []
const React = { createElement: h, Fragment: 'frag', useId: () => 'id', useRef: () => ({ current: null }), useEffect: () => {},
  useState: v => { const i = idx++; if (!(i in states)) states[i] = v; return [states[i], nv => { states[i] = typeof nv === 'function' ? nv(states[i]) : nv }] },
  useSyncExternalStore: (s, get) => get(), forwardRef: f => p => f(p, null) }
const ReactDOM = { createPortal: node => node }
const plugin = mod.factory(n => (n === 'react' ? React : n === 'react-dom' ? ReactDOM : null))
const dicts = {}; let Section
globalThis.document = { createElement: () => ({ dataset: {}, remove() {} }), head: { appendChild() {} }, body: {} }
plugin.apply({ effect: f => f(), locale: { register: (ns, l, d) => { dicts[l] = d; return () => {} }, bind: () => k => k },
  slots: { inject: (n, f) => f(), register: (o, c) => { if (o.name === 'settings.section') Section = c } } })
const lang = process.argv[2] === 'en' ? 'en' : 'zh'
const t = (k, p = {}) => { const v = dicts[lang][k]; if (v === undefined) { missing.add(k); return k } return v.replace(/\{(\w+)\}/g, (_, x) => String(p[x] ?? '')) }
const missing = new Set()
const text = n => { if (n == null || n === false || n === true) return ''; if (typeof n !== 'object') return String(n)
  if (typeof n.type === 'function') return text(n.type({ ...n.props, children: n.children })); return n.children.map(text).filter(Boolean).join(' | ') }
const show = (label, status, dialog) => { idx = 0; states.length = 0; globalThis.__store.snapshot = { value: status, error: undefined }
  if (dialog) { text(h(Section, { t })); states[3] = dialog; idx = 0 }
  console.log(`\n### ${label}\n` + text(h(Section, { t }))) }
const backups = [{ name: 'dsh-backup-20261211-150000-auto.dshbackup', size: 48213, at: '2026-12-11T07:00:00Z', reason: 'auto' }]
const base = { version: 2, connected: true, login: 'me', repo: { owner: 'me', name: 'dsh-backup', branch: 'main' }, hasPassphrase: true,
  settings: { interval: 3, mode: 'two-way', categories: { settings: true, secrets: true, skills: true, plugins: true }, excludeSecrets: ['MAGPIE_GATEWAY_KEY'], backupInterval: 1440, backupKeep: 7 },
  running: null, lastSync: new Date().toISOString(), lastResult: null, pendingChoice: null, conflicts: [],
  backupDir: '~/.dsh/storages/github-sync/backups', backupDirCustom: false, backups, lastBackup: backups[0].at, canChooseFolder: true }
show('已连接', base)
show('未连接（无口令）', { ...base, connected: false, repo: null, login: null, hasPassphrase: false, lastSync: null, backups: [] })
show('导入结果', { ...base, lastResult: { ok: true, kind: 'import', label: 'file', at: new Date().toISOString(), applied: [{ kind: 'profile-patch', name: '', count: 1 }], warnings: [], reloadSuggested: true } })
show('导出弹窗', base, { kind: 'export' })
show('版本弹窗', base, { kind: 'versions' })
if (missing.size) { console.log('\nMISSING KEYS:', [...missing].join(', ')); process.exitCode = 1 }
const zh = Object.keys(dicts.zh), en = Object.keys(dicts.en)
console.log('\nkeys zh/en:', zh.length, en.length, '| zh-only:', zh.filter(k => !en.includes(k)).join(',') || 'none', '| en-only:', en.filter(k => !zh.includes(k)).join(',') || 'none')
