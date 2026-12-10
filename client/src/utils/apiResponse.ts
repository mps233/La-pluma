import type { ApiErrorPayload, ApiResponse } from '@/types/api'

function normalizeEnvelope(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const env = value as Record<string, unknown>
  if (env.success !== false || !env.error || typeof env.error !== 'object' || Array.isArray(env.error)) return value
  const err = env.error as ApiErrorPayload
  const message = typeof env.message === 'string' && env.message.trim() ? env.message : err.message || err.code || '操作失败'
  return { ...env, error: message, errorInfo: { ...err, message } }
}

function failureResponse<T>(response: Response, hasBody: boolean): T {
  const s = response.status
  const message = s >= 500 ? '后端服务暂不可用，请确认服务已启动'
    : (s === 401 || s === 403) ? '访问验证失败，请检查连接配置'
    : s === 404 ? '请求的接口不存在，请刷新页面后重试'
    : !response.ok ? `请求失败（HTTP ${s}）`
    : hasBody ? '服务返回了无法识别的数据' : '服务返回了空响应，请稍后重试'
  return {
    success: false, error: message, message,
    errorInfo: { code: hasBody ? 'INVALID_API_RESPONSE' : 'EMPTY_API_RESPONSE', message, details: { status: s }, retryable: s >= 500 },
  } as ApiResponse as T
}

export async function parseJsonResponse<T = ApiResponse>(response: Response): Promise<T> {
  const trimmed = (await response.text()).trim()
  if (!trimmed) return failureResponse<T>(response, false)
  try { return normalizeEnvelope(JSON.parse(trimmed)) as T } catch { return failureResponse<T>(response, true) }
}
