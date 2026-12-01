import { describe, expect, it } from 'vitest'
import { parseDotEnv } from './dotenv'

describe('parseDotEnv', () => {
  it('reads names and values, skipping comments and empty values', () => {
    const entries = parseDotEnv(
      ['# comment', 'OPENAI_API_KEY=', 'export A_KEY="quoted"', 'B_KEY = plain ', 'noise'].join('\n')
    )
    expect([...entries]).toEqual([
      ['A_KEY', 'quoted'],
      ['B_KEY', 'plain']
    ])
  })
})
