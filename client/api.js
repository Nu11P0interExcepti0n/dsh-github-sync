// Fragment of client.js: Host requests and a shared, polled status store.
const ROUTE = 'api/github-sync'
/** Routes the Host registers for GET; every other route is POST. test/routes.test.mjs checks this against index.js. */
const GET_ROUTES = new Set(['status', 'inventory'])

async function api(name, body) {
  let response
  try {
    response = await fetch(`${ROUTE}/${name}`, {
      method: GET_ROUTES.has(name) ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    })
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { code: 'failed' })
  }
  let data = null
  try { data = await response.json() } catch { /* empty body */ }
  if (!response.ok) {
    const code = data?.error?.code ?? (response.status === 404 ? 'missing-host' : 'failed')
    throw Object.assign(new Error(data?.error?.message ?? `HTTP ${String(response.status)}`), { code })
  }
  return data
}

/** POST a file's bytes; an archive passphrase travels in a header, never in the URL. */
async function apiBytes(path, file, passphrase) {
  let response
  try {
    response = await fetch(`${ROUTE}/${path}`, {
      method: 'POST', cache: 'no-store', body: file,
      headers: { 'content-type': 'application/octet-stream', ...(passphrase ? { 'x-sync-passphrase': encodeURIComponent(passphrase) } : {}) },
    })
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { code: 'failed' })
  }
  let data = null
  try { data = await response.json() } catch { /* empty body */ }
  if (!response.ok) throw Object.assign(new Error(data?.error?.message ?? `HTTP ${String(response.status)}`), { code: data?.error?.code ?? 'failed' })
  return data
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Status shared by every mounted view: polls fast while a sync runs, slowly otherwise. */
const statusStore = {
  value: undefined,
  error: undefined,
  listeners: new Set(),
  timer: undefined,
  inflight: undefined,
  snapshot: { value: undefined, error: undefined },
  publish() {
    this.snapshot = { value: this.value, error: this.error }
    for (const listener of [...this.listeners]) listener()
  },
  set(value) {
    if (value === null || typeof value !== 'object' || typeof value.connected !== 'boolean') return
    // When an operation ends, what is on this computer may have changed.
    if (this.value?.running && !value.running) void inventoryStore.refresh()
    this.value = value
    this.error = undefined
    this.publish()
    this.schedule()
  },
  refresh() {
    if (this.inflight !== undefined) return this.inflight
    this.inflight = api('status')
      .then((value) => { this.set(value) })
      .catch((error) => {
        // Keep the last status on screen but say it is stale.
        this.error = this.value === undefined ? error : Object.assign(new Error(error.message), { code: 'offline' })
        this.publish()
        this.schedule()
      })
      .finally(() => { this.inflight = undefined })
    return this.inflight
  },
  schedule() {
    clearTimeout(this.timer)
    if (this.listeners.size === 0) return
    const delay = this.value?.running && this.value.running !== 'preview' ? 1500 : 15_000
    this.timer = setTimeout(() => { void this.refresh() }, delay)
  },
  subscribe(listener) {
    statusStore.listeners.add(listener)
    if (statusStore.listeners.size === 1) void statusStore.refresh()
    return () => {
      statusStore.listeners.delete(listener)
      if (statusStore.listeners.size === 0) clearTimeout(statusStore.timer)
    }
  },
  getSnapshot() {
    return statusStore.snapshot
  },
  dispose() {
    clearTimeout(this.timer)
    this.listeners.clear()
  },
}

/** What each category holds on this computer; read when the page opens and after each operation. */
const inventoryStore = {
  snapshot: null,
  listeners: new Set(),
  inflight: undefined,
  retryTimer: undefined,
  retryDelay: 15_000,
  publish() {
    for (const fn of [...this.listeners]) fn()
  },
  refresh() {
    if (this.inflight !== undefined) return this.inflight
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.inflight = api('inventory')
      .then((value) => { this.snapshot = value; this.publish() })
      .catch((error) => {
        this.snapshot = { error }
        this.publish()
        // The page promises to retry shortly; keep that promise while it stays open.
        this.scheduleRetry()
      })
      .finally(() => { this.inflight = undefined })
    return this.inflight
  },
  scheduleRetry() {
    if (this.listeners.size === 0) return
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; void this.refresh() }, this.retryDelay)
  },
  subscribe(listener) {
    inventoryStore.listeners.add(listener)
    if (inventoryStore.listeners.size === 1) void inventoryStore.refresh()
    return () => {
      inventoryStore.listeners.delete(listener)
      if (inventoryStore.listeners.size === 0) {
        clearTimeout(inventoryStore.retryTimer)
        inventoryStore.retryTimer = undefined
      }
    }
  },
  getSnapshot() {
    return inventoryStore.snapshot
  },
  dispose() {
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.listeners.clear()
  },
}

/** Start an operation, mark it running locally at once, then follow the Host's status. */
async function startOperation(name, body) {
  await api(name, body)
  if (statusStore.value !== undefined) statusStore.set({ ...statusStore.value, running: name })
  await statusStore.refresh()
}

function flattenDict(dict, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(dict)) {
    if (value !== null && typeof value === 'object') flattenDict(value, `${prefix}${key}.`, out)
    else out[`${prefix}${key}`] = value
  }
  return out
}

/** The `count` lines of a translated list: dictionaries flatten arrays to key.0, key.1, … */
function tList(t, key, count) {
  return Array.from({ length: count }, (_, i) => t(`${key}.${i}`))
}

/** "刚刚", "5 分钟前", "3 小时前", or the date for anything older than a day. */
function relativeTime(t, iso) {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return ''
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return t('ago.now')
  if (minutes < 60) return t('ago.minutes', { n: minutes })
  if (minutes < 24 * 60) return t('ago.hours', { n: Math.round(minutes / 60) })
  return formatTime(iso)
}

/** "5 分钟后" for a future time, or "即将" when it is due. */
function untilTime(t, iso) {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return ''
  const minutes = Math.round((at - Date.now()) / 60_000)
  if (minutes < 1) return t('in.soon')
  if (minutes < 60) return t('in.minutes', { n: minutes })
  return t('in.hours', { n: Math.round(minutes / 60) })
}

/** A short list of names: the first few, then "等 N 项". */
function nameList(t, names, max = 4) {
  if (names.length <= max) return names.join(t('listSep'))
  return `${names.slice(0, max).join(t('listSep'))}${t('andMore', { n: names.length })}`
}

/** HH:MM today, else M/D HH:MM (with the year when it differs); `full` always shows the date. */
function formatTime(iso, full = false) {
  if (typeof iso !== 'string') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const pad = n => String(n).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (!full && date.toDateString() === now.toDateString()) return time
  const day = `${date.getMonth() + 1}/${date.getDate()}`
  return date.getFullYear() === now.getFullYear() && !full ? `${day} ${time}` : `${date.getFullYear()}/${day} ${time}`
}

/** Translated text for an error code; unknown codes show the Host's message. */
function errorText(t, error) {
  const code = error?.code ?? 'failed'
  const message = error?.message ?? String(error)
  const key = `error.${code}`
  const text = t(key, { message })
  return text === key ? message : text
}

function itemText(t, item) {
  const label = t(`kind.${item.kind}`, { name: item.name })
  return item.count > 1 ? `${label}${t('files', { n: item.count })}` : label
}

/** Same naming as describe() in host/items.js, for one repository key. */
function keyText(t, key) {
  if (typeof key !== 'string' || key === '') return ''
  let kind = 'file'
  let name = key
  let m
  if (key.startsWith('secret:credentials/')) { kind = 'api-key'; name = key.slice(19) }
  else if (key.startsWith('secret:env/')) { kind = 'env'; name = key.slice(11) }
  else if (key === 'profile/cordis.patch.yml') kind = 'profile-patch'
  else if (key === 'home/cordis.patch.yml') kind = 'home-patch'
  else if (key === 'profile/compatibility.json') kind = 'compatibility'
  else if (key === 'home/AGENTS.md') kind = 'agents'
  else if (key === 'plugins/plugins.json') kind = 'plugins'
  else if ((m = /^home\/skills\/([^/]+)\//u.exec(key)) !== null) { kind = 'skill'; name = m[1] }
  else if ((m = /^plugins\/local\/([^/]+)\/(.+)$/u.exec(key)) !== null) { kind = 'file'; name = `${m[1].replace('__', '/')}/${m[2]}` }
  return t(`kind.${kind}`, { name })
}

/** One structured warning from the Host as a translated line, with its detail for diagnosis. */
function warningText(t, warning) {
  if (typeof warning === 'string') return warning
  const key = `warning.${warning.code}`
  const text = t(key, { name: warning.name ?? '', item: keyText(t, warning.key) })
  const head = text === key ? String(warning.code) : text
  return warning.detail ? `${head}（${warning.detail}）` : head
}
