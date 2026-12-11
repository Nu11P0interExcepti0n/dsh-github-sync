/**
 * Passphrase encryption for secrets stored in the backup repository.
 * scrypt derives 64 bytes from the passphrase and a per-repository salt: the first
 * half encrypts (AES-256-GCM), the second half keys the HMACs that let two machines
 * compare secret values without decrypting them.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCallback } from 'node:crypto'

export const KDF = { alg: 'scrypt', N: 32768, r: 8, p: 1 }
const CHECK_LABEL = 'dsh-github-sync/check/v1'

function scrypt(password, salt, length, options) {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, length, options, (error, key) => { if (error) reject(error); else resolve(key) })
  })
}

/** A fresh random salt, base64. */
export function newSalt() {
  return randomBytes(16).toString('base64')
}

/** Derive the encryption and MAC keys for one passphrase and salt. */
export async function deriveKeys(passphrase, salt, kdf = KDF) {
  if (kdf.alg !== undefined && kdf.alg !== 'scrypt') throw new Error(`unsupported key derivation: ${kdf.alg}`)
  const out = await scrypt(String(passphrase).normalize('NFC'), Buffer.from(salt, 'base64'), 64, {
    N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r,
  })
  return { salt, kdf: { alg: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p }, enc: out.subarray(0, 32), mac: out.subarray(32) }
}

export function hmacHex(keys, text) {
  return createHmac('sha256', keys.mac).update(text, 'utf8').digest('hex')
}

/** The value stored in the manifest that proves a passphrase matches the repository's. */
export function checkValue(keys) {
  return hmacHex(keys, CHECK_LABEL)
}

/** Hash of one secret item: equal on two machines exactly when path and plaintext are equal. */
export function secretHash(keys, path, plaintext) {
  return hmacHex(keys, `${path}\0${plaintext}`)
}

export function encrypt(keys, plaintext) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keys.enc, iv)
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.from(`${JSON.stringify({
    v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'),
  })}\n`, 'utf8')
}

export function decrypt(keys, bytes) {
  const box = JSON.parse(Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes))
  if (box?.v !== 1 || box.alg !== 'aes-256-gcm') throw new Error('unsupported encrypted file')
  const decipher = createDecipheriv('aes-256-gcm', keys.enc, Buffer.from(box.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8')
}

/** Git's blob id for these bytes, so local files compare directly with the remote tree. */
export function gitBlobSha(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), 'utf8')
  return createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex')
}
