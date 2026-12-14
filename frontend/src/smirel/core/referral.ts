/**
 * Affiliate (邀请返利) referral capture.
 *
 * Invite links look like `/register?aff=CODE`. The code is remembered for a
 * while so a visitor who lands on any page with `?aff=` and registers later
 * still binds to the inviter. The backend ignores the code when the affiliate
 * feature is off and never fails registration over a bad code.
 */
const STORAGE_KEY = 'smirel:aff_code'
const TTL_MS = 30 * 24 * 60 * 60 * 1000
const CODE_PATTERN = /^[A-Za-z0-9_-]{2,64}$/

type Stored = { code: string; at: number }

function normalize(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value
  const code = typeof raw === 'string' ? raw.trim() : ''
  return CODE_PATTERN.test(code) ? code.toUpperCase() : ''
}

/** Remember `aff` / `aff_code` from a route query, if present and well-formed. */
export function captureReferral(query: Record<string, unknown>): void {
  const code = normalize(query.aff ?? query.aff_code)
  if (!code) return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, at: Date.now() } satisfies Stored))
  } catch {
    // storage unavailable: the query parameter still works on the register page itself
  }
}

/** The remembered referral code, or '' when none / expired. */
export function storedReferral(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return ''
    const parsed = JSON.parse(raw) as Partial<Stored>
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > TTL_MS) {
      localStorage.removeItem(STORAGE_KEY)
      return ''
    }
    return normalize(parsed.code)
  } catch {
    return ''
  }
}

export function clearReferral(): void {
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
}

export function inviteLink(code: string, origin = window.location.origin): string {
  return `${origin}/register?aff=${encodeURIComponent(code)}`
}
