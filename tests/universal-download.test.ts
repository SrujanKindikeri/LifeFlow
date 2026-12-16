import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  detectDownloadPlatform,
  getLatestUniversalRelease,
  isTrustedGitHubReleaseAssetUrl,
  resetDesktopReleaseCacheForTests,
} from '@/lib/desktopRelease'
import { buildVerificationEmail, getUniversalDownloadUrl } from '@/lib/auth/email-templates'
import { POST as trackPost } from '@/app/api/download/track/route'

describe('Smart Universal Download Link & Email Integration', () => {
  afterEach(() => {
    resetDesktopReleaseCacheForTests()
    vi.restoreAllMocks()
  })

  it('detects Android, Windows, iPhone Safari, Desktop Firefox, and unsupported UAs accurately', () => {
    // Android Chrome
    expect(
      detectDownloadPlatform(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      ),
    ).toEqual({ platform: 'android', label: 'Android Device', supportedNative: true })

    // Windows Chrome
    expect(
      detectDownloadPlatform(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ),
    ).toEqual({ platform: 'windows', label: 'Windows PC', supportedNative: true })

    // Windows Edge
    expect(
      detectDownloadPlatform(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      ),
    ).toEqual({ platform: 'windows', label: 'Windows PC', supportedNative: true })

    // Desktop Firefox (Linux / macOS)
    expect(
      detectDownloadPlatform('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toEqual({ platform: 'website', label: 'Linux', supportedNative: false })

    // iPhone Safari
    expect(
      detectDownloadPlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ platform: 'website', label: 'iPhone / iPad', supportedNative: false })

    // Unsupported / empty
    expect(detectDownloadPlatform('')).toEqual({
      platform: 'website',
      label: 'Web Device',
      supportedNative: false,
    })
  })

  it('validates only trusted HTTPS GitHub Release asset URLs', () => {
    expect(
      isTrustedGitHubReleaseAssetUrl(
        'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.3.1/LifeFlow-Setup.exe',
      ),
    ).toBe(true)
    expect(
      isTrustedGitHubReleaseAssetUrl(
        'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.3.1/LifeFlow-v0.3.1-release.apk',
      ),
    ).toBe(true)

    // Rejects HTTP, untrusted hosts, and GitHub Actions temporary artifacts
    expect(
      isTrustedGitHubReleaseAssetUrl(
        'http://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.3.1/LifeFlow-Setup.exe',
      ),
    ).toBe(false)
    expect(
      isTrustedGitHubReleaseAssetUrl('https://evil.example/LifeFlow-Setup.exe'),
    ).toBe(false)
    expect(
      isTrustedGitHubReleaseAssetUrl(
        'https://github.com/SrujanKindikeri/LifeFlow/actions/runs/12345/artifacts/67890',
      ),
    ).toBe(false)
  })

  it('resolves verified Windows EXE & Android APK assets and marks missing assets unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tag_name: 'v0.3.1',
          published_at: '2026-12-16T16:21:00Z',
          html_url: 'https://github.com/SrujanKindikeri/LifeFlow/releases/tag/v0.3.1',
          assets: [
            {
              name: 'LifeFlow-Setup.exe',
              size: 139624197,
              browser_download_url:
                'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.3.1/LifeFlow-Setup.exe',
            },
            {
              name: 'LifeFlow-v0.3.1-release.apk',
              size: 65073694,
              browser_download_url:
                'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.3.1/LifeFlow-v0.3.1-release.apk',
            },
          ],
        }),
        { status: 200 },
      ),
    )

    const release = await getLatestUniversalRelease(true)
    expect(release.version).toBe('0.3.1')
    expect(release.windows.available).toBe(true)
    expect(release.windows.downloadUrl).toContain('LifeFlow-Setup.exe')
    expect(release.android.available).toBe(true)
    expect(release.android.downloadUrl).toContain('LifeFlow-v0.3.1-release.apk')

    // When GitHub API fails, assets must be marked unavailable
    resetDesktopReleaseCacheForTests()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Error', { status: 503 }))
    const unavailable = await getLatestUniversalRelease(true)
    expect(unavailable.windows.available).toBe(false)
    expect(unavailable.windows.downloadUrl).toBeNull()
    expect(unavailable.android.available).toBe(false)
    expect(unavailable.android.downloadUrl).toBeNull()
  })

  it('validates download tracking endpoint without accepting invalid platforms', async () => {
    const okRes = await trackPost(
      new NextRequest('http://localhost/api/download/track', {
        method: 'POST',
        body: JSON.stringify({ platform: 'android', version: '0.3.1' }),
      }),
    )
    expect(okRes.status).toBe(200)

    const badRes = await trackPost(
      new NextRequest('http://localhost/api/download/track', {
        method: 'POST',
        body: JSON.stringify({ platform: 'evil-redirect' }),
      }),
    )
    expect(badRes.status).toBe(400)
  })

  it('includes a single Download LifeFlow button in emails pointing to /download without JS', () => {
    const url = getUniversalDownloadUrl()
    expect(url).toMatch(/\/download$/)

    const email = buildVerificationEmail({
      toName: 'Srujan',
      verificationUrl: 'https://lifeflow.app/verify-email?token=abc',
      expiryMinutes: 8,
    })
    expect(email.html).toContain('Download LifeFlow')
    expect(email.html).toContain(url)
    expect(email.html.toLowerCase()).not.toContain('<script')
  })
})
