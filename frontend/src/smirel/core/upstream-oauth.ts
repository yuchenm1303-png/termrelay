import { api } from './api'

/**
 * OAuth onboarding for upstream accounts. Every provider follows the same
 * three steps against the admin API: generate an authorization link, let the
 * admin sign in and paste back the callback URL (or code), then exchange the
 * code for tokens that become the account's credentials.
 */
export type OAuthProviderId = 'claude' | 'claude-setup-token' | 'openai' | 'gemini' | 'antigravity' | 'grok'
export type GeminiOAuthType = 'code_assist' | 'google_one' | 'ai_studio'
export type TokenInfo = Record<string, unknown>

export interface OAuthProvider {
  id: OAuthProviderId
  platform: 'anthropic' | 'openai' | 'gemini' | 'antigravity' | 'grok'
  accountType: 'oauth' | 'setup-token'
  generatePath: string
  exchangePath: string
  /** Whether the exchange endpoint requires the `state` from the callback. */
  needsState: boolean
}

export const OAUTH_PROVIDERS: OAuthProvider[] = [
  { id: 'claude', platform: 'anthropic', accountType: 'oauth', generatePath: '/admin/accounts/generate-auth-url', exchangePath: '/admin/accounts/exchange-code', needsState: false },
  { id: 'claude-setup-token', platform: 'anthropic', accountType: 'setup-token', generatePath: '/admin/accounts/generate-setup-token-url', exchangePath: '/admin/accounts/exchange-setup-token-code', needsState: false },
  { id: 'openai', platform: 'openai', accountType: 'oauth', generatePath: '/admin/openai/generate-auth-url', exchangePath: '/admin/openai/exchange-code', needsState: true },
  { id: 'gemini', platform: 'gemini', accountType: 'oauth', generatePath: '/admin/gemini/oauth/auth-url', exchangePath: '/admin/gemini/oauth/exchange-code', needsState: true },
  { id: 'antigravity', platform: 'antigravity', accountType: 'oauth', generatePath: '/admin/antigravity/oauth/auth-url', exchangePath: '/admin/antigravity/oauth/exchange-code', needsState: true },
  { id: 'grok', platform: 'grok', accountType: 'oauth', generatePath: '/admin/grok/oauth/auth-url', exchangePath: '/admin/grok/oauth/exchange-code', needsState: false },
]

export function oauthProvider(id: OAuthProviderId): OAuthProvider {
  return OAUTH_PROVIDERS.find((item) => item.id === id) ?? OAUTH_PROVIDERS[0]
}

/** The provider that re-authorizes an existing account, if it has one. */
export function providerForAccount(platform: string, type: string): OAuthProviderId | null {
  if (platform === 'anthropic' && type === 'setup-token') return 'claude-setup-token'
  if (type !== 'oauth') return null
  if (platform === 'anthropic') return 'claude'
  const match = OAUTH_PROVIDERS.find((item) => item.platform === platform && item.accountType === 'oauth')
  return match ? match.id : null
}

export interface GenerateOptions {
  proxyId?: number | null
  geminiType?: GeminiOAuthType
  geminiProjectId?: string
}

export interface AuthSession {
  authUrl: string
  sessionId: string
  state: string
}

function stateFromUrl(url: string): string {
  try {
    return new URL(url).searchParams.get('state') || ''
  } catch {
    return ''
  }
}

export async function generateAuthUrl(id: OAuthProviderId, options: GenerateOptions = {}): Promise<AuthSession> {
  const provider = oauthProvider(id)
  const body: Record<string, unknown> = {}
  if (options.proxyId) body.proxy_id = options.proxyId
  if (id === 'gemini') {
    body.oauth_type = options.geminiType || 'code_assist'
    if (options.geminiProjectId?.trim()) body.project_id = options.geminiProjectId.trim()
  }
  const { data } = await api.post<{ auth_url?: string; session_id?: string; state?: string }>(provider.generatePath, body)
  const authUrl = String(data?.auth_url || '')
  return { authUrl, sessionId: String(data?.session_id || ''), state: String(data?.state || '') || stateFromUrl(authUrl) }
}

/**
 * Pull the authorization code (and state, when present) out of whatever the
 * admin pasted: a full callback URL, a query string, Claude's "code#state"
 * string, or a bare code.
 */
export function parseCallback(input: string, id: OAuthProviderId): { code: string; state: string } {
  const value = input.trim()
  if (!value) return { code: '', state: '' }
  if (value.includes('code=')) {
    let code = ''
    let state = ''
    try {
      const url = value.includes('://') ? new URL(value) : new URL(`http://localhost/callback?${value.replace(/^[?#]/, '')}`)
      const params = url.searchParams.has('code') ? url.searchParams : new URLSearchParams(url.hash.replace(/^#/, ''))
      code = params.get('code') || ''
      state = params.get('state') || ''
    } catch {
      code = value.match(/[?&#]?code=([^&#]+)/)?.[1] || ''
      state = value.match(/[?&#]state=([^&#]+)/)?.[1] || ''
    }
    // Claude's exchange endpoint takes the state glued onto the code.
    if (id.startsWith('claude') && state) return { code: `${code}#${state}`, state }
    return { code, state }
  }
  if (!id.startsWith('claude') && value.includes('#')) {
    const [code, state] = value.split('#')
    return { code, state: state || '' }
  }
  return { code: value, state: '' }
}

export interface ExchangeInput {
  session: AuthSession
  callback: string
  proxyId?: number | null
  geminiType?: GeminiOAuthType
}

export async function exchangeCode(id: OAuthProviderId, input: ExchangeInput): Promise<TokenInfo> {
  const provider = oauthProvider(id)
  const parsed = parseCallback(input.callback, id)
  if (!parsed.code) throw new Error('missing_code')
  const state = parsed.state || input.session.state
  if (provider.needsState && !state) throw new Error('missing_state')
  const body: Record<string, unknown> = { session_id: input.session.sessionId, code: parsed.code }
  if (id !== 'claude' && id !== 'claude-setup-token' && state) body.state = state
  if (input.proxyId) body.proxy_id = input.proxyId
  if (id === 'gemini') body.oauth_type = input.geminiType || 'code_assist'
  const { data } = await api.post<TokenInfo>(provider.exchangePath, body)
  return data && typeof data === 'object' ? data : {}
}

function pick(source: TokenInfo, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const value = source[key]
    if (value !== undefined && value !== null && value !== '') out[key] = value
  }
  return out
}

function expiresAtString(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.floor(value))
  if (typeof value === 'string' && value.trim()) return value.trim()
  return undefined
}

/** Account credentials stored for the exchanged tokens, per provider. */
export function buildCredentials(id: OAuthProviderId, token: TokenInfo): Record<string, unknown> {
  switch (id) {
    case 'claude':
    case 'claude-setup-token':
      return { ...token }
    case 'openai':
      return pick(token, [
        'access_token', 'expires_at', 'refresh_token', 'id_token', 'email', 'chatgpt_account_id', 'chatgpt_user_id',
        'organization_id', 'plan_type', 'subscription_expires_at', 'client_id',
      ])
    case 'gemini':
      return { ...pick(token, ['access_token', 'refresh_token', 'token_type', 'scope', 'project_id', 'oauth_type', 'tier_id']), ...(expiresAtString(token.expires_at) ? { expires_at: expiresAtString(token.expires_at) } : {}) }
    case 'antigravity':
      return { ...pick(token, ['access_token', 'refresh_token', 'token_type', 'project_id', 'email']), ...(expiresAtString(token.expires_at) ? { expires_at: expiresAtString(token.expires_at) } : {}) }
    case 'grok':
      return {
        ...pick(token, [
          'access_token', 'refresh_token', 'id_token', 'token_type', 'expires_at', 'client_id', 'scope', 'email', 'sub',
          'team_id', 'subscription_tier', 'entitlement_status',
        ]),
        base_url: 'https://cli-chat-proxy.grok.com/v1',
      }
  }
}

/** Display metadata stored in the account's extra, per provider. */
export function buildExtra(id: OAuthProviderId, token: TokenInfo): Record<string, unknown> {
  switch (id) {
    case 'claude':
    case 'claude-setup-token':
      return pick(token, ['org_uuid', 'account_uuid', 'email_address'])
    case 'openai':
      return pick(token, ['email', 'name', 'privacy_mode'])
    case 'gemini':
      return token.extra && typeof token.extra === 'object' ? { ...(token.extra as Record<string, unknown>) } : {}
    case 'antigravity':
      return pick(token, ['email'])
    case 'grok':
      return pick(token, ['email', 'subscription_tier', 'entitlement_status'])
  }
}

/** A readable account label from the exchanged tokens, used as a name hint. */
export function tokenEmail(token: TokenInfo): string {
  for (const key of ['email', 'email_address']) {
    if (typeof token[key] === 'string' && token[key]) return token[key] as string
  }
  return ''
}
