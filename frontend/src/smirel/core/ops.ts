// Shared bits for the operations detail pages.
export type Paged<T> = { items: T[]; total: number; page: number; page_size: number; pages: number }

export const OPS_RANGES = ['1h', '6h', '24h', '7d'] as const
export type OpsRange = typeof OPS_RANGES[number]

export function formatOpsTime(value: string | null | undefined, locale: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale, { hour12: false })
}

export function formatNumber(value: unknown, digits = 0): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return number.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 })
}

/** Objects keyed by id from the realtime endpoints, as a sorted list. */
export function valuesOf<T>(record: Record<string, T> | null | undefined): T[] {
  return record && typeof record === 'object' ? Object.values(record) : []
}
