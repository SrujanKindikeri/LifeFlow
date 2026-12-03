import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const STRIPPED_ENV_KEYS = [
  'MONGODB_URI',
  'SESSION_SECRET',
  'ADMIN_SESSION_SECRET',
  'SMTP_PASSWORD',
  'SMTP_USER',
  'CRON_SECRET',
  'ENCRYPTION_KEY',
  'NEXT_PUBLIC_ADMIN_SECRET',
]

export interface StandaloneServerHandle {
  port: number
  uiUrl: string
  uiOrigin: string
  standaloneDir: string
  stop: () => Promise<void>
}

export function findStandaloneDir(): string | null {
  const candidates = [
    path.join(process.resourcesPath ?? '', 'standalone'),
    path.join(__dirname, '..', 'standalone'),
    path.join(__dirname, '..', '..', '.next', 'standalone'),
  ]

  for (const candidate of candidates) {
    if (!candidate) continue
    const serverJs = path.join(candidate, 'server.js')
    if (fs.existsSync(serverJs)) {
      return candidate
    }
  }

  return null
}

const PREFERRED_UI_PORTS = [43921, 43922, 43923, 0]

async function tryListenOnPort(port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', () => resolve(null))
    srv.listen(port, '127.0.0.1', () => {
      const addr = srv.address()
      const bound = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(bound || null))
    })
  })
}

async function allocateFreeLoopbackPort(): Promise<number> {
  for (const candidate of PREFERRED_UI_PORTS) {
    const port = await tryListenOnPort(candidate)
    if (port) return port
  }
  throw new Error('Unable to bind a loopback port for LifeFlow Desktop UI.')
}

function buildSanitizedChildEnv(params: {
  port: number
  bridgeUrl: string
  bridgeToken: string
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of STRIPPED_ENV_KEYS) {
    delete env[key]
  }
  return {
    ...env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(params.port),
    HOSTNAME: '127.0.0.1',
    NEXT_TELEMETRY_DISABLED: '1',
    LIFEFLOW_DESKTOP_SHELL: '1',
    LIFEFLOW_BRIDGE_URL: params.bridgeUrl,
    LIFEFLOW_BRIDGE_TOKEN: params.bridgeToken,
  }
}

async function waitForServerReady(baseUrl: string, child: ChildProcess, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let childExited = false
  let exitCode: number | null = null

  child.once('exit', (code) => {
    childExited = true
    exitCode = code
  })

  while (Date.now() < deadline) {
    if (childExited) {
      throw new Error(`Local LifeFlow UI server exited unexpectedly (code ${exitCode}).`)
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(15_000),
      })
      if (res.ok) return
    } catch {
      // Wait for boot / first-request cold initialization
    }
    await new Promise((r) => setTimeout(r, 300))
  }

  throw new Error('Timed out waiting for local LifeFlow standalone server to become ready.')
}

export async function startStandaloneNextServer(params: {
  bridgeUrl: string
  bridgeToken: string
  nodeExecutable?: string
  standaloneDir?: string
  preferredPort?: number
}): Promise<StandaloneServerHandle> {
  const standaloneDir = params.standaloneDir ?? findStandaloneDir()
  if (!standaloneDir) {
    throw new Error('Bundled Next.js standalone UI directory was not found.')
  }

  const serverJsPath = path.join(standaloneDir, 'server.js')
  if (!fs.existsSync(serverJsPath)) {
    throw new Error(`Missing standalone entrypoint: ${serverJsPath}`)
  }

  const port = params.preferredPort ?? (await allocateFreeLoopbackPort())
  const execPath = params.nodeExecutable ?? process.execPath

  const child = spawn(execPath, [serverJsPath], {
    cwd: standaloneDir,
    env: buildSanitizedChildEnv({
      port,
      bridgeUrl: params.bridgeUrl,
      bridgeToken: params.bridgeToken,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  child.stderr?.on('data', (chunk: Buffer) => {
    const line = chunk.toString('utf8').trim()
    if (line) {
      console.warn('[LifeFlow Local UI]', line)
    }
  })

  const uiOrigin = `http://127.0.0.1:${port}`
  await waitForServerReady(uiOrigin, child)

  return {
    port,
    uiUrl: uiOrigin,
    uiOrigin,
    standaloneDir,
    stop: async () => {
      if (child.killed || child.exitCode !== null) return
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            // Ignore
          }
          resolve()
        }, 3_000)

        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })

        try {
          child.kill('SIGTERM')
        } catch {
          clearTimeout(timer)
          resolve()
        }
      })
    },
  }
}
