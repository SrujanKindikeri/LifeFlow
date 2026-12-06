import { marked, type Token, type Tokens } from 'marked'

export type SemanticBlockTone =
  | 'default'
  | 'warning'
  | 'recommendation'
  | 'positive'
  | 'missing'
  | 'conclusion'

export type InlineSemanticSegment =
  | { kind: 'text'; value: string }
  | { kind: 'money'; value: string }
  | { kind: 'percent'; value: string }

export interface ParsedAiDocument {
  tokens: Token[]
  captions: string[]
}

const CAPTION_LINE_RE = /^<caption>([\s\S]*?)<\/caption>$/i
const DANGEROUS_HTML_BLOCK_RE =
  /<(script|style|iframe|object|embed|svg|math|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/g

/**
 * Validates link URLs so untrusted schemes (javascript:, data:, vbscript:)
 * can never be rendered as clickable links.
 */
export function sanitizeHref(rawHref: string | undefined | null): string | null {
  if (!rawHref) return null
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('/')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

/**
 * Strips dangerous HTML blocks and unwraps/neutralizes raw HTML tags
 * when models emit untrusted HTML or XSS payloads.
 */
export function sanitizeRawHtmlFragment(rawHtml: string): string {
  return rawHtml
    .replace(DANGEROUS_HTML_BLOCK_RE, '')
    .replace(HTML_TAG_RE, '')
    .trim()
}

/**
 * Repairs common LLM-emitted Markdown glitches (escaped \** or \*, CRLF)
 * outside fenced code blocks and inline code spans, and stabilizes
 * incomplete Markdown during streaming.
 */
export function prepareMarkdownForRender(
  raw: string,
  options: { streaming?: boolean } = {},
): { markdown: string; captions: string[] } {
  const normalized = (raw || '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const captions: string[] = []
  const outLines: string[] = []

  let inFence = false
  let fenceMarker = ''

  for (const line of lines) {
    const trimmed = line.trim()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceMarker = marker[0].repeat(marker.length)
      } else if (trimmed.startsWith(fenceMarker[0].repeat(fenceMarker.length))) {
        inFence = false
        fenceMarker = ''
      }
      outLines.push(line)
      continue
    }

    if (inFence) {
      outLines.push(line)
      continue
    }

    const capMatch = trimmed.match(CAPTION_LINE_RE)
    if (capMatch) {
      const capText = sanitizeRawHtmlFragment(capMatch[1])
      if (capText) captions.push(capText)
      continue
    }

    // Repair escaped Markdown outside inline code spans (e.g., \**bold\** -> **bold**)
    const repaired = repairEscapedMarkdownLine(line)
    outLines.push(repaired)
  }

  // Stabilize unclosed blocks/inline spans when streaming partial output
  if (options.streaming) {
    if (inFence) {
      outLines.push(fenceMarker || '```')
    } else if (outLines.length > 0) {
      const lastIdx = outLines.length - 1
      let lastLine = outLines[lastIdx]
      const backtickCount = (lastLine.match(/`/g) || []).length
      if (backtickCount % 2 === 1) {
        lastLine += '`'
      }
      const boldCount = (lastLine.match(/\*\*/g) || []).length
      if (boldCount % 2 === 1) {
        lastLine += '**'
      }
      outLines[lastIdx] = lastLine
    }
  }

  return {
    markdown: outLines.join('\n').trim(),
    captions,
  }
}

function repairEscapedMarkdownLine(line: string): string {
  // Split by inline code spans so backtick code stays untouched
  const parts = line.split(/(`[^`]*`)/g)
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part
      return part
        .replace(/\\(\*{1,3})/g, '$1')
        .replace(/\\(#{1,6}\s)/g, '$1')
        .replace(/\\(`)/g, '$1')
        .replace(/\\(\[|\]|\(|\))/g, '$1')
    })
    .join('')
}

/**
 * Parses prepared Markdown into a CommonMark + GFM token AST using `marked.lexer`.
 */
export function parseAiMarkdown(
  raw: string,
  options: { streaming?: boolean } = {},
): ParsedAiDocument {
  const { markdown, captions } = prepareMarkdownForRender(raw, options)
  if (!markdown) {
    return { tokens: [], captions }
  }
  try {
    const tokens = marked.lexer(markdown, {
      gfm: true,
      breaks: true,
    })
    return { tokens, captions }
  } catch {
    // Fallback to safe plain paragraph token if lexer ever encounters pathological input
    return {
      tokens: [
        {
          type: 'paragraph',
          raw: markdown,
          text: markdown,
          tokens: [{ type: 'text', raw: markdown, text: markdown }],
        } as Tokens.Paragraph,
      ],
      captions,
    }
  }
}

/**
 * Detects subtle Apple-inspired semantic callout treatments for paragraphs/blockquotes
 * without turning every sentence into a card.
 */
export function classifySemanticBlock(text: string): SemanticBlockTone {
  const clean = text.trim()
  if (/^(warning|caution|alert|over budget)\s*:/i.test(clean)) return 'warning'
  if (/^(recommendation|what this means|tip|next step|suggested action)\s*:/i.test(clean)) {
    return 'recommendation'
  }
  if (/^(key conclusion|conclusion|takeaway)\s*:/i.test(clean)) return 'conclusion'
  if (/^(positive|good news|on track)\s*:/i.test(clean)) return 'positive'
  if (/^(missing data|unavailable|not set up)\s*:/i.test(clean)) return 'missing'
  return 'default'
}

const SEMANTIC_INLINE_RE =
  /((?:(?:INR|USD|EUR|GBP|CAD|AUD|SGD|AED)\s*-?\d[\d,]*(?:\.\d{1,2})?)|(?:[₹$€£]\s*-?\d[\d,]*(?:\.\d{1,2})?)|(?:-?\d+(?:\.\d+)?%))/g

/**
 * Splits plain text into regular text, financial amounts, and percentages
 * so numbers and currency values receive crisp visual emphasis.
 */
export function splitSemanticInline(text: string): InlineSemanticSegment[] {
  if (!text) return []
  const segments: InlineSemanticSegment[] = []
  let lastIndex = 0

  for (const match of text.matchAll(SEMANTIC_INLINE_RE)) {
    const idx = match.index ?? 0
    if (idx > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, idx) })
    }
    const val = match[0]
    if (val.endsWith('%')) {
      segments.push({ kind: 'percent', value: val })
    } else {
      segments.push({ kind: 'money', value: val })
    }
    lastIndex = idx + val.length
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) })
  }

  return segments
}
