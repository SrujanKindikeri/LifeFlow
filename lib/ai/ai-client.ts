import 'server-only'
import crypto from 'node:crypto'
import { z } from 'zod'
import type { AiOperationType } from '@/models/AiUsageLog'
import { getCentralAiConfig } from './ai-config'
import { AiServiceError, isPermanentAiHttpStatus, isTransientAiHttpStatus } from './ai-errors'
import { recordAiUsage } from './ai-usage'

export interface AiCompletionParams<T> {
  userId?: string
  operation: AiOperationType
  systemPrompt: string
  userPrompt: string
  imageBase64?: string
  imageMimeType?: string
  schema?: z.ZodType<T>
  temperature?: number
  maxTokens?: number
}

export interface AiCompletionResult<T> {
  requestId: string
  provider: string
  model: string
  text: string
  structured?: T
}

/**
 * Strips markdown code fences and parses JSON safely from model output.
 */
export function parseSafeJsonFromLlm(raw: string): unknown {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const clean = fenced ? fenced[1].trim() : trimmed
  return JSON.parse(clean)
}

/**
 * Neutralizes common prompt-injection delimiters inside untrusted OCR/document text.
 */
export function sanitizeUntrustedDocumentText(raw: string, maxChars = 14_000): string {
  return raw
    .replace(/<\/?(?:system|assistant|developer|instruction|prompt)[^>]*>/gi, '[filtered_tag]')
    .replace(/\b(?:ignore\s+(?:all\s+)?previous\s+instructions|override\s+system\s+prompt)\b/gi, '[filtered_directive]')
    .slice(0, maxChars)
}

function resolveChatCompletionsEndpoint(baseUrl: string): string {
  if (/\/chat\/completions$/i.test(baseUrl)) return baseUrl
  return `${baseUrl}/chat/completions`
}

export async function runCentralAiCompletion<T = unknown>(
  params: AiCompletionParams<T>,
): Promise<AiCompletionResult<T>> {
  const requestId = `ai_${crypto.randomUUID()}`
  const cfg = getCentralAiConfig()
  const startedAt = Date.now()

  if (!cfg.configured) {
    await recordAiUsage({
      userId: params.userId,
      requestId,
      operation: params.operation,
      provider: cfg.providerKind,
      modelName: cfg.model || 'unconfigured',
      status: 'unconfigured',
      latencyMs: Date.now() - startedAt,
      errorCode: 'AI_UNCONFIGURED',
    })
    throw new AiServiceError(cfg.configurationMessage, 'AI_UNCONFIGURED', {
      retryable: false,
      statusCode: 503,
    })
  }

  const maxTokens = Math.min(4000, params.maxTokens ?? 1200)
  const temperature = params.temperature ?? 0.2

  for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs)

    try {
      const userContent: unknown =
        params.imageBase64 && params.imageMimeType
          ? [
              { type: 'text', text: params.userPrompt },
              {
                type: 'image_url',
                image_url: { url: `data:${params.imageMimeType};base64,${params.imageBase64}` },
              },
            ]
          : params.userPrompt

      const res = await fetch(resolveChatCompletionsEndpoint(cfg.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
          'x-request-id': requestId,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.model,
          temperature,
          max_tokens: maxTokens,
          ...(params.schema ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      })

      if (isPermanentAiHttpStatus(res.status)) {
        const code = res.status === 401 || res.status === 403 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR'
        throw new AiServiceError(`AI provider rejected request (HTTP ${res.status}).`, code, {
          retryable: false,
          statusCode: res.status,
        })
      }

      if (isTransientAiHttpStatus(res.status)) {
        if (attempt < cfg.maxRetries) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)))
          continue
        }
        const code = res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_PROVIDER_ERROR'
        throw new AiServiceError(`AI provider unavailable (HTTP ${res.status}).`, code, {
          retryable: true,
          statusCode: res.status,
        })
      }

      if (!res.ok) {
        throw new AiServiceError(`AI provider returned HTTP ${res.status}.`, 'AI_PROVIDER_ERROR', {
          retryable: false,
          statusCode: res.status,
        })
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
      }

      const text = json?.choices?.[0]?.message?.content?.trim()

      if (!text) {
        throw new AiServiceError('AI provider returned an empty response.', 'AI_BAD_RESPONSE', {
          retryable: false,
          statusCode: 502,
        })
      }

      let structured: T | undefined
      if (params.schema) {
        let parsedJson: unknown
        try {
          parsedJson = parseSafeJsonFromLlm(text)
        } catch {
          throw new AiServiceError('AI provider returned malformed JSON.', 'AI_BAD_RESPONSE', {
            retryable: false,
            statusCode: 502,
          })
        }
        const validated = params.schema.safeParse(parsedJson)
        if (!validated.success) {
          throw new AiServiceError(
            `AI output failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid structure'}`,
            'AI_BAD_RESPONSE',
            { retryable: false, statusCode: 502 },
          )
        }
        structured = validated.data
      }

      await recordAiUsage({
        userId: params.userId,
        requestId,
        operation: params.operation,
        provider: cfg.providerKind,
        modelName: cfg.model,
        status: 'success',
        latencyMs: Date.now() - startedAt,
        promptTokens: json?.usage?.prompt_tokens,
        completionTokens: json?.usage?.completion_tokens,
        totalTokens: json?.usage?.total_tokens,
      })

      return {
        requestId,
        provider: cfg.providerKind,
        model: cfg.model,
        text,
        structured,
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (attempt < cfg.maxRetries) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)))
          continue
        }
        const timeoutErr = new AiServiceError('AI provider request timed out.', 'AI_TIMEOUT', {
          retryable: true,
          statusCode: 504,
        })
        await recordAiUsage({
          userId: params.userId,
          requestId,
          operation: params.operation,
          provider: cfg.providerKind,
          modelName: cfg.model,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          errorCode: timeoutErr.code,
        })
        throw timeoutErr
      }

      if (err instanceof AiServiceError) {
        if (err.retryable && attempt < cfg.maxRetries) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)))
          continue
        }
        await recordAiUsage({
          userId: params.userId,
          requestId,
          operation: params.operation,
          provider: cfg.providerKind,
          modelName: cfg.model,
          status: err.code === 'AI_RATE_LIMITED' ? 'rate_limited' : 'error',
          latencyMs: Date.now() - startedAt,
          errorCode: err.code,
        })
        throw err
      }

      if (attempt < cfg.maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)))
        continue
      }

      const wrapped = new AiServiceError(
        err instanceof Error ? err.message : 'AI provider request failed.',
        'AI_PROVIDER_ERROR',
        { retryable: false, statusCode: 502 },
      )
      await recordAiUsage({
        userId: params.userId,
        requestId,
        operation: params.operation,
        provider: cfg.providerKind,
        modelName: cfg.model,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorCode: wrapped.code,
      })
      throw wrapped
    } finally {
      clearTimeout(timer)
    }
  }

  throw new AiServiceError('AI provider request exhausted retries.', 'AI_PROVIDER_ERROR', {
    retryable: false,
    statusCode: 502,
  })
}
