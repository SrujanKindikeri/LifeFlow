import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

describe('LifeFlow Admin Command Center — Responsive Design & Drawer Regression', () => {
  it('AdminSidebar supports drawer rendering without hidden-only lock and 44px touch targets', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'components/admin/AdminSidebar.tsx'),
      'utf8',
    )
    expect(src).toContain('isDrawer')
    expect(src).toContain("isDrawer ? 'flex flex-col p-2.5 h-full w-full' : 'hidden lg:flex flex-col p-3'")
    expect(src).toContain('onNavigate?.()')
    expect(src).toContain('min-h-[44px]')
  })

  it('AdminHeader renders mobile drawer with Escape, outside-tap, body scroll lock, and 44px menu button', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'components/admin/AdminHeader.tsx'),
      'utf8',
    )
    expect(src).toContain('isDrawer')
    expect(src).toContain('document.body.style.overflow')
    expect(src).toContain("e.key === 'Escape'")
    expect(src).toContain('setMobileNavOpen(false)')
    expect(src).toContain('min-w-[44px] min-h-[44px]')
    expect(src).toContain('max-w-[85vw]')
  })

  it('AdminLayout uses responsive sidebar offset, overflow-x-hidden, and safe DB consent check', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'app/admin/layout.tsx'),
      'utf8',
    )
    expect(src).toContain('overflow-x-hidden')
    expect(src).toContain('lg:pl-[var(--admin-sidebar-width,240px)]')
    expect(src).toContain('consent check skipped on transient DB error')
    expect(src).not.toContain('<style>')
  })

  it('ReleasesClient stacks form fields cleanly on mobile and tablet without fixed overflow', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'app/admin/releases/ReleasesClient.tsx'),
      'utf8',
    )
    expect(src).toContain('grid-cols-1 sm:grid-cols-2 lg:grid-cols-5')
    expect(src).toContain('flex-col sm:flex-row gap-2')
    expect(src).toContain('w-full sm:w-36')
  })
})
