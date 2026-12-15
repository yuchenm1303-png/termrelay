import { describe, expect, it } from 'vitest'
import { base64UrlToBuffer, bufferToBase64Url, creationOptionsFromJSON, requestOptionsFromJSON } from '../core/passkey'

describe('passkey encoding', () => {
  it('round-trips base64url without padding', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'hello passkey ✓']) {
      const bytes = new TextEncoder().encode(text)
      const encoded = bufferToBase64Url(bytes.buffer)
      expect(encoded).not.toMatch(/[+/=]/)
      if (text) expect(new TextDecoder().decode(base64UrlToBuffer(encoded!))).toBe(text)
    }
    expect(bufferToBase64Url(null)).toBeNull()
  })

  it('decodes the binary fields of creation and request options', () => {
    const creation = creationOptionsFromJSON({
      challenge: 'AQID',
      rp: { id: 'localhost', name: 'Muxway' },
      user: { id: 'BAU', name: 'a', displayName: 'a' },
      excludeCredentials: [{ type: 'public-key', id: 'Bg' }],
    })
    expect(new Uint8Array(creation.challenge as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]))
    expect(new Uint8Array(creation.user.id as ArrayBuffer)).toEqual(new Uint8Array([4, 5]))
    expect(new Uint8Array(creation.excludeCredentials![0].id as ArrayBuffer)).toEqual(new Uint8Array([6]))
    expect(creation.rp).toEqual({ id: 'localhost', name: 'Muxway' })

    const request = requestOptionsFromJSON({ challenge: 'AQID', rpId: 'localhost' })
    expect(new Uint8Array(request.challenge as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]))
    expect(request.allowCredentials).toBeUndefined()
  })
})
