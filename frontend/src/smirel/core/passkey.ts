// WebAuthn ceremonies against /auth/passkey/* and /user/passkeys/*.
// The backend sends and expects the JSON form of the WebAuthn structures,
// with binary fields as base64url strings.
import { api } from './api'

export interface PasskeySummary {
  id: number
  name: string
  created_at: string
  last_used_at?: string | null
  backup: boolean
}

type CeremonyOptions = { session_token: string; options: { publicKey: Record<string, unknown> } }

export class PasskeyCancelledError extends Error {
  constructor() {
    super('passkey_cancelled')
    this.name = 'PasskeyCancelledError'
  }
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(window.PublicKeyCredential && navigator.credentials)
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0)).buffer
}

export function bufferToBase64Url(value: ArrayBuffer | null | undefined): string | null {
  if (!value) return null
  let binary = ''
  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function withDescriptorIds(list: unknown): unknown {
  if (!Array.isArray(list)) return list
  return list.map((descriptor: Record<string, unknown>) => ({ ...descriptor, id: base64UrlToBuffer(String(descriptor.id)) }))
}

export function creationOptionsFromJSON(value: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const user = value.user as Record<string, unknown>
  return {
    ...value,
    challenge: base64UrlToBuffer(String(value.challenge)),
    user: { ...user, id: base64UrlToBuffer(String(user.id)) },
    excludeCredentials: withDescriptorIds(value.excludeCredentials),
  } as unknown as PublicKeyCredentialCreationOptions
}

export function requestOptionsFromJSON(value: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  return {
    ...value,
    challenge: base64UrlToBuffer(String(value.challenge)),
    allowCredentials: withDescriptorIds(value.allowCredentials),
  } as unknown as PublicKeyCredentialRequestOptions
}

function serializeAttestation(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAttestationResponse
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      attestationObject: bufferToBase64Url(response.attestationObject),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
    },
  }
}

function serializeAssertion(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAssertionResponse
  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      signature: bufferToBase64Url(response.signature),
      userHandle: bufferToBase64Url(response.userHandle),
    },
  }
}

/** The browser rejects with NotAllowedError when the user dismisses the prompt. */
function isCancellation(caught: unknown): boolean {
  return caught instanceof DOMException && (caught.name === 'NotAllowedError' || caught.name === 'AbortError')
}

async function browserCall<T>(run: () => Promise<T | null>): Promise<T> {
  try {
    const result = await run()
    if (!result) throw new PasskeyCancelledError()
    return result
  } catch (caught) {
    if (isCancellation(caught)) throw new PasskeyCancelledError()
    throw caught
  }
}

/** Runs the sign-in ceremony and returns the backend's token response. */
export async function passkeyLogin<T>(): Promise<T> {
  const { data: begin } = await api.post<CeremonyOptions>('/auth/passkey/login/begin')
  const credential = await browserCall(() => navigator.credentials.get({ publicKey: requestOptionsFromJSON(begin.options.publicKey) }))
  const { data } = await api.post<T>('/auth/passkey/login/finish', {
    session_token: begin.session_token,
    credential: serializeAssertion(credential as PublicKeyCredential),
  })
  return data
}

export async function registerPasskey(name: string, password: string): Promise<PasskeySummary> {
  const { data: begin } = await api.post<CeremonyOptions>('/user/passkeys/register/begin', { password })
  const credential = await browserCall(() => navigator.credentials.create({ publicKey: creationOptionsFromJSON(begin.options.publicKey) }))
  const { data } = await api.post<PasskeySummary>('/user/passkeys/register/finish', {
    session_token: begin.session_token,
    name,
    credential: serializeAttestation(credential as PublicKeyCredential),
  })
  return data
}

export async function listPasskeys(): Promise<PasskeySummary[]> {
  const { data } = await api.get<PasskeySummary[]>('/user/passkeys')
  return Array.isArray(data) ? data : []
}

export async function renamePasskey(id: number, name: string): Promise<void> {
  await api.patch(`/user/passkeys/${id}`, { name })
}

export async function deletePasskey(id: number, password: string): Promise<void> {
  await api.delete(`/user/passkeys/${id}`, { data: { password } })
}
