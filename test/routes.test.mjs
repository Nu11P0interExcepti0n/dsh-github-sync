// The page and the Host agree on each route's HTTP method: a mismatch is refused by the Host,
// and the page then shows nothing (as the "what to sync" chips once did).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const index = await readFile(new URL('../index.js', import.meta.url), 'utf8')
const host = new Map([...index.matchAll(/\['([a-z-]+)', '(GET|POST)'/gu)].map(m => [m[1], m[2]]))
assert.ok(host.size > 10, 'route table found')
const api = await readFile(new URL('../client/api.js', import.meta.url), 'utf8')
const get = new Set(JSON.parse(/GET_ROUTES = new Set\((\[[^\]]*\])\)/u.exec(api)[1].replace(/'/gu, '"')))
const client = (await Promise.all(['api', 'controls', 'diffview', 'dialogs', 'rows', 'section'].map(f => readFile(new URL(`../client/${f}.js`, import.meta.url), 'utf8')))).join('\n')
const called = new Set([...client.matchAll(/\bapi\('([a-z-]+)'/gu)].map(m => m[1]))
for (const name of called) {
  assert.ok(host.has(name), `the page calls ${name}, which the Host does not register`)
  assert.equal(get.has(name) ? 'GET' : 'POST', host.get(name), `method of ${name}`)
}
const harness = await readFile(new URL('./shots/harness.html', import.meta.url), 'utf8')
const shots = JSON.parse(/HOST_METHODS = (\{[^}]*\})/u.exec(harness)[1].replace(/(\w+):/gu, '"$1":').replace(/'/gu, '"'))
for (const [name, method] of host) if (method === 'GET') assert.equal(shots[name], 'GET', `harness method of ${name}`)
console.log('ROUTES OK', called.size, 'routes')
