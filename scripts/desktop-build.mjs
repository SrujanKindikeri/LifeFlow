import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const rootDir = process.cwd()
const mode = process.argv[2] ?? 'dist'

execSync('node scripts/prepare-desktop.mjs', { cwd: rootDir, stdio: 'inherit' })

const args = ['electron-builder', '--config', 'electron-builder.yml', '--win']
if (mode === 'dir') {
  args.push('--dir')
} else if (mode === 'release') {
  args.push('--publish', 'always')
} else {
  args.push('--publish', 'never')
}

const localElectronExe = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe')
if (fs.existsSync(localElectronExe)) {
  args.push('--config.electronDist=node_modules/electron/dist')
}

const env = { ...process.env }
const localAppData = process.env.LOCALAPPDATA
if (localAppData) {
  const nsisManual = path.join(localAppData, 'electron-builder', 'Cache', 'nsis-3.0.4.1-manual')
  const resManual = path.join(localAppData, 'electron-builder', 'Cache', 'nsis-resources-3.4.1-manual')
  if (!env.ELECTRON_BUILDER_NSIS_DIR && fs.existsSync(path.join(nsisManual, 'Bin', 'makensis.exe'))) {
    env.ELECTRON_BUILDER_NSIS_DIR = nsisManual
  }
  if (!env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR && fs.existsSync(path.join(resManual, 'plugins'))) {
    env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR = resManual
  }
}

if (!env.NODE_OPTIONS?.includes('--dns-result-order')) {
  env.NODE_OPTIONS = [env.NODE_OPTIONS, '--dns-result-order=ipv4first'].filter(Boolean).join(' ')
}

execSync(`npx ${args.join(' ')}`, { cwd: rootDir, env, stdio: 'inherit' })
