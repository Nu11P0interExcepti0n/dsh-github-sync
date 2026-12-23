// Local backup file names must stay unique inside one second, readable and correctly ordered.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { LocalBackups, openArchive, readHeader, reasonOf } = await import('../host/archive.js')

const T = await mkdtemp(join(tmpdir(), 'dgs-archive-'))
const RealDate = globalThis.Date
const fixed = new RealDate('2026-12-23T10:11:12.345Z').getTime()
class FixedDate extends RealDate {
  constructor(...args) { super(...(args.length === 0 ? [fixed] : args)) }
  static now() { return fixed }
}
const body = text => ({
  categories: ['settings'],
  files: { 'home/AGENTS.md': { data: Buffer.from(text, 'utf8').toString('base64'), mode: '100644' } },
  plugins: null,
  secrets: {},
})
const textOf = async (backups, name) => {
  const opened = await openArchive(readHeader(await backups.read(name)))
  return Buffer.from(opened.files['home/AGENTS.md'].data, 'base64').toString('utf8')
}
try {
  const backups = new LocalBackups(join(T, 'backups'))
  globalThis.Date = FixedDate
  const first = await backups.create(body('first\n'), '', 'manual', 10)
  const second = await backups.create(body('second\n'), '', 'manual', 10)
  globalThis.Date = RealDate
  assert.notEqual(first, second, 'same-second backups get distinct names')
  assert.equal(reasonOf(first), 'manual')
  assert.equal(reasonOf(second), 'manual')
  let list = await backups.list()
  assert.equal(list.length, 2, 'both same-second backups are kept')
  assert.deepEqual(list.map(entry => entry.name), [second, first], 'newest backup comes first')
  assert.equal(await textOf(backups, first), 'first\n')
  assert.equal(await textOf(backups, second), 'second\n')

  // An interrupted write must not leave a damaged .dshbackup behind, and the temporary file
  // must not be counted as a version.
  const interrupted = new LocalBackups(join(T, 'interrupted'))
  const realWriteFile = fs.promises.writeFile
  fs.promises.writeFile = async (path, bytes, options) => {
    if (String(path).endsWith('.dshbackup') || String(path).endsWith('.tmp')) {
      const partial = Buffer.isBuffer(bytes) ? bytes.subarray(0, 8) : bytes
      await realWriteFile(path, partial, options)
      throw new Error('simulated write interruption')
    }
    return realWriteFile(path, bytes, options)
  }
  syncBuiltinESMExports()
  try {
    await assert.rejects(interrupted.create(body('partial\n'), '', 'manual', 10), /simulated write interruption/u)
  } finally {
    fs.promises.writeFile = realWriteFile
    syncBuiltinESMExports()
  }
  assert.deepEqual(await readdir(join(T, 'interrupted')), [], 'the failed write leaves neither a final nor a temporary file')
  assert.deepEqual(await interrupted.list(), [], 'the failed write is not listed as a backup')

  // Retention keeps the newest two and still removes the oldest.
  globalThis.Date = FixedDate
  const third = await backups.create(body('third\n'), '', 'manual', 2)
  globalThis.Date = RealDate
  list = await backups.list()
  assert.deepEqual(list.map(entry => entry.name), [third, second], 'pruning follows filename time order')
  assert.equal(await textOf(backups, third), 'third\n')
  assert.equal(await textOf(backups, second), 'second\n')

  // Names written by older versions have no milliseconds and keep their reason.
  const old = 'dsh-backup-20000101-000000-auto.dshbackup'
  await writeFile(join(T, 'backups', old), 'old')
  assert.equal(reasonOf(old), 'auto')
  assert.equal((await backups.list()).at(-1).name, old, 'old names sort by their second-resolution timestamp')
  console.log('ARCHIVE OK')
} finally {
  globalThis.Date = RealDate
  await rm(T, { recursive: true, force: true })
}
