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
    this.value = value
    this.error = undefined
    this.publish()
    this.schedule()
  },
  refresh() {
    if (this.inflight !== undefined) return this.inflight
    this.inflight = api('status')
      .then((value) => { this.set(value) })
      .catch((error) => { this.error = error; this.publish(); this.schedule() })
      .finally(() => { this.inflight = undefined })
    return this.inflight
  },
  schedule() {
    clearTimeout(this.timer)
    if (this.listeners.size === 0) return
    const delay = this.value?.running ? 1500 : 15_000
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

function formatTime(iso) {
  if (typeof iso !== 'string') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === now.toDateString()) return time
  return `${date.toLocaleDateString([], { month: 'numeric', day: 'numeric' })} ${time}`
}

function errorText(t, error) {
  const code = error?.code ?? 'failed'
  const message = error?.message ?? String(error)
  const key = `error.${code}`
  const text = t(key, { message })
  return text === key ? t('error.failed', { message }) : text
}

function itemText(t, item) {
  const label = t(`kind.${item.kind}`, { name: item.name })
  return item.count > 1 ? `${label}${t('files', { n: item.count })}` : label
}
