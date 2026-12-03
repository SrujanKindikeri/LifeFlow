import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const rootDir = process.cwd()
const desktopDir = path.join(rootDir, 'desktop')
const assetsDir = path.join(desktopDir, 'assets')
const standaloneStageDir = path.join(desktopDir, 'standalone')

const DEFAULT_LOCAL_APP_URL = 'http://localhost:3000'
const DEFAULT_PRODUCTION_APP_URL = 'http://52.65.104.110'

function isLoopbackHost(hostname) {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '0.0.0.0'
  )
}

function readPublicAppUrlFromEnvLocal() {
  const envLocalPath = path.join(rootDir, '.env.local')
  if (!fs.existsSync(envLocalPath)) return ''

  const lines = fs.readFileSync(envLocalPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = /^NEXT_PUBLIC_APP_URL\s*=\s*(.+)$/.exec(trimmed)
    if (match) {
      return match[1].trim().replace(/^["']|["']$/g, '')
    }
  }
  return ''
}

function resolveTargetAppUrl() {
  const isDevMode = process.env.LIFEFLOW_DESKTOP_ENV === 'development'
  const allowLocalhost = process.env.LIFEFLOW_ALLOW_LOCALHOST === '1'

  const raw = isDevMode
    ? process.env.LIFEFLOW_DESKTOP_URL?.trim() ||
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      readPublicAppUrlFromEnvLocal() ||
      DEFAULT_LOCAL_APP_URL
    : process.env.LIFEFLOW_DESKTOP_URL?.trim() ||
      process.env.LIFEFLOW_PRODUCTION_URL?.trim() ||
      DEFAULT_PRODUCTION_APP_URL

  const parsed = new URL(raw)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid LifeFlow Desktop URL scheme: ${parsed.protocol}`)
  }

  if (!isDevMode && !allowLocalhost && isLoopbackHost(parsed.hostname)) {
    throw new Error(
      `Refusing to build production desktop package with loopback URL "${parsed.origin}". ` +
        `Set LIFEFLOW_DESKTOP_URL to your production server (default ${DEFAULT_PRODUCTION_APP_URL}) ` +
        `or pass LIFEFLOW_ALLOW_LOCALHOST=1 for intentional local testing.`,
    )
  }

  return parsed.toString().replace(/\/$/, '')
}

function ensureDesktopIcons() {
  fs.mkdirSync(assetsDir, { recursive: true })
  const faviconPath = path.join(rootDir, 'app', 'favicon.ico')
  const icoOut = path.join(assetsDir, 'icon.ico')
  const pngOut = path.join(assetsDir, 'icon.png')

  if (fs.existsSync(faviconPath)) {
    const icoBuf = fs.readFileSync(faviconPath)
    if (!fs.existsSync(icoOut)) {
      fs.writeFileSync(icoOut, icoBuf)
    }
    if (!fs.existsSync(pngOut)) {
      const count = icoBuf.readUInt16LE(4)
      if (count >= 4) {
        const off = 6 + 3 * 16
        const size = icoBuf.readUInt32LE(off + 8)
        const offset = icoBuf.readUInt32LE(off + 12)
        fs.writeFileSync(pngOut, icoBuf.subarray(offset, offset + size))
      }
    }
  }
}

function syncVersionFromRootPackage() {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
  const desktopPkgPath = path.join(desktopDir, 'package.json')
  const desktopPkg = JSON.parse(fs.readFileSync(desktopPkgPath, 'utf8'))
  if (desktopPkg.version !== rootPkg.version) {
    desktopPkg.version = rootPkg.version
    fs.writeFileSync(desktopPkgPath, JSON.stringify(desktopPkg, null, 2) + '\n', 'utf8')
  }
}

function scrubForbiddenFiles(dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      scrubForbiddenFiles(full)
      continue
    }
    if (
      entry.name.startsWith('.env') ||
      entry.name.endsWith('.pem') ||
      entry.name === 'lifeflow-vault.key' ||
      entry.name.endsWith('.db')
    ) {
      fs.rmSync(full, { force: true })
    }
  }
}

function verifyNoSecretsInStandalone(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      verifyNoSecretsInStandalone(full)
      continue
    }
    if (entry.name.startsWith('.env') || entry.name.endsWith('.pem')) {
      throw new Error(`Security failure: secret file leaked into desktop standalone: ${full}`)
    }
  }
}

function stageStandaloneNextApp() {
  const nextStandalone = path.join(rootDir, '.next', 'standalone')
  const nextStatic = path.join(rootDir, '.next', 'static')
  const publicDir = path.join(rootDir, 'public')

  if (process.env.LIFEFLOW_SKIP_NEXT_BUILD !== '1') {
    console.log('[desktop:prepare] Building Next.js standalone production bundle...')
    execSync('npm run build', { cwd: rootDir, stdio: 'inherit' })
  }

  if (!fs.existsSync(path.join(nextStandalone, 'server.js'))) {
    throw new Error('Missing .next/standalone/server.js — run npm run build first.')
  }

  fs.rmSync(standaloneStageDir, { recursive: true, force: true })
  fs.mkdirSync(standaloneStageDir, { recursive: true })

  fs.cpSync(nextStandalone, standaloneStageDir, { recursive: true })

  if (fs.existsSync(nextStatic)) {
    fs.mkdirSync(path.join(standaloneStageDir, '.next'), { recursive: true })
    fs.cpSync(nextStatic, path.join(standaloneStageDir, '.next', 'static'), {
      recursive: true,
    })
  }

  if (fs.existsSync(publicDir)) {
    fs.cpSync(publicDir, path.join(standaloneStageDir, 'public'), {
      recursive: true,
    })
  }

  scrubForbiddenFiles(standaloneStageDir)
  verifyNoSecretsInStandalone(standaloneStageDir)
  console.log('[desktop:prepare] Staged Next.js standalone runtime into desktop/standalone (secrets scrubbed)')
}

function main() {
  const appUrl = resolveTargetAppUrl()
  ensureDesktopIcons()
  syncVersionFromRootPackage()

  const buildConfigPath = path.join(desktopDir, 'build-config.json')
  const buildConfig = {
    appUrl,
    githubOwner: 'SrujanKindikeri',
    githubRepo: 'LifeFlow',
    generatedAt: new Date().toISOString(),
  }
  fs.writeFileSync(buildConfigPath, JSON.stringify(buildConfig, null, 2) + '\n', 'utf8')
  console.log(`[desktop:prepare] Target URL: ${appUrl}`)

  execSync('npx tsc -p desktop/tsconfig.json', { cwd: rootDir, stdio: 'inherit' })
  console.log('[desktop:prepare] Compiled desktop/tsconfig.json')

  stageStandaloneNextApp()
}

main()
