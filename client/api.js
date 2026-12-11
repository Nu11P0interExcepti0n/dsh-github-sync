// Fragment of client.js: Host requests and a shared, polled status store.
const ROUTE = 'api/github-sync'

async function api(name, body) {
  let response
  try {
    response = await fetch(`${ROUTE}/${name}`, {
      method: name === 'status' ? 'GET' : 'POST',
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
