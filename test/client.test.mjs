// Client regressions that need no DOM: the inventory store retries a failed read while the page is open.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = (await readFile(new URL('../client.js', import.meta.url), 'utf8'))
  .replace('function SyncSection({ t }) {', 'globalThis.__stores = { statusStore, inventoryStore }\n    function SyncSection({ t }) {')
  .replace('function ExportDialog({ t, status, onClose }) {', 'globalThis.__ExportDialog = ExportDialog\n    function ExportDialog({ t, status, onClose }) {')
let mod
globalThis.window = { __ModuleLoader__: { load: value => { mod = value } } }
vm.runInThisContext(source)
assert.ok(mod, 'client module evaluated')
let hookStates = []
let hookIndex = 0
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  Fragment: 'frag',
  useId: () => 'id',
  useRef: () => ({ current: null }),
  useEffect: () => {},
  useState: (initial) => {
    const index = hookIndex++
    if (!(index in hookStates)) hookStates[index] = typeof initial === 'function' ? initial() : initial
    return [hookStates[index], value => { hookStates[index] = typeof value === 'function' ? value(hookStates[index]) : value }]
  },
  useSyncExternalStore: (subscribe, get) => get(),
  forwardRef: f => f,
}
const render = (component, props) => { hookIndex = 0; return component(props) }
mod.factory(name => (name === 'react' ? React : name === 'react-dom' ? { createPortal: node => node } : {}))
const { inventoryStore } = globalThis.__stores
const ExportDialog = globalThis.__ExportDialog
assert.equal(typeof ExportDialog, 'function', 'export dialog is available to the test')
inventoryStore.retryDelay = 20

const inventory = {
  settings: ['profile-patch'], secrets: [], skills: [], linkedSkills: [], plugins: [], localPlugins: [],
}
let failing = true
let calls = 0
const realFetch = globalThis.fetch
globalThis.fetch = async () => {
  calls += 1
  return failing
    ? Response.json({ error: { code: 'failed', message: 'temporary' } }, { status: 500 })
    : Response.json(inventory)
}
const waitFor = async (predicate, message) => {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail(message)
}

try {
  const unsubscribe = inventoryStore.subscribe(() => {})
  await waitFor(() => inventoryStore.getSnapshot()?.error !== undefined, 'the failed read reaches the store')
  const afterFailure = calls
  failing = false
  await waitFor(() => inventoryStore.getSnapshot()?.settings !== undefined, 'the open page retries and recovers')
  assert.deepEqual(inventoryStore.getSnapshot(), inventory)
  assert.ok(calls > afterFailure, 'a retry was requested')

  // Leaving the page stops the retry timer.
  failing = true
  await inventoryStore.refresh()
  const stoppedAt = calls
  unsubscribe()
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(calls, stoppedAt, 'no retry after the last listener leaves')

  // A download in flight cannot be dismissed by mistake: the dialog stays until it settles.
  hookStates = []
  globalThis.fetch = () => new Promise(() => {})
  let closed = 0
  const props = { t: key => key, status: { hasPassphrase: true }, onClose: () => { closed += 1 } }
  const first = render(ExportDialog, props)
  assert.notEqual(first.props.footer[0].props.disabled, true, 'Cancel is available before export')
  void first.props.footer[1].props.onClick()
  const busy = render(ExportDialog, props)
  assert.equal(busy.props.busy, true, 'export marks the dialog busy')
  assert.equal(busy.props.footer[0].props.disabled, true, 'Cancel is disabled while exporting')
  globalThis.document = { body: {} }
  const dialog = render(busy.type, busy.props)
  assert.equal(dialog.children[1].props['aria-busy'], true, 'the dialog exposes its busy state')
  busy.props.onClose()
  assert.equal(closed, 0, 'Escape, the mask and Cancel cannot dismiss an export in flight')
  console.log('CLIENT OK')
} finally {
  globalThis.fetch = realFetch
  inventoryStore.dispose?.()
}
