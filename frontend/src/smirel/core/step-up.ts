import { reactive } from 'vue'
import i18n from './i18n'

/**
 * Step-up 2FA coordination between the API client and the global dialog.
 *
 * The backend answers sensitive admin requests with STEP_UP_REQUIRED when the
 * current session has no recent TOTP verification (see
 * backend/internal/server/middleware/step_up.go). The API client asks this
 * module to open the dialog, waits for the outcome, and retries the original
 * request once. Concurrent requests share a single prompt.
 *
 * This module must not import core/api.ts: api.ts imports it.
 */

export const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED'
export const STEP_UP_TOTP_NOT_ENABLED = 'STEP_UP_TOTP_NOT_ENABLED'
export const STEP_UP_ADMIN_API_KEY_FORBIDDEN = 'STEP_UP_ADMIN_API_KEY_FORBIDDEN'
export const STEP_UP_UNAVAILABLE = 'STEP_UP_UNAVAILABLE'

/** Endpoint that grants a step-up window. It is never gated itself. */
export const STEP_UP_VERIFY_PATH = '/user/totp/step-up'

export type StepUpMode = 'verify' | 'enroll'

export const stepUpState = reactive({
  open: false,
  mode: 'verify' as StepUpMode,
})

let pending: { promise: Promise<boolean>; resolve: (verified: boolean) => void } | null = null

/**
 * Opens the step-up dialog and resolves true once the user has verified a
 * TOTP code, false when they cancel (or, in enroll mode, leave to set up 2FA).
 */
export function requestStepUp(mode: StepUpMode): Promise<boolean> {
  if (pending) {
    // An enroll prompt outranks a verify prompt already on screen.
    if (mode === 'enroll') stepUpState.mode = 'enroll'
    return pending.promise
  }
  let resolve!: (verified: boolean) => void
  const promise = new Promise<boolean>((done) => { resolve = done })
  pending = { promise, resolve }
  stepUpState.mode = mode
  stepUpState.open = true
  return promise
}

export function settleStepUp(verified: boolean): void {
  stepUpState.open = false
  const current = pending
  pending = null
  current?.resolve(verified)
}

/**
 * Middleware errors carry the code in `code` (string); handler errors built
 * with response.ErrorWithDetails carry a numeric `code` and the string in
 * `reason`. Accept both.
 */
export function readErrorCode(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as Record<string, unknown>
  if (typeof record.code === 'string') return record.code
  if (typeof record.reason === 'string') return record.reason
  return ''
}


export function stepUpMessage(code: string): string | undefined {
  const key = `errors.codes.${code}`
  return code && i18n.global.te(key) ? i18n.global.t(key) : undefined
}
