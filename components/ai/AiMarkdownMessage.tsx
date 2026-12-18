'use client'

import React, { useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, Copy, Info, Lightbulb, Sparkles } from 'lucide-react'
import type { Token, Tokens } from 'marked'
import {
  classifySemanticBlock,
  parseAiMarkdown,
  sanitizeHref,
  sanitizeRawHtmlFragment,
  splitSemanticInline,
  type SemanticBlockTone,
} from '@/lib/ai/markdown'

interface AiMarkdownMessageProps {
  content: string
  streaming?: boolean
  compact?: boolean
  className?: string
}

const CALLOUT_STYLES: Record<
  Exclude<SemanticBlockTone, 'default'>,
  { wrapper: string; icon: React.ReactNode }
> = {
  warning: {
    wrapper: 'border-l-2 border-amber-500/80 bg-amber-500/[0.08] rounded-r-xl px-3 py-2',
    icon: <AlertTriangle size={13} className="text-amber-500 shrink-0 mt-0.5" />,
  },
  recommendation: {
    wrapper: 'border-l-2 border-blue-500/80 bg-blue-500/[0.07] rounded-r-xl px-3 py-2',
    icon: <Lightbulb size={13} className="text-blue-500 shrink-0 mt-0.5" />,
  },
  conclusion: {
    wrapper: 'border-l-2 border-indigo-500/80 bg-indigo-500/[0.07] rounded-r-xl px-3 py-2',
    icon: <Sparkles size={13} className="text-indigo-500 shrink-0 mt-0.5" />,
  },
  positive: {
    wrapper: 'border-l-2 border-emerald-500/80 bg-emerald-500/[0.07] rounded-r-xl px-3 py-2',
    icon: <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />,
  },
  missing: {
    wrapper: 'border-l-2 border-slate-400/70 bg-slate-500/[0.06] rounded-r-xl px-3 py-2',
    icon: <Info size={13} className="text-slate-400 shrink-0 mt-0.5" />,
  },
}

function renderSemanticText(text: string, keyPrefix: string): React.ReactNode {
  const segments = splitSemanticInline(text)
  if (segments.length === 0) return text
  return segments.map((seg, idx) => {
    if (seg.kind === 'money') {
      return (
        <span
          key={`${keyPrefix}-m-${idx}`}
          className="font-semibold tabular-nums"
          style={{ color: 'var(--text-primary)' }}
        >
          {seg.value}
        </span>
      )
    }
    if (seg.kind === 'percent') {
      return (
        <span
          key={`${keyPrefix}-p-${idx}`}
          className="font-semibold tabular-nums text-blue-600 dark:text-blue-400"
        >
          {seg.value}
        </span>
      )
    }
    return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{seg.value}</React.Fragment>
  })
}

function renderInlineTokens(tokens: Token[] | undefined, keyPrefix: string): React.ReactNode {
  if (!tokens || tokens.length === 0) return null
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text
        if (t.tokens && t.tokens.length > 0) {
          return <React.Fragment key={key}>{renderInlineTokens(t.tokens, key)}</React.Fragment>
        }
        return <React.Fragment key={key}>{renderSemanticText(t.text, key)}</React.Fragment>
      }
      case 'escape': {
        const t = token as Tokens.Escape
        return <React.Fragment key={key}>{t.text}</React.Fragment>
      }
      case 'strong': {
        const t = token as Tokens.Strong
        return (
          <strong key={key} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {renderInlineTokens(t.tokens, key)}
          </strong>
        )
      }
      case 'em': {
        const t = token as Tokens.Em
        return (
          <em key={key} className="italic">
            {renderInlineTokens(t.tokens, key)}
          </em>
        )
      }
      case 'del': {
        const t = token as Tokens.Del
        return (
          <del key={key} className="line-through opacity-75">
            {renderInlineTokens(t.tokens, key)}
          </del>
        )
      }
      case 'codespan': {
        const t = token as Tokens.Codespan
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 rounded-md font-mono text-[0.86em] bg-black/[0.06] dark:bg-white/[0.09]"
            style={{ color: 'var(--text-primary)' }}
          >
            {t.text}
          </code>
        )
      }
      case 'br':
        return <br key={key} />
      case 'link': {
        const t = token as Tokens.Link
        const safeHref = sanitizeHref(t.href)
        if (!safeHref) {
          return <React.Fragment key={key}>{renderInlineTokens(t.tokens, key)}</React.Fragment>
        }
        return (
          <a
            key={key}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-blue-500/50 underline-offset-2 text-blue-600 dark:text-blue-400 hover:opacity-80 transition-opacity"
          >
            {renderInlineTokens(t.tokens, key)}
          </a>
        )
      }
      case 'html': {
        const t = token as Tokens.HTML
        const safe = sanitizeRawHtmlFragment(t.raw)
        return safe ? <React.Fragment key={key}>{safe}</React.Fragment> : null
      }
      default: {
        const rawText = 'text' in token && typeof token.text === 'string' ? token.text : ''
        return rawText ? <React.Fragment key={key}>{rawText}</React.Fragment> : null
      }
    }
  })
}

function CodeBlock({ lang, code }: { lang?: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore clipboard errors
    }
  }
  return (
    <div className="rounded-xl overflow-hidden border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.04] dark:bg-black/30">
      <div
        className="flex items-center justify-between px-3 py-1 text-[10px] font-mono uppercase tracking-wider border-b border-black/[0.06] dark:border-white/[0.08]"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 normal-case font-sans text-[11px] hover:opacity-80"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[12px] leading-relaxed font-mono" style={{ color: 'var(--text-primary)' }}>
        <code>{code}</code>
      </pre>
    </div>
  )
}

function renderBlockToken(token: Token, key: string, compact: boolean): React.ReactNode {
  switch (token.type) {
    case 'space':
      return null

    case 'heading': {
      const t = token as Tokens.Heading
      const sizeClass =
        t.depth === 1
          ? compact
            ? 'text-sm font-bold'
            : 'text-base font-bold'
          : t.depth === 2
            ? compact
              ? 'text-[13px] font-semibold'
              : 'text-[15px] font-semibold'
            : compact
              ? 'text-xs font-semibold'
              : 'text-sm font-semibold'
      return (
        <div
          key={key}
          role="heading"
          aria-level={t.depth}
          className={`${sizeClass} tracking-tight pt-1`}
          style={{ color: 'var(--text-primary)' }}
        >
          {renderInlineTokens(t.tokens, key)}
        </div>
      )
    }

    case 'paragraph': {
      const t = token as Tokens.Paragraph
      const tone = classifySemanticBlock(t.text)
      if (tone !== 'default') {
        const style = CALLOUT_STYLES[tone]
        return (
          <div key={key} className={`flex items-start gap-2 ${style.wrapper}`}>
            {style.icon}
            <p className="leading-[1.6] flex-1" style={{ color: 'var(--text-primary)' }}>
              {renderInlineTokens(t.tokens, key)}
            </p>
          </div>
        )
      }
      return (
        <p key={key} className="leading-[1.62]" style={{ color: 'var(--text-secondary)' }}>
          {renderInlineTokens(t.tokens, key)}
        </p>
      )
    }

    case 'list': {
      const t = token as Tokens.List
      const ListTag = t.ordered ? 'ol' : 'ul'
      return (
        <ListTag
          key={key}
          className={`space-y-1.5 pl-4 ${t.ordered ? 'list-decimal' : 'list-disc'} marker:opacity-70`}
          style={{ color: 'var(--text-secondary)' }}
        >
          {t.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-[1.58] pl-0.5">
              {item.tokens.map((sub, subIdx) => {
                const subKey = `${key}-li-${itemIdx}-${subIdx}`
                if (sub.type === 'text') {
                  const st = sub as Tokens.Text
                  return (
                    <span key={subKey}>
                      {st.tokens ? renderInlineTokens(st.tokens, subKey) : renderSemanticText(st.text, subKey)}
                    </span>
                  )
                }
                if (sub.type === 'paragraph') {
                  const sp = sub as Tokens.Paragraph
                  return <span key={subKey}>{renderInlineTokens(sp.tokens, subKey)}</span>
                }
                return renderBlockToken(sub, subKey, compact)
              })}
            </li>
          ))}
        </ListTag>
      )
    }

    case 'table': {
      const t = token as Tokens.Table
      return (
        <div
          key={key}
          className="w-full overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white/40 dark:bg-white/[0.03]"
        >
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.04]">
                {t.header.map((cell, cIdx) => (
                  <th
                    key={`${key}-th-${cIdx}`}
                    className={`px-3 py-2 font-semibold whitespace-nowrap ${
                      t.align[cIdx] === 'right'
                        ? 'text-right'
                        : t.align[cIdx] === 'center'
                          ? 'text-center'
                          : 'text-left'
                    }`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {renderInlineTokens(cell.tokens, `${key}-th-${cIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((row, rIdx) => (
                <tr
                  key={`${key}-tr-${rIdx}`}
                  className="border-b last:border-b-0 border-black/[0.05] dark:border-white/[0.06]"
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={`${key}-td-${rIdx}-${cIdx}`}
                      className={`px-3 py-2 align-top ${
                        t.align[cIdx] === 'right'
                          ? 'text-right tabular-nums'
                          : t.align[cIdx] === 'center'
                            ? 'text-center'
                            : 'text-left'
                      }`}
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {renderInlineTokens(cell.tokens, `${key}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }

    case 'code': {
      const t = token as Tokens.Code
      return <CodeBlock key={key} lang={t.lang} code={t.text} />
    }

    case 'blockquote': {
      const t = token as Tokens.Blockquote
      return (
        <blockquote
          key={key}
          className="border-l-2 border-blue-500/40 pl-3 py-0.5 space-y-1.5 italic opacity-90"
          style={{ color: 'var(--text-secondary)' }}
        >
          {t.tokens.map((sub, subIdx) => renderBlockToken(sub, `${key}-bq-${subIdx}`, compact))}
        </blockquote>
      )
    }

    case 'hr':
      return <hr key={key} className="border-t border-black/[0.08] dark:border-white/[0.1] my-2" />

    case 'html': {
      const t = token as Tokens.HTML
      const safe = sanitizeRawHtmlFragment(t.raw)
      if (!safe) return null
      return (
        <p key={key} className="leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>
          {safe}
        </p>
      )
    }

    default: {
      const fallback = 'raw' in token && typeof token.raw === 'string' ? token.raw.trim() : ''
      if (!fallback) return null
      return (
        <p key={key} className="leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>
          {fallback}
        </p>
      )
    }
  }
}

export function AiMarkdownMessage({
  content,
  streaming = false,
  compact = false,
  className = '',
}: AiMarkdownMessageProps) {
  const { tokens, captions } = parseAiMarkdown(content, { streaming })

  return (
    <div
      className={`space-y-2.5 ${compact ? 'text-[12.5px]' : 'text-[13.5px]'} break-words ${className}`}
    >
      {tokens.map((token, idx) => renderBlockToken(token, `blk-${idx}`, compact))}

      {captions.length > 0 && (
        <div
          className="pt-2 mt-1 border-t border-black/[0.06] dark:border-white/[0.08] text-[11px] leading-snug"
          style={{ color: 'var(--text-muted)' }}
        >
          {captions.map((cap, idx) => (
            <div key={`cap-${idx}`}>{cap}</div>
          ))}
        </div>
      )}
    </div>
  )
}
