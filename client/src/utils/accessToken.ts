export const ACCESS_TOKEN_STORAGE_KEY = 'laPlumaToken'
export const AUTH_REQUIRED_EVENT = 'la-pluma-auth-required'
export const TOKEN_CHANGED_EVENT = 'la-pluma-token-changed'

const normalizeToken = (value: string): string => {
  const token = value.trim().replace(/^Bearer\s+/i, '').trim()
  for (let i = 0; i < token.length; i += 1) {
    const c = token.charCodeAt(i)
    if (c <= 0x1f || c === 0x7f) return ''
  }
  return token
}

export function readAccessToken(): string {
  if (typeof localStorage === 'undefined') return ''
  try { return normalizeToken(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || '') } catch { return '' }
}

export function writeAccessToken(value: string): string {
  const token = normalizeToken(value)
  if (typeof localStorage !== 'undefined') {
    try {
      if (token) localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token)
      else localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
    } catch { /* ignore */ }
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT))
  return token
}

export const clearAccessToken = (): void => { writeAccessToken('') }
export const notifyAuthRequired = (): void => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT)) }
