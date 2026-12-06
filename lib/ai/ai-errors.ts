import 'server-only'

export class AiServiceError extends Error {
  readonly code:
    | 'AI_UNCONFIGURED'
    | 'AI_AUTH_ERROR'
    | 'AI_RATE_LIMITED'
    | 'AI_TIMEOUT'
    | 'AI_BAD_RESPONSE'
    | 'AI_PROVIDER_ERROR'
  readonly retryable: boolean
  readonly statusCode: number

  constructor(
    message: string,
    code: AiServiceError['code'],
    options?: { retryable?: boolean; statusCode?: number },
  ) {
    super(message)
    this.name = 'AiServiceError'
    this.code = code
    this.retryable = options?.retryable ?? false
    this.statusCode = options?.statusCode ?? 502
  }
}

export function isPermanentAiHttpStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 422
}

export function isTransientAiHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}
