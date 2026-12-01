import { describe, expect, it } from 'vitest'
import { generateMasterKey, isSealedEntry, open, seal } from './vault-crypto'

describe('vault-crypto', () => {
  const key = generateMasterKey()

  it('round-trips a value with a fresh IV each time', () => {
    const first = seal(key, 'A_KEY', 'sk-secret')
    const second = seal(key, 'A_KEY', 'sk-secret')
    expect(first.iv).not.toBe(second.iv)
    expect(first.ct).not.toContain('sk-secret')
    expect(open(key, 'A_KEY', first)).toBe('sk-secret')
  })

  it('rejects a wrong key, a moved entry and a tampered ciphertext', () => {
    const entry = seal(key, 'A_KEY', 'sk-secret')
    expect(() => open(generateMasterKey(), 'A_KEY', entry)).toThrow()
    expect(() => open(key, 'B_KEY', entry)).toThrow()
    const ct = Buffer.from(entry.ct, 'base64')
    ct[0] ^= 1
    expect(() => open(key, 'A_KEY', { ...entry, ct: ct.toString('base64') })).toThrow()
  })

  it('recognises only sealed entries, not legacy safeStorage strings', () => {
    expect(isSealedEntry(seal(key, 'A_KEY', 'x'))).toBe(true)
    expect(isSealedEntry('djEwAAAA')).toBe(false)
  })
})
