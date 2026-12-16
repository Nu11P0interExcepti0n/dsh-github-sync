/**
 * Secret items: the API keys in `.credentials.yaml` (`refs` only; sign-in records stay
 * on each machine) and the variables in `$DSH_HOME/.env`. Item ids are
 * `credentials/<NAME>` and `env/<NAME>`.
 */
import { join } from 'node:path'
import { readOptional, writeAtomic } from './paths.js'

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u

function unquote(raw) {
  const value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try { return JSON.parse(value) } catch { return value.slice(1, -1) }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).replace(/''/gu, "'")
  return value.replace(/\s+#.*$/u, '')
}

/** The `refs` mapping of a credentials document written by DSH. */
export function parseCredentialRefs(text) {
  const refs = new Map()
  let inRefs = false
  for (const line of text.split(/\r?\n/u)) {
    if (/^refs:\s*(#.*)?$/u.test(line)) { inRefs = true; continue }
    if (inRefs && /^\S/u.test(line)) inRefs = false
    if (!inRefs) continue
    const match = /^ {2}([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/u.exec(line)
    if (match !== null && match[2] !== '') refs.set(match[1], unquote(match[2]))
  }
  return refs
}

export function parseEnv(text) {
  const vars = new Map()
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/u.exec(line)
    if (match !== null) vars.set(match[1], unquote(match[2]))
  }
  return vars
}

function envLine(name, value) {
  return /^[A-Za-z0-9_./:@+,-]*$/u.test(value) ? `${name}=${value}` : `${name}=${JSON.stringify(value)}`
}

/** Every secret item on this machine, minus the excluded names. */
export async function readSecretItems(home, exclude) {
  const skip = new Set(exclude)
  const items = new Map()
  const credentials = await readOptional(join(home, '.credentials.yaml'))
  if (credentials !== undefined) {
    for (const [name, value] of parseCredentialRefs(credentials.toString('utf8'))) {
      if (!skip.has(name) && value !== '') items.set(`credentials/${name}`, value)
    }
  }
  const env = await readOptional(join(home, '.env'))
  if (env !== undefined) {
    for (const [name, value] of parseEnv(env.toString('utf8'))) {
      if (!skip.has(name)) items.set(`env/${name}`, value)
    }
  }
  return items
}

export function isSecretId(id) {
  const match = /^(credentials|env)\/(.+)$/u.exec(id)
  return match !== null && NAME.test(match[2])
}

/**
 * Variables that change how programs start or where they look for code. A backup file made by
 * someone else could use them to run code in every shell and plugin, so an import never writes them.
 */
const RISKY_ENV = /^(?:NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|PATH|DYLD_.*|LD_.*|BASH_ENV|ENV|ZDOTDIR|PROMPT_COMMAND|SHELL|HOME|TMPDIR|PYTHONPATH|PYTHONSTARTUP|PERL5OPT|PERL5LIB|RUBYOPT|RUBYLIB|GIT_.*|SSH_ASKPASS|SUDO_ASKPASS|NPM_CONFIG_.*|PNPM_.*|ELECTRON_RUN_AS_NODE)$/iu

export const isRiskyEnv = name => RISKY_ENV.test(name)

/** The `env/<NAME>` ids among `secrets` whose names are risky to import. */
export function riskyEnvIds(secrets) {
  return Object.keys(secrets ?? {}).filter(id => id.startsWith('env/') && isRiskyEnv(id.slice(4))).sort()
}

/**
 * Apply pulled secret items. `changes` maps ids to a value, or undefined to remove it.
 * API keys go through the credentials service, which owns the file's lock and format.
 */
export async function applySecretItems({ credentials, home, changes }) {
  const envChanges = new Map()
  for (const [id, value] of changes) {
    if (!isSecretId(id)) throw new Error(`invalid secret item: ${id}`)
    const [kind, name] = id.split('/')
    if (kind === 'env') { envChanges.set(name, value); continue }
    if (credentials === undefined) throw new Error('The credentials service is not available; API keys cannot be restored.')
    if (value === undefined) await credentials.unset(name)
    else await credentials.set(name, value)
  }
  if (envChanges.size === 0) return
  const path = join(home, '.env')
  const current = await readOptional(path)
  const lines = current === undefined ? [] : current.toString('utf8').split(/\r?\n/u)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const done = new Set()
  const out = []
  for (const line of lines) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/u.exec(line)
    if (match === null || !envChanges.has(match[1])) { out.push(line); continue }
    if (done.has(match[1])) continue
    done.add(match[1])
    const value = envChanges.get(match[1])
    if (value !== undefined) out.push(envLine(match[1], value))
  }
  for (const [name, value] of envChanges) if (!done.has(name) && value !== undefined) out.push(envLine(name, value))
  await writeAtomic(path, `${out.join('\n')}\n`, { mode: 0o600 })
}
