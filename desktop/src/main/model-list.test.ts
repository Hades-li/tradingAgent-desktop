import { describe, expect, it, vi } from 'vitest'
import {
  ModelListError,
  isLocalNetworkDenial,
  isLocalNetworkHost,
  listEndpointModels,
  modelsUrl,
  parseModelIds,
  resolveEndpoint
} from './model-list'

describe('resolveEndpoint', () => {
  it('uses the configured URL for a custom endpoint', () => {
    expect(resolveEndpoint('openai_compatible', ' http://x/v1 ', {})).toBe('http://x/v1')
  })

  it('falls back to the Ollama default', () => {
    expect(resolveEndpoint('ollama', null, {})).toBe('http://localhost:11434/v1')
    expect(resolveEndpoint('ollama', '', { OLLAMA_BASE_URL: 'http://o/v1' })).toBe('http://o/v1')
  })

  it('rejects hosted providers and a missing endpoint', () => {
    expect(() => resolveEndpoint('openai', null, {})).toThrow(ModelListError)
    expect(() => resolveEndpoint('openai_compatible', null, {})).toThrow('noEndpoint')
  })
})

describe('parseModelIds', () => {
  it('reads OpenAI and Ollama shapes, deduplicated and sorted', () => {
    expect(parseModelIds({ data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b'])
    expect(parseModelIds({ models: [{ name: 'qwen3:latest' }] })).toEqual(['qwen3:latest'])
  })

  it('rejects anything else', () => {
    expect(() => parseModelIds({ error: 'nope' })).toThrow('badResponse')
  })
})

describe('listEndpointModels', () => {
  it('sends the key as a bearer token', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ data: [{ id: 'gpt-5.6' }] }))
    await expect(listEndpointModels('http://x/v1/', 'sk-1', fetchImpl)).resolves.toEqual(['gpt-5.6'])
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(modelsUrl('http://x/v1'))
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-1')
  })

  it('surfaces the HTTP status', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 401 }))
    await expect(listEndpointModels('http://x/v1', undefined, fetchImpl)).rejects.toMatchObject({
      reason: 'http',
      status: 401
    })
  })
})

describe('local network denial', () => {
  const unreachable = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('connect EHOSTUNREACH'), { code: 'EHOSTUNREACH' })
  })

  it('recognizes LAN hosts', () => {
    for (const host of ['192.168.254.172', '10.0.0.2', '172.20.1.1', '169.254.1.1', 'nas.local', '[fd00::1]']) {
      expect(isLocalNetworkHost(host)).toBe(true)
    }
    for (const host of ['172.32.0.1', '8.8.8.8', 'localhost', '127.0.0.1', 'api.openai.com']) {
      expect(isLocalNetworkHost(host)).toBe(false)
    }
  })

  it('flags EHOSTUNREACH to a LAN host on macOS only', () => {
    const url = 'http://192.168.254.172:8317/v1/models'
    expect(isLocalNetworkDenial(unreachable, url, 'darwin')).toBe(true)
    expect(isLocalNetworkDenial(unreachable, url, 'win32')).toBe(false)
    expect(isLocalNetworkDenial(unreachable, 'https://api.example.com/v1/models', 'darwin')).toBe(false)
  })

  it('maps the denial to a localNetwork error and names other causes', async () => {
    const failing = vi.fn().mockRejectedValue(unreachable)
    await expect(listEndpointModels('http://192.168.254.172:8317/v1', 'k', failing, 'darwin')).rejects.toThrow(
      'localNetwork'
    )
    await expect(listEndpointModels('http://192.168.254.172:8317/v1', 'k', failing, 'linux')).rejects.toThrow(
      'fetch failed (EHOSTUNREACH)'
    )
  })
})
