import { reactive } from 'vue'
import { api } from './api'

/**
 * Public feature switches from GET /settings/public that decide whether a
 * sidebar entry is shown. Loaded once per page load; until then flagged
 * entries stay hidden so a disabled feature never flashes into the menu.
 */
export const publicFlags = reactive({ loaded: false, affiliate_enabled: false, channel_monitor_enabled: false })

let pending: Promise<void> | null = null

export function loadPublicFlags(): Promise<void> {
  if (!pending) {
    pending = api.get<Partial<typeof publicFlags>>('/settings/public')
      .then(({ data }) => {
        publicFlags.affiliate_enabled = Boolean(data?.affiliate_enabled)
        publicFlags.channel_monitor_enabled = Boolean(data?.channel_monitor_enabled)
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
}

export function featureVisible(feature: string): boolean {
  const flag = flagByFeature[feature]
  return !flag || Boolean(publicFlags[flag])
}
