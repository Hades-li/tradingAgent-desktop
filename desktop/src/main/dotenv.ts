/**
 * Minimal `.env` reader matching how `tradingagents/__init__.py` sees the file
 * through python-dotenv: `NAME=value`, optional `export`, optional quotes.
 */

export function parseDotEnv(text: string): Map<string, string> {
  const entries = new Map<string, string>()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || !line.includes('=')) continue
    const separator = line.indexOf('=')
    const name = line.slice(0, separator).replace(/^export\s+/, '').trim()
    const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '')
    // A declared-but-empty key (`OPENAI_API_KEY=`) is not configured;
    // .env templates ship full of them.
    if (name && value) entries.set(name, value)
  }
  return entries
}
