/**
 * Settings + provider catalog. The catalog comes from Python (`command:
 * "options"`) so the model list cannot drift from the CLI's.
 */

import { create } from 'zustand'
import type { OptionsPayload } from '@shared/protocol'
import { CUSTOM_ENDPOINT_PROVIDERS, DEFAULT_SETTINGS, type Settings } from '@shared/settings'

interface SettingsState {
  settings: Settings
  options: OptionsPayload | null
  keyStatus: Record<string, 'stored' | 'env' | 'missing'>
  /** Typed but not yet saved keys, by env name; the page-level save commits them too. */
  keyDrafts: Record<string, string>
  /** Why the last key save/clear failed, by env name. */
  keyErrors: Record<string, string>
  loaded: boolean
  optionsError: string | null
  /** Models listed by a custom endpoint, tagged with the provider/URL they came from. */
  endpointModels: { source: string; models: string[] } | null
  endpointModelsLoading: boolean
  endpointModelsError: string | null
  load: () => Promise<void>
  update: (patch: Partial<Settings>) => void
  /** Saves settings and any pending key drafts; resolves false if a key failed to save. */
  save: () => Promise<boolean>
  setKeyDraft: (name: string, value: string) => void
  /** Resolves false (with `keyErrors[name]` set) instead of throwing. */
  setKey: (name: string, value: string) => Promise<boolean>
  clearKey: (name: string) => Promise<boolean>
  fetchEndpointModels: () => Promise<void>
}

/** Identifies which endpoint a fetched model list belongs to. */
export function endpointSource(settings: Pick<Settings, 'llmProvider' | 'backendUrl'>): string {
  return `${settings.llmProvider}|${settings.backendUrl ?? ''}`
}

/** ipcRenderer.invoke prefixes the main-process message; keep only the message. */
function ipcMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function without(record: Record<string, string>, name: string): Record<string, string> {
  const { [name]: _removed, ...rest } = record
  return rest
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  options: null,
  keyStatus: {},
  keyDrafts: {},
  keyErrors: {},
  loaded: false,
  optionsError: null,
  endpointModels: null,
  endpointModelsLoading: false,
  endpointModelsError: null,

  load: async () => {
    const settings = await window.desktop.settings.get()
    set({ settings, loaded: true })
    try {
      const options = await window.desktop.settings.options()
      const names = options.providers
        .map((provider) => provider.apiKeyEnv)
        .filter((name): name is string => Boolean(name))
      const keyStatus = await window.desktop.keys.status(names)
      set({ options, keyStatus, optionsError: null })
    } catch (error) {
      // The app still works with saved settings; only the catalog is missing.
      set({ optionsError: error instanceof Error ? error.message : String(error) })
    }
  },

  update: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),

  save: async () => {
    const saved = await window.desktop.settings.save(get().settings)
    set({ settings: saved })
    const pending = Object.entries(get().keyDrafts).filter(([, value]) => value.trim())
    const results = await Promise.all(pending.map(([name, value]) => get().setKey(name, value)))
    return results.every(Boolean)
  },

  setKeyDraft: (name, value) =>
    set((state) => ({
      keyDrafts: { ...state.keyDrafts, [name]: value },
      keyErrors: without(state.keyErrors, name)
    })),

  setKey: async (name, value) => {
    try {
      const status = await window.desktop.keys.set(name, value.trim())
      set((state) => ({
        keyStatus: { ...state.keyStatus, ...status },
        keyDrafts: without(state.keyDrafts, name),
        keyErrors: without(state.keyErrors, name)
      }))
    } catch (error) {
      set((state) => ({ keyErrors: { ...state.keyErrors, [name]: ipcMessage(error) } }))
      return false
    }
    refreshModelsUsingKey(name)
    return true
  },

  clearKey: async (name) => {
    try {
      const status = await window.desktop.keys.clear(name)
      set((state) => ({
        keyStatus: { ...state.keyStatus, ...status },
        keyErrors: without(state.keyErrors, name)
      }))
    } catch (error) {
      set((state) => ({ keyErrors: { ...state.keyErrors, [name]: ipcMessage(error) } }))
      return false
    }
    refreshModelsUsingKey(name)
    return true
  },

  fetchEndpointModels: async () => {
    const { llmProvider, backendUrl } = get().settings
    const source = endpointSource({ llmProvider, backendUrl })
    set({ endpointModelsLoading: true, endpointModelsError: null })
    try {
      const models = await window.desktop.models.list(llmProvider, backendUrl)
      if (endpointSource(get().settings) !== source) return
      set({ endpointModels: { source, models } })
    } catch (error) {
      if (endpointSource(get().settings) !== source) return
      set({ endpointModels: null, endpointModelsError: ipcMessage(error) })
    } finally {
      set({ endpointModelsLoading: false })
    }
  }
}))

/**
 * A model list fetched before the key changed was fetched with the wrong key
 * (typically a 401), so ask the endpoint again with the new one.
 */
function refreshModelsUsingKey(name: string): void {
  const { settings, options, fetchEndpointModels } = useSettingsStore.getState()
  if (!CUSTOM_ENDPOINT_PROVIDERS.includes(settings.llmProvider)) return
  const provider = options?.providers.find((item) => item.id === settings.llmProvider)
  if (provider?.apiKeyEnv !== name) return
  void fetchEndpointModels()
}
