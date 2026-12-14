import { api } from './api'
import i18n from './i18n'

export type UserMatch = { id: number; email: string }

export type ResolvedUser =
  | { ok: true; id: number | null; email?: string }
  | { ok: false; message: string }

/**
 * Resolve an admin's "email or user ID" input to a user id via
 * GET /admin/usage/search-users. Empty input resolves to `id: null` (no filter).
 * A numeric input is taken as the id. Otherwise an exact email match wins, a
 * single partial match is accepted, and anything else is reported back.
 */
export async function resolveUserInput(raw: string): Promise<ResolvedUser> {
  const value = raw.trim()
  if (!value) return { ok: true, id: null }
  if (/^\d+$/.test(value)) return { ok: true, id: Number(value) }
  const { data } = await api.get<UserMatch[]>('/admin/usage/search-users', { params: { q: value } })
  const matches = Array.isArray(data) ? data : []
  const exact = matches.find((user) => user.email.toLowerCase() === value.toLowerCase())
  const pick = exact || (matches.length === 1 ? matches[0] : null)
  if (pick) return { ok: true, id: pick.id, email: pick.email }
  return {
    ok: false,
    message: matches.length
      ? i18n.global.t('errors.userLookupMultiple', { count: matches.length })
      : i18n.global.t('errors.userLookupNone'),
  }
}

export function newIdempotencyKey(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
  return `${prefix}-${random}`
}
