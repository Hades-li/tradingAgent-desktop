import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionsPayload } from '@shared/protocol'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useSettingsStore } from './settingsStore'

const KEY = 'OPENAI_COMPATIBLE_API_KEY'

function stubDesktop(overrides: { setKey?: (name: string, value: string) => Promise<unknown> } = {}) {
  const desktop = {
    settings: { save: vi.fn(async (settings: unknown) => settings) },
    keys: {
      set: vi.fn(overrides.setKey ?? (async (name: string) => ({ [name]: 'stored' }))),
      clear: vi.fn(async (name: string) => ({ [name]: 'missing' }))
    },
    models: { list: vi.fn(async () => ['model-a', 'model-b']) }
  }
  vi.stubGlobal('window', { desktop })
  return desktop
}

describe('settingsStore keys', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, llmProvider: 'openai_compatible', backendUrl: 'http://x/v1' },
      options: { providers: [{ id: 'openai_compatible', apiKeyEnv: KEY }] } as unknown as OptionsPayload,
      keyStatus: { [KEY]: 'missing' },
      keyDrafts: {},
      keyErrors: {},
      endpointModels: null,
      endpointModelsError: 'HTTP 401'
    })
  })

  it('commits a typed key when the page-level save runs', async () => {
    const desktop = stubDesktop()
    useSettingsStore.getState().setKeyDraft(KEY, ' sk-test ')
    expect(await useSettingsStore.getState().save()).toBe(true)
    expect(desktop.keys.set).toHaveBeenCalledWith(KEY, 'sk-test')
    expect(useSettingsStore.getState().keyStatus[KEY]).toBe('stored')
    expect(useSettingsStore.getState().keyDrafts).toEqual({})
  })

  it('refetches the endpoint models with the new key', async () => {
    const desktop = stubDesktop()
    await useSettingsStore.getState().setKey(KEY, 'sk-test')
    await vi.waitFor(() =>
      expect(useSettingsStore.getState().endpointModels?.models).toEqual(['model-a', 'model-b'])
    )
    expect(desktop.models.list).toHaveBeenCalledWith('openai_compatible', 'http://x/v1')
    expect(useSettingsStore.getState().endpointModelsError).toBeNull()
  })

  it('keeps the draft and reports why a key failed to save', async () => {
    const desktop = stubDesktop({
      setKey: async () => {
        throw new Error("Error invoking remote method 'keys:set': Error: keychain unavailable")
      }
    })
    useSettingsStore.getState().setKeyDraft(KEY, 'sk-test')
    expect(await useSettingsStore.getState().save()).toBe(false)
    expect(useSettingsStore.getState().keyErrors[KEY]).toBe('keychain unavailable')
    expect(useSettingsStore.getState().keyDrafts[KEY]).toBe('sk-test')
    expect(desktop.models.list).not.toHaveBeenCalled()
  })
})
