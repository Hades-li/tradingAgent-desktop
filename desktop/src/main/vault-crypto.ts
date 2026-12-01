/**
 * AES-256-GCM sealing for the key vault. Pure (no Electron) so it can be unit
 * tested. Each entry gets its own random IV and is bound to its env name as
 * AAD, so a tampered entry, or one moved under another name, fails to open.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const MASTER_KEY_BYTES = 32

export interface SealedEntry {
  iv: string
  tag: string
  ct: string
}

export function generateMasterKey(): Buffer {
  return randomBytes(MASTER_KEY_BYTES)
}

export function seal(key: Buffer, name: string, plaintext: string): SealedEntry {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(name, 'utf-8'))
  const ct = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()])
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64')
  }
}

/** Throws when the key is wrong or the entry was tampered with. */
export function open(key: Buffer, name: string, entry: SealedEntry): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'))
  decipher.setAAD(Buffer.from(name, 'utf-8'))
  decipher.setAuthTag(Buffer.from(entry.tag, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(entry.ct, 'base64')),
    decipher.final()
  ]).toString('utf-8')
}

export function isSealedEntry(value: unknown): value is SealedEntry {
  if (typeof value !== 'object' || value === null) return false
  const { iv, tag, ct } = value as Record<string, unknown>
  return typeof iv === 'string' && typeof tag === 'string' && typeof ct === 'string'
}
