import { spawn } from 'node:child_process'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const rootDir = process.cwd()

execSync('node scripts/prepare-desktop.mjs', { cwd: rootDir, stdio: 'inherit' })

const buildConfigPath = path.join(rootDir, 'desktop', 'build-config.json')
const buildConfig = JSON.parse(fs.readFileSync(buildConfigPath, 'utf8'))
const targetUrl = process.env.LIFEFLOW_DESKTOP_URL?.trim() || buildConfig.appUrl

console.log(`[desktop:dev] Launching Electron against ${targetUrl}`)

const electronBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron',
)

const child = spawn(electronBin, ['desktop'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    LIFEFLOW_DESKTOP_URL: targetUrl,
  },
})

child.on('exit', (code) => {
  process.exit(code ?? 0)
})
