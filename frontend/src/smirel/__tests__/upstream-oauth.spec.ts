import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../core/api'
import {
  buildCredentials,
  buildExtra,
  exchangeCode,
  generateAuthUrl,
  parseCallback,
  providerForAccount,
} from '../core/upstream-oauth'

vi.mock('../core/api', () => ({ api: { post: vi.fn() } }))
const post = vi.mocked(api.post)

describe('parseCallback', () => {
  it('reads code and state from a full callback URL', () => {
    expect(parseCallback('http://localhost:1455/auth/callback?code=abc&state=xyz', 'openai')).toEqual({ code: 'abc', state: 'xyz' })
  })

  it('reads a bare query string', () => {
    expect(parseCallback('?code=abc&state=xyz', 'gemini')).toEqual({ code: 'abc', state: 'xyz' })
  })

  it('keeps Claude codes in code#state form', () => {
    expect(parseCallback('  abc#xyz ', 'claude')).toEqual({ code: 'abc#xyz', state: '' })
    expect(parseCallback('https://console.anthropic.com/oauth/code/callback?code=abc&state=xyz', 'claude-setup-token'))
      .toEqual({ code: 'abc#xyz', state: 'xyz' })
  })

  it('splits code#state for other providers', () => {
    expect(parseCallback('abc#xyz', 'antigravity')).toEqual({ code: 'abc', state: 'xyz' })
  })

  it('returns an empty code for empty input', () => {
    expect(parseCallback('   ', 'grok').code).toBe('')
  })
})

describe('providerForAccount', () => {
  it('maps OAuth accounts to their sign-in flow', () => {
    expect(providerForAccount('anthropic', 'oauth')).toBe('claude')
    expect(providerForAccount('anthropic', 'setup-token')).toBe('claude-setup-token')
    expect(providerForAccount('openai', 'oauth')).toBe('openai')
    expect(providerForAccount('antigravity', 'oauth')).toBe('antigravity')
  })

  it('has nothing for API-key accounts', () => {
    expect(providerForAccount('openai', 'apikey')).toBeNull()
  })
})

describe('credentials', () => {
  it('keeps only known OpenAI token fields', () => {
    const token = { access_token: 'a', refresh_token: 'r', email: 'e@x.test', plan_type: 'pro', unexpected: 1, id_token: '' }
    expect(buildCredentials('openai', token)).toEqual({ access_token: 'a', refresh_token: 'r', email: 'e@x.test', plan_type: 'pro' })
    expect(buildExtra('openai', token)).toEqual({ email: 'e@x.test' })
  })

  it('stores Gemini expiry as a string', () => {
    expect(buildCredentials('gemini', { access_token: 'a', expires_at: 1700000000.9 })).toEqual({ access_token: 'a', expires_at: '1700000000' })
  })

  it('points Grok OAuth accounts at the CLI proxy', () => {
    expect(buildCredentials('grok', { access_token: 'a' }).base_url).toBe('https://cli-chat-proxy.grok.com/v1')
  })
})

describe('requests', () => {
  beforeEach(() => post.mockReset())

  it('takes the OpenAI state from the authorization URL', async () => {
    post.mockResolvedValueOnce({ data: { auth_url: 'https://auth.openai.com/authorize?state=s1&x=1', session_id: 'sid' } })
    const session = await generateAuthUrl('openai', { proxyId: 4 })
    expect(post).toHaveBeenCalledWith('/admin/openai/generate-auth-url', { proxy_id: 4 })
    expect(session).toEqual({ authUrl: 'https://auth.openai.com/authorize?state=s1&x=1', sessionId: 'sid', state: 's1' })
  })

  it('sends the Gemini account type on both steps', async () => {
    post.mockResolvedValueOnce({ data: { auth_url: 'https://accounts.google.com/o', session_id: 'g', state: 'st' } })
    const session = await generateAuthUrl('gemini', { geminiType: 'google_one', geminiProjectId: ' p1 ' })
    expect(post).toHaveBeenLastCalledWith('/admin/gemini/oauth/auth-url', { oauth_type: 'google_one', project_id: 'p1' })
    post.mockResolvedValueOnce({ data: { access_token: 'a' } })
    await exchangeCode('gemini', { session, callback: 'http://localhost/cb?code=c1', geminiType: 'google_one' })
    expect(post).toHaveBeenLastCalledWith('/admin/gemini/oauth/exchange-code', { session_id: 'g', code: 'c1', state: 'st', oauth_type: 'google_one' })
  })

  it('never sends a separate state for Claude', async () => {
    post.mockResolvedValueOnce({ data: { access_token: 'a' } })
    await exchangeCode('claude', { session: { authUrl: 'u', sessionId: 's', state: '' }, callback: 'abc#xyz' })
    expect(post).toHaveBeenCalledWith('/admin/accounts/exchange-code', { session_id: 's', code: 'abc#xyz' })
  })

  it('refuses to exchange without a state when the provider needs one', async () => {
    await expect(exchangeCode('antigravity', { session: { authUrl: 'u', sessionId: 's', state: '' }, callback: 'justcode' }))
      .rejects.toThrow('missing_state')
    expect(post).not.toHaveBeenCalled()
  })
})
