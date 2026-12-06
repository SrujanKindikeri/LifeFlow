import React from 'react'
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { Token, Tokens } from 'marked'
import { useAppTheme } from '../providers/AppProviders'
import {
  classifySemanticBlock,
  parseAiMarkdown,
  sanitizeHref,
  sanitizeRawHtmlFragment,
  splitSemanticInline,
  type SemanticBlockTone,
} from '../utils/aiMarkdown'

interface AiMarkdownMessageProps {
  content: string
  streaming?: boolean
  compact?: boolean
}

export function AiMarkdownMessage({
  content,
  streaming = false,
  compact = false,
}: AiMarkdownMessageProps) {
  const { palette } = useAppTheme()
  const { tokens, captions } = parseAiMarkdown(content, { streaming })

  const baseSize = compact ? 13 : 14
  const baseLine = compact ? 19.5 : 21

  const renderSemanticText = (text: string, keyPrefix: string): React.ReactNode => {
    const segments = splitSemanticInline(text)
    if (segments.length === 0) return text
    return segments.map((seg, idx) => {
      if (seg.kind === 'money') {
        return (
          <Text key={`${keyPrefix}-m-${idx}`} style={{ fontWeight: '700', color: palette.text }}>
            {seg.value}
          </Text>
        )
      }
      if (seg.kind === 'percent') {
        return (
          <Text key={`${keyPrefix}-p-${idx}`} style={{ fontWeight: '700', color: palette.accent }}>
            {seg.value}
          </Text>
        )
      }
      return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{seg.value}</React.Fragment>
    })
  }

  const renderInlineTokens = (inlines: Token[] | undefined, keyPrefix: string): React.ReactNode => {
    if (!inlines || inlines.length === 0) return null
    return inlines.map((token, idx) => {
      const key = `${keyPrefix}-${idx}`
      switch (token.type) {
        case 'text': {
          const t = token as Tokens.Text
          if (t.tokens && t.tokens.length > 0) {
            return <React.Fragment key={key}>{renderInlineTokens(t.tokens, key)}</React.Fragment>
          }
          return <React.Fragment key={key}>{renderSemanticText(t.text, key)}</React.Fragment>
        }
        case 'escape':
          return <React.Fragment key={key}>{(token as Tokens.Escape).text}</React.Fragment>
        case 'strong':
          return (
            <Text key={key} style={{ fontWeight: '700', color: palette.text }}>
              {renderInlineTokens((token as Tokens.Strong).tokens, key)}
            </Text>
          )
        case 'em':
          return (
            <Text key={key} style={{ fontStyle: 'italic' }}>
              {renderInlineTokens((token as Tokens.Em).tokens, key)}
            </Text>
          )
        case 'del':
          return (
            <Text key={key} style={{ textDecorationLine: 'line-through', opacity: 0.75 }}>
              {renderInlineTokens((token as Tokens.Del).tokens, key)}
            </Text>
          )
        case 'codespan':
          return (
            <Text
              key={key}
              style={{
                fontFamily: 'monospace',
                fontSize: baseSize - 1.5,
                backgroundColor: palette.surfaceMuted,
                color: palette.text,
              }}
            >
              {` ${(token as Tokens.Codespan).text} `}
            </Text>
          )
        case 'br':
          return '\n'
        case 'link': {
          const t = token as Tokens.Link
          const safeHref = sanitizeHref(t.href)
          if (!safeHref) {
            return <React.Fragment key={key}>{renderInlineTokens(t.tokens, key)}</React.Fragment>
          }
          return (
            <Text
              key={key}
              onPress={() => void Linking.openURL(safeHref)}
              style={{ color: palette.accent, textDecorationLine: 'underline' }}
            >
              {renderInlineTokens(t.tokens, key)}
            </Text>
          )
        }
        case 'html': {
          const safe = sanitizeRawHtmlFragment((token as Tokens.HTML).raw)
          return safe ? <React.Fragment key={key}>{safe}</React.Fragment> : null
        }
        default: {
          const rawText = 'text' in token && typeof token.text === 'string' ? token.text : ''
          return rawText ? <React.Fragment key={key}>{rawText}</React.Fragment> : null
        }
      }
    })
  }

  const getCalloutColors = (tone: Exclude<SemanticBlockTone, 'default'>) => {
    switch (tone) {
      case 'warning':
        return { border: palette.warning, bg: palette.warningSoft ?? 'rgba(245,158,11,0.1)' }
      case 'positive':
        return { border: palette.success, bg: palette.successSoft ?? 'rgba(16,185,129,0.1)' }
      case 'missing':
        return { border: palette.textMuted, bg: palette.surfaceMuted }
      case 'recommendation':
      case 'conclusion':
      default:
        return { border: palette.accent, bg: palette.accentSoft ?? 'rgba(59,130,246,0.1)' }
    }
  }

  const renderBlock = (token: Token, key: string): React.ReactNode => {
    switch (token.type) {
      case 'space':
        return null

      case 'heading': {
        const t = token as Tokens.Heading
        const fontSize = t.depth === 1 ? baseSize + 3 : t.depth === 2 ? baseSize + 1.5 : baseSize
        return (
          <Text
            key={key}
            style={{
              color: palette.text,
              fontSize,
              fontWeight: '700',
              lineHeight: fontSize + 6,
              marginTop: 4,
            }}
          >
            {renderInlineTokens(t.tokens, key)}
          </Text>
        )
      }

      case 'paragraph': {
        const t = token as Tokens.Paragraph
        const tone = classifySemanticBlock(t.text)
        if (tone !== 'default') {
          const colors = getCalloutColors(tone)
          return (
            <View
              key={key}
              style={[
                styles.callout,
                { borderLeftColor: colors.border, backgroundColor: colors.bg },
              ]}
            >
              <Text style={{ color: palette.text, fontSize: baseSize, lineHeight: baseLine }}>
                {renderInlineTokens(t.tokens, key)}
              </Text>
            </View>
          )
        }
        return (
          <Text key={key} style={{ color: palette.textSecondary, fontSize: baseSize, lineHeight: baseLine }}>
            {renderInlineTokens(t.tokens, key)}
          </Text>
        )
      }

      case 'list': {
        const t = token as Tokens.List
        return (
          <View key={key} style={styles.listWrap}>
            {t.items.map((item, idx) => (
              <View key={`${key}-li-${idx}`} style={styles.listRow}>
                <Text style={[styles.listMarker, { color: palette.textMuted, fontSize: baseSize }]}>
                  {t.ordered ? `${idx + 1}.` : '•'}
                </Text>
                <View style={{ flex: 1, gap: 4 }}>
                  {item.tokens.map((sub, subIdx) => {
                    const subKey = `${key}-li-${idx}-${subIdx}`
                    if (sub.type === 'text') {
                      const st = sub as Tokens.Text
                      return (
                        <Text key={subKey} style={{ color: palette.textSecondary, fontSize: baseSize, lineHeight: baseLine }}>
                          {st.tokens ? renderInlineTokens(st.tokens, subKey) : renderSemanticText(st.text, subKey)}
                        </Text>
                      )
                    }
                    if (sub.type === 'paragraph') {
                      return (
                        <Text key={subKey} style={{ color: palette.textSecondary, fontSize: baseSize, lineHeight: baseLine }}>
                          {renderInlineTokens((sub as Tokens.Paragraph).tokens, subKey)}
                        </Text>
                      )
                    }
                    return renderBlock(sub, subKey)
                  })}
                </View>
              </View>
            ))}
          </View>
        )
      }

      case 'table': {
        const t = token as Tokens.Table
        return (
          <ScrollView
            key={key}
            horizontal
            showsHorizontalScrollIndicator
            style={[styles.tableWrap, { borderColor: palette.border, backgroundColor: palette.surfaceMuted }]}
          >
            <View>
              <View style={[styles.tableRow, { borderBottomColor: palette.border, borderBottomWidth: 1 }]}>
                {t.header.map((cell, cIdx) => (
                  <View key={`${key}-th-${cIdx}`} style={styles.tableCell}>
                    <Text style={{ color: palette.text, fontWeight: '700', fontSize: 12 }}>
                      {renderInlineTokens(cell.tokens, `${key}-th-${cIdx}`)}
                    </Text>
                  </View>
                ))}
              </View>
              {t.rows.map((row, rIdx) => (
                <View
                  key={`${key}-tr-${rIdx}`}
                  style={[
                    styles.tableRow,
                    rIdx < t.rows.length - 1 ? { borderBottomColor: palette.border, borderBottomWidth: 1 } : null,
                  ]}
                >
                  {row.map((cell, cIdx) => (
                    <View key={`${key}-td-${rIdx}-${cIdx}`} style={styles.tableCell}>
                      <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
                        {renderInlineTokens(cell.tokens, `${key}-td-${rIdx}-${cIdx}`)}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        )
      }

      case 'code': {
        const t = token as Tokens.Code
        return (
          <View key={key} style={[styles.codeBlock, { borderColor: palette.border, backgroundColor: palette.surfaceMuted }]}>
            {t.lang ? (
              <Text style={{ color: palette.textMuted, fontSize: 10.5, fontFamily: 'monospace', marginBottom: 4 }}>
                {t.lang.toUpperCase()}
              </Text>
            ) : null}
            <ScrollView horizontal>
              <Text style={{ color: palette.text, fontSize: 12, fontFamily: 'monospace', lineHeight: 17 }}>
                {t.text}
              </Text>
            </ScrollView>
          </View>
        )
      }

      case 'blockquote': {
        const t = token as Tokens.Blockquote
        return (
          <View key={key} style={[styles.callout, { borderLeftColor: palette.accent, backgroundColor: palette.surfaceMuted }]}>
            {t.tokens.map((sub, subIdx) => renderBlock(sub, `${key}-bq-${subIdx}`))}
          </View>
        )
      }

      case 'hr':
        return <View key={key} style={{ height: 1, backgroundColor: palette.border, marginVertical: 4 }} />

      case 'html': {
        const safe = sanitizeRawHtmlFragment((token as Tokens.HTML).raw)
        if (!safe) return null
        return (
          <Text key={key} style={{ color: palette.textSecondary, fontSize: baseSize, lineHeight: baseLine }}>
            {safe}
          </Text>
        )
      }

      default:
        return null
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {tokens.map((token, idx) => renderBlock(token, `mblk-${idx}`))}
      {captions.length > 0 ? (
        <View style={[styles.captionWrap, { borderTopColor: palette.border }]}>
          {captions.map((cap, idx) => (
            <Text key={`mcap-${idx}`} style={{ color: palette.textMuted, fontSize: 11, lineHeight: 15 }}>
              {cap}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  callout: {
    borderLeftWidth: 3,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  listWrap: {
    gap: 5,
    paddingLeft: 4,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  listMarker: {
    fontWeight: '700',
    minWidth: 14,
  },
  tableWrap: {
    borderWidth: 1,
    borderRadius: 10,
  },
  tableRow: {
    flexDirection: 'row',
  },
  tableCell: {
    minWidth: 96,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  codeBlock: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  captionWrap: {
    borderTopWidth: 1,
    paddingTop: 6,
    marginTop: 2,
  },
})
