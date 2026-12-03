/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const path = require('node:path')

function scrubSecrets(dir) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      scrubSecrets(full)
      continue
    }
    if (entry.name.startsWith('.env') || entry.name.endsWith('.pem')) {
      fs.rmSync(full, { force: true })
    }
  }
}

exports.default = async function afterPack(context) {
  const projectDir = context.packager.projectDir
  const srcNodeModules = path.join(projectDir, 'desktop', 'standalone', 'node_modules')
  const destStandalone = path.join(context.appOutDir, 'resources', 'standalone')
  const destNodeModules = path.join(destStandalone, 'node_modules')

  if (!fs.existsSync(srcNodeModules)) {
    throw new Error(`Missing staged standalone node_modules at ${srcNodeModules}`)
  }

  fs.mkdirSync(destStandalone, { recursive: true })
  fs.rmSync(destNodeModules, { recursive: true, force: true })
  fs.cpSync(srcNodeModules, destNodeModules, { recursive: true, dereference: true })
  scrubSecrets(destStandalone)

  if (!fs.existsSync(path.join(destNodeModules, 'next', 'package.json'))) {
    throw new Error('Packaged desktop standalone node_modules is missing Next.js runtime.')
  }

  console.log('[desktop:afterPack] Bundled standalone runtime node_modules safely (secrets scrubbed)')
}
