/**
 * next.config.ts — Next.js configuration for LifeFlow
 *
 * Designed for deployment on:
 *   - AWS EC2 (standalone output + Docker)
 *   - Azure VM (standalone output + Docker — same image as AWS EC2)
 *   - Any Docker host / VPS
 *   - Local development (npm run dev)
 *
 * output: 'standalone' produces a self-contained build in .next/standalone
 * that includes only the required Node.js files — no node_modules copy needed.
 * The Docker image copies this directory and runs node server.js directly.
 *
 * The SAME Docker image runs identically on AWS EC2, Azure VM, or any
 * Docker-capable host. There are no cloud-specific runtime dependencies.
 */

import type { NextConfig } from 'next'

// ─── Security headers ─────────────────────────────────────────────────────────

const securityHeaders = [
  // Prevent MIME-type sniffing
  {
    key:   'X-Content-Type-Options',
    value: 'nosniff',
  },
  // Block the site from being embedded in iframes (clickjacking protection)
  {
    key:   'X-Frame-Options',
    value: 'SAMEORIGIN',
  },
  // Control referrer information sent to other sites
  {
    key:   'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  // Allow camera & microphone on same-origin for Entertainment Watch Together voice/video
  {
    key:   'Permissions-Policy',
    value: 'camera=(self), microphone=(self), geolocation=(), payment=()',
  },
  // Force HTTPS in production (HSTS)
  // max-age=31536000 = 1 year; includeSubDomains covers all subdomains
  // NOTE: Only sent when NEXT_PUBLIC_APP_URL starts with https:// so that
  // HTTP-only EC2/Azure test deployments (http://IP:3000) are NOT affected.
  // Sending HSTS over HTTP is meaningless and can confuse some clients.
  ...(process.env.NODE_ENV === 'production' &&
      process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://')
    ? [
        {
          key:   'Strict-Transport-Security',
          value: 'max-age=31536000; includeSubDomains',
        },
      ]
    : []),
  // Content-Security-Policy
  // Tailored to LifeFlow: allows self, Next.js inline scripts, and recharts SVGs.
  // Tighten nonces or hash-based CSP once the app is stable.
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // Next.js dev HMR needs 'unsafe-eval'; omit it in production builds.
      process.env.NODE_ENV === 'production'
        ? "script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com"
        : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com https://s.ytimg.com",
      "style-src 'self' 'unsafe-inline'",
      // Images: self + https + data URIs (for inline SVGs / recharts / movie posters)
      "img-src 'self' https: data: blob:",
      // Media: self + https + localhost loopback (Electron local movie streaming) + blob/data
      "media-src 'self' https: http://127.0.0.1:* http://localhost:* blob: data:",
      // Fonts served from same origin
      "font-src 'self'",
      // API & WebRTC/LiveKit SFU calls: self + Google Vision + HTTPS/WSS SFU endpoints
      "connect-src 'self' https://vision.googleapis.com https: wss:",
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "object-src 'none'",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      // Allow our own service worker bundle (Next.js webpack worker chunk)
      "worker-src 'self' blob:",
    ].join('; '),
  },
]

const nextConfig: NextConfig = {
  // ─── Output mode ───────────────────────────────────────────────────────────
  //
  // 'standalone' creates .next/standalone — a minimal self-contained Node.js
  // server that can run without node_modules. Used by the Docker image on
  // both AWS EC2 and Azure VM deployments.
  output: 'standalone',

  // ─── Security headers ───────────────────────────────────────────────────────
  async headers() {
    return [
      {
        // Apply security headers to all routes
        source: '/(.*)',
        headers: securityHeaders,
      },
      ...(process.env.NODE_ENV !== 'production'
        ? [
            {
              // Prevent browsers from caching dev HTML/RSC responses that reference
              // ephemeral Turbopack dev chunk hashes across restarts.
              source: '/((?!_next/static|_next/image|favicon.ico).*)',
              headers: [{ key: 'Cache-Control', value: 'no-store, must-revalidate' }],
            },
          ]
        : []),
    ]
  },

  // ─── Redirects ──────────────────────────────────────────────────────────────
  async redirects() {
    return [
      { source: '/app/bills', destination: '/app/dashboard', permanent: false },
    ]
  },

  // ─── Server external packages ───────────────────────────────────────────────
  // Packages that should NOT be bundled by webpack — they use native bindings
  // or are too large to bundle efficiently.
  serverExternalPackages: [
    'mongoose',
    'tesseract.js',
    '@aws-sdk/client-s3',
    '@aws-sdk/s3-request-presigner',
    '@azure/storage-blob',
    '@azure/identity',
    'nodemailer',
    'resend',
    '@sendgrid/mail',
    'web-push',
  ],

  // ─── Image optimization ─────────────────────────────────────────────────────
  images: {
    // No external image domains needed — all images are user-uploaded and
    // served through /api/expenses/proof/[fileId] (not next/image)
    remotePatterns: [],
  },

}

export default nextConfig
