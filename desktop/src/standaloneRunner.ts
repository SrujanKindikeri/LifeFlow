import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

export interface StandaloneServerHandle {
  port: number
  hostname: string
  uiUrl: string
  uiOrigin: string
  standaloneDir: string
  attachedExisting: boolean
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

async function tryListenOnPort(port: number, hostname = '127.0.0.1'): Promise<number | null> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', () => resolve(null))
    srv.listen(port, hostname, () => {
      const addr = srv.address()
      const bound = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(bound || null))
    })
  })
}

export async function allocateFreePort(preferredPort = 43921, hostname = '127.0.0.1'): Promise<number> {
  const candidates = [preferredPort, 43921, 43922, 43923, 0]
  for (const candidate of candidates) {
    if (candidate < 0) continue
    const port = await tryListenOnPort(candidate, hostname)
    if (port) return port
  }
  throw new Error('Unable to bind a local port for LifeFlow Desktop backend.')
}

export async function checkBackendHealth(baseUrl: string, timeoutMs = 2_000): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    })
    return res.ok || res.status === 503
  } catch {
    return false
  }
}

function buildBackendChildEnv(params: {
  port: number
  hostname: string
  lanModeEnabled: boolean
  bridgeUrl: string
  bridgeToken: string
  controlUrl?: string
  controlToken?: string
  logsDir?: string
  runtimeEnv?: Record<string, string>
}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...(params.runtimeEnv ?? {}),
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(params.port),
    HOSTNAME: params.hostname,
    NEXT_TELEMETRY_DISABLED: '1',
    LIFEFLOW_LOCAL_BACKEND: '1',
    LIFEFLOW_LAN_MODE: params.lanModeEnabled ? '1' : '0',
    LIFEFLOW_BRIDGE_URL: params.bridgeUrl,
    LIFEFLOW_BRIDGE_TOKEN: params.bridgeToken,
    ...(params.controlUrl ? { LIFEFLOW_DESKTOP_CONTROL_URL: params.controlUrl } : {}),
    ...(params.controlToken ? { LIFEFLOW_DESKTOP_CONTROL_TOKEN: params.controlToken } : {}),
    ...(params.logsDir ? { LIFEFLOW_LOG_DIR: params.logsDir } : {}),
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
      throw new Error(`Local LifeFlow backend exited unexpectedly (code ${exitCode}).`)
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
      })
      // 200 (healthy) or 503 (server booted, DB reconnecting) both prove the Next backend is listening
      if (res.ok || res.status === 503) return
    } catch {
      // Wait for boot / cold initialization
    }
    await new Promise((r) => setTimeout(r, 300))
  }

  throw new Error('Timed out waiting for local LifeFlow backend server to become ready.')
}

export async function startStandaloneNextServer(params: {
  bridgeUrl: string
  bridgeToken: string
  nodeExecutable?: string
  standaloneDir?: string
  preferredPort?: number
  lanModeEnabled?: boolean
  controlUrl?: string
  controlToken?: string
  logsDir?: string
  runtimeEnv?: Record<string, string>
  onUnexpectedExit?: (code: number | null) => void
}): Promise<StandaloneServerHandle> {
  const standaloneDir = params.standaloneDir ?? findStandaloneDir()
  if (!standaloneDir) {
    throw new Error('Bundled Next.js standalone backend directory was not found.')
  }

  const serverJsPath = path.join(standaloneDir, 'server.js')
  if (!fs.existsSync(serverJsPath)) {
    throw new Error(`Missing standalone entrypoint: ${serverJsPath}`)
  }

  const lanModeEnabled = Boolean(params.lanModeEnabled)
  const hostname = lanModeEnabled ? '0.0.0.0' : '127.0.0.1'
  const requestedPort = params.preferredPort ?? 43921

  // Check if a LifeFlow local backend is already running on the requested port
  const existingUrl = `http://127.0.0.1:${requestedPort}`
  if (await checkBackendHealth(existingUrl, 1_500)) {
    return {
      port: requestedPort,
      hostname,
      uiUrl: existingUrl,
      uiOrigin: existingUrl,
      standaloneDir,
      attachedExisting: true,
      stop: async () => {
        // Do not kill an externally attached backend instance
      },
    }
  }

  const port = await allocateFreePort(requestedPort, hostname)
  const execPath = params.nodeExecutable ?? process.execPath

  let logStream: fs.WriteStream | null = null
  if (params.logsDir) {
    try {
      fs.mkdirSync(params.logsDir, { recursive: true })
      logStream = fs.createWriteStream(path.join(params.logsDir, 'backend.log'), { flags: 'a' })
    } catch {
      // Ignore log file errors
    }
  }

  const child = spawn(execPath, [serverJsPath], {
    cwd: standaloneDir,
    env: buildBackendChildEnv({
      port,
      hostname,
      lanModeEnabled,
      bridgeUrl: params.bridgeUrl,
      bridgeToken: params.bridgeToken,
      controlUrl: params.controlUrl,
      controlToken: params.controlToken,
      logsDir: params.logsDir,
      runtimeEnv: params.runtimeEnv,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  let intentionalStop = false

  child.stdout?.on('data', (chunk: Buffer) => {
    logStream?.write(chunk)
  })

  child.stderr?.on('data', (chunk: Buffer) => {
    logStream?.write(chunk)
    const line = chunk.toString('utf8').trim()
    if (line) {
      console.warn('[LifeFlow Local Backend]', line)
    }
  })

  child.on('exit', (code) => {
    logStream?.end()
    if (!intentionalStop && params.onUnexpectedExit) {
      params.onUnexpectedExit(code)
    }
  })

  const uiOrigin = `http://127.0.0.1:${port}`
  await waitForServerReady(uiOrigin, child)

  return {
    port,
    hostname,
    uiUrl: uiOrigin,
    uiOrigin,
    standaloneDir,
    attachedExisting: false,
    stop: async () => {
      intentionalStop = true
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
