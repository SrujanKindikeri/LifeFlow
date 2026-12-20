import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

describe('LifeFlow AI — Mobile Circular Floating Assistant', () => {
  it('renders a 58px circular Liquid Glass button on mobile/tablet and preserves desktop pill in FloatingAssistantShell', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'components/ai/FloatingAssistantShell.tsx'),
      'utf8',
    )
    expect(src).toContain('lf-ai-launcher more-sheet-hide-fab')
    expect(src).toContain('w-[58px] h-[58px]')
    expect(src).toContain('aria-label="Open LifeFlow AI"')
    expect(src).toContain('<span className="hidden lg:inline">LifeFlow AI</span>')
    expect(src).toContain('backdropFilter')
  })

  it('keeps circular launcher, dvh keyboard-safe panel, and safe-area insets in FloatingAssistant', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'components/ai/FloatingAssistant.tsx'),
      'utf8',
    )
    expect(src).toContain('w-[58px] h-[58px]')
    expect(src).toContain('aria-label="Open LifeFlow AI"')
    expect(src).toContain('hidden lg:inline')
    expect(src).toContain('100dvh')
    expect(src).toContain('env(safe-area-inset-bottom)')
  })

  it('positions .lf-ai-launcher cleanly 14px above --bottomnav-total-height on mobile', () => {
    const css = fs.readFileSync(path.join(ROOT, 'app/globals.css'), 'utf8')
    expect(css).toContain('bottom: calc(var(--bottomnav-total-height, 56px) + 14px);')
    expect(css).not.toContain('bottom: calc(var(--bottomnav-total-height, 56px) + 74px);')
  })
})
