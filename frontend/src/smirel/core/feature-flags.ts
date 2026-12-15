import { reactive } from 'vue'
import { api } from './api'

/**
 * Public feature switches from GET /settings/public that decide whether a
 * sidebar entry is shown. Loaded once per page load; until then flagged
 * entries stay hidden so a disabled feature never flashes into the menu.
 */
export const publicFlags = reactive({ loaded: false, affiliate_enabled: false, channel_monitor_enabled: false, model_plaza_enabled: false, passkey_enabled: false, api_base_url: '' })

let pending: Promise<void> | null = null

export function loadPublicFlags(): Promise<void> {
  if (!pending) {
    pending = api.get<Partial<typeof publicFlags>>('/settings/public')
      .then(({ data }) => {
        publicFlags.affiliate_enabled = Boolean(data?.affiliate_enabled)
        publicFlags.channel_monitor_enabled = Boolean(data?.channel_monitor_enabled)
        publicFlags.model_plaza_enabled = Boolean(data?.model_plaza_enabled)
        publicFlags.passkey_enabled = Boolean(data?.passkey_enabled)
        publicFlags.api_base_url = typeof data?.api_base_url === 'string' ? data.api_base_url : ''
      })
      .catch(() => { /* keep flagged entries hidden */ })
      .finally(() => { publicFlags.loaded = true })
  }
  return pending
}

/** Sidebar features that only appear when their public switch is on. */
const flagByFeature: Record<string, keyof typeof publicFlags> = {
  affiliate: 'affiliate_enabled',
  monitor: 'channel_monitor_enabled',
  'model-catalog': 'model_plaza_enabled',
}

export function featureVisible(feature: string): boolean {
  const flag = flagByFeature[feature]
  return !flag || Boolean(publicFlags[flag])
}

/**
 * Origin API clients should call: the configured public API URL without any
 * /api/v1 suffix, falling back to the site the user is on.
 */
export function gatewayOrigin(): string {
  const configured = publicFlags.api_base_url.trim().replace(/\/+$/, '').replace(/\/api\/v1$/, '')
  return configured || window.location.origin
}
