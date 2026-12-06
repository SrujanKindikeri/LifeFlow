import 'server-only'

export type AiProviderKind = 'nvidia' | 'none'

export const DEFAULT_NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1'
export const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
export const PRIMARY_MODEL_LABEL = 'Nemotron 3.5 Super VL 120B A12B'

export interface CentralAiConfig {
  configured: boolean
  providerKind: AiProviderKind
  baseUrl: string
  apiKey: string
  model: string
  primaryModelDisplay: string
  timeoutMs: number
  maxRetries: number
  configurationMessage: string
}

/**
 * Resolves server-side NVIDIA Nemotron API configuration from environment variables:
 * NVIDIA_API_KEY, NVIDIA_BASE_URL, NVIDIA_MODEL.
 * Never exposes secrets to client bundles.
 */
export function getCentralAiConfig(): CentralAiConfig {
  const apiKey = process.env.NVIDIA_API_KEY?.trim() || ''
  const baseUrl = (process.env.NVIDIA_BASE_URL?.trim() || DEFAULT_NVIDIA_BASE_URL).replace(/\/$/, '')
  const model = process.env.NVIDIA_MODEL?.trim() || DEFAULT_NVIDIA_MODEL

  if (apiKey) {
    return {
      configured: true,
      providerKind: 'nvidia',
      baseUrl,
      apiKey,
      model,
      primaryModelDisplay: PRIMARY_MODEL_LABEL,
      timeoutMs: 30_000,
      maxRetries: 2,
      configurationMessage: `Connected to NVIDIA API (${model} · ${PRIMARY_MODEL_LABEL}).`,
    }
  }

  return {
    configured: false,
    providerKind: 'none',
    baseUrl,
    apiKey: '',
    model,
    primaryModelDisplay: PRIMARY_MODEL_LABEL,
    timeoutMs: 30_000,
    maxRetries: 0,
    configurationMessage:
      `NVIDIA API is not configured on the server. Set NVIDIA_API_KEY in server environment variables to enable ${PRIMARY_MODEL_LABEL}.`,
  }
}
