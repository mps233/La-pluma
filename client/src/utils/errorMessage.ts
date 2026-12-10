export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return String(error)
}

export function getResponseErrorMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  const msg = (error as { response?: { data?: { error?: unknown } } }).response?.data?.error
  return typeof msg === 'string' ? msg : null
}

export const getErrorMessageOr = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : typeof error === 'string' && error ? error : fallback

export const getApiErrorMessage = (error: unknown): string => getResponseErrorMessage(error) || getErrorMessage(error)
