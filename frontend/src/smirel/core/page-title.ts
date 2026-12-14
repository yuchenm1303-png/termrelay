import type { RouteLocationNormalizedLoaded } from 'vue-router'
import i18n from './i18n'
import { navLabelKey } from './navigation'

// Localized title for a route: an explicit meta.titleKey, else the
// navigation label of the route's feature, else the static meta.title.
export function pageTitle(route: Pick<RouteLocationNormalizedLoaded, 'meta'>, fallback = 'Muxway'): string {
  const { t, te } = i18n.global
  const explicit = route.meta.titleKey
  if (typeof explicit === 'string' && te(explicit)) return t(explicit)
  const featureKey = typeof route.meta.feature === 'string' ? navLabelKey(route.meta.feature) : undefined
  if (featureKey && te(featureKey)) return t(featureKey)
  return String(route.meta.title || fallback)
}

export function documentTitle(route: Pick<RouteLocationNormalizedLoaded, 'meta'>): string {
  return `${pageTitle(route)} · Muxway 模枢`
}
