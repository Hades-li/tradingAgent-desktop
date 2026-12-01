/**
 * API keys, encrypted at rest in the app's own data directory without the OS
 * keychain, so storing or reading a key never raises a system prompt.
 *
 * Layout under `userData`:
 * - `vault.key`: a random 256-bit master key (mode 0600), created on first save.
 * - `keys.enc.json`: `{ v: 2, entries: { NAME: { iv, tag, ct } } }`, AES-256-GCM.
 *
 * Both files live side by side, so this protects against the vault being
 * copied, backed up or committed on its own, not against another program
 * running as the same user.
 *
 * Plaintext exists only in the main process and in the spawned Python process's
 * environment. The renderer can ask *whether* a key is set and can write a new
 * one, but can never read one back.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { parseDotEnv } from './dotenv'
import { mainT } from './i18n'
import { repoRoot } from './python-bridge'
import {
  MASTER_KEY_BYTES,
  type SealedEntry,
  generateMasterKey,
  isSealedEntry,
  open,
  seal
} from './vault-crypto'

const VAULT_VERSION = 2

type Entries = Record<string, SealedEntry>

function dataDir(): string {
  return app.getPath('userData')
}

function vaultPath(): string {
  return join(dataDir(), 'keys.enc.json')
}

function masterKeyPath(): string {
  return join(dataDir(), 'vault.key')
}

/** Write via a temp file + rename so a crash never leaves a half-written file. */
function writePrivate(file: string, contents: string, flag: 'w' | 'wx' = 'w'): void {
  mkdirSync(dataDir(), { recursive: true })
  if (flag === 'wx') {
    writeFileSync(file, contents, { encoding: 'utf-8', mode: 0o600, flag })
    return
  }
  const temporary = `${file}.tmp`
  writeFileSync(temporary, contents, { encoding: 'utf-8', mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, file)
}

/**
 * The master key, or null when none exists yet. A present but malformed key
 * file is an error: regenerating it would silently orphan every stored key.
 */
function readMasterKey(): Buffer | null {
  const file = masterKeyPath()
  if (!existsSync(file)) return null
  const key = Buffer.from(readFileSync(file, 'utf-8').trim(), 'base64')
  if (key.length !== MASTER_KEY_BYTES) throw new Error(mainT()('vaultKeyInvalid', { file }))
  return key
}

function ensureMasterKey(): Buffer {
  const existing = readMasterKey()
  if (existing) return existing
  try {
    writePrivate(masterKeyPath(), generateMasterKey().toString('base64'), 'wx')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return readMasterKey() as Buffer
}

/**
 * Sealed entries only. Entries from the older keychain-backed format cannot be
 * opened without the keychain, so they are dropped and must be re-entered.
 */
function readVault(): Entries {
  const file = vaultPath()
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as { v?: unknown; entries?: unknown }
    if (parsed.v !== VAULT_VERSION || typeof parsed.entries !== 'object' || !parsed.entries) {
      return {}
    }
    return Object.fromEntries(
      Object.entries(parsed.entries).filter(([, entry]) => isSealedEntry(entry))
    ) as Entries
  } catch (error) {
    console.error('key vault is unreadable:', error)
    return {}
  }
}

function writeVault(entries: Entries): void {
  writePrivate(vaultPath(), JSON.stringify({ v: VAULT_VERSION, entries }, null, 2))
}

export function setKey(envName: string, value: string): void {
  const entries = readVault()
  if (!value) delete entries[envName]
  else entries[envName] = seal(ensureMasterKey(), envName, value)
  writeVault(entries)
}

export function clearKey(envName: string): void {
  const entries = readVault()
  delete entries[envName]
  writeVault(entries)
}

/**
 * Entries in the project's `.env`.
 *
 * `tradingagents/__init__.py` loads that file with `override=False`, so those
 * values still apply as a fallback in development. Reporting them keeps the
 * settings screen honest instead of showing "未配置" for a key that works, and
 * main-side requests (endpoint model listing) use them the same way Python does.
 * Values never leave the main process.
 */
function dotEnvEntries(): Map<string, string> {
  if (app.isPackaged) return new Map()
  const file = join(repoRoot(), '.env')
  if (!existsSync(file)) return new Map()
  try {
    return parseDotEnv(readFileSync(file, 'utf-8'))
  } catch {
    return new Map()
  }
}

/** Which key names are stored here, and which are merely inherited elsewhere. */
export function keyStatus(names: string[]): Record<string, 'stored' | 'env' | 'missing'> {
  const stored = decryptAll()
  const inherited = dotEnvEntries()
  const status: Record<string, 'stored' | 'env' | 'missing'> = {}
  for (const name of names) {
    if (stored[name]) status[name] = 'stored'
    else if (process.env[name] || inherited.has(name)) status[name] = 'env'
    else status[name] = 'missing'
  }
  return status
}

/**
 * Decrypt every stored key for injection into a child process. Main only.
 * An entry that fails to open (lost master key, tampering) is skipped, so it
 * shows up as missing rather than as a key that silently does not work.
 */
export function decryptAll(): Record<string, string> {
  const entries = readVault()
  if (Object.keys(entries).length === 0) return {}
  let key: Buffer | null
  try {
    key = readMasterKey()
  } catch (error) {
    console.error(error)
    return {}
  }
  if (!key) return {}
  const secrets: Record<string, string> = {}
  for (const [name, entry] of Object.entries(entries)) {
    try {
      secrets[name] = open(key, name, entry)
    } catch (error) {
      console.error(`could not decrypt ${name}:`, error)
    }
  }
  return secrets
}

/**
 * The key a child process would see for `name`: stored key first, then the
 * inherited environment, then the development `.env`. Main only.
 */
export function resolveKey(name: string): string | undefined {
  return decryptAll()[name] || process.env[name] || dotEnvEntries().get(name) || undefined
}
