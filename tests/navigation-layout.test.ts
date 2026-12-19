import { describe, expect, it, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

function collectPageFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectPageFiles(full))
    } else if (entry.isFile() && entry.name === 'page.tsx') {
      files.push(full)
    }
  }
  return files
}

describe('App Navigation, Suspense Fallbacks, Error Boundary & Footer Layout', () => {
  it('every <Suspense> under app/app/ provides an explicit fallback prop (no blank-page suspensions)', () => {
    const appDir = path.join(process.cwd(), 'app', 'app')
    const pageFiles = collectPageFiles(appDir)
    expect(pageFiles.length).toBeGreaterThan(15)

    for (const file of pageFiles) {
      const content = fs.readFileSync(file, 'utf8')
      const bareSuspense = /<Suspense(?:\s*>|\s+[^f>][^>]*>)/g
      const matches = content.match(bareSuspense) ?? []
      for (const m of matches) {
        expect(m, `${file} has <Suspense> without fallback`).toContain('fallback=')
      }
    }
  })

  it('provides app/app/error.tsx with Retry and app/app/loading.tsx', () => {
    const errorFile = path.join(process.cwd(), 'app', 'app', 'error.tsx')
    const loadingFile = path.join(process.cwd(), 'app', 'app', 'loading.tsx')
    expect(fs.existsSync(errorFile)).toBe(true)
    expect(fs.existsSync(loadingFile)).toBe(true)

    const errorSrc = fs.readFileSync(errorFile, 'utf8')
    expect(errorSrc).toContain('reset')
    expect(errorSrc).toContain('Retry')
  })

  it('pins LegalFooter to the bottom of a flex-col <main> in app/app/layout.tsx', () => {
    const layoutPath = path.join(process.cwd(), 'app', 'app', 'layout.tsx')
    const layoutSrc = fs.readFileSync(layoutPath, 'utf8')
    expect(layoutSrc).toContain('flex-1 flex flex-col')
    expect(layoutSrc).toContain('<LegalFooter className="mt-auto')
  })

  it('coalesces concurrent /api/auth/me calls and never caches 401 responses', async () => {
    const { fetchAuthMeOnce, invalidateAuthMeCache } = await import('@/lib/auth/clientMeCache')
    invalidateAuthMeCache()

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ user: { _id: 'u1', name: 'Alice' } }),
    })
    vi.stubGlobal('fetch', mockFetch)

    const [a, b, c] = await Promise.all([
      fetchAuthMeOnce(),
      fetchAuthMeOnce(),
      fetchAuthMeOnce(),
    ])
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(a.data?.user?._id).toBe('u1')
    expect(b.data?.user?._id).toBe('u1')
    expect(c.data?.user?._id).toBe('u1')

    invalidateAuthMeCache()
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Unauthorized' }),
    })
    const unauth = await fetchAuthMeOnce()
    expect(unauth.status).toBe(401)
    expect(unauth.data).toBeNull()

    // Subsequent call after 401 must re-fetch (not cached)
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ user: { _id: 'u1', name: 'Alice' } }),
    })
    const recovered = await fetchAuthMeOnce()
    expect(recovered.status).toBe(200)
    expect(mockFetch).toHaveBeenCalledTimes(3)

    vi.unstubAllGlobals()
  })
})
