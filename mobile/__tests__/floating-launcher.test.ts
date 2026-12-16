import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAppRouteTarget } from '../src/navigation/routeMapper'

describe('LifeFlow Android — Floating Quick Actions Launcher', () => {
  it('maps /floating-launcher and /app/settings/floating-launcher routes cleanly', () => {
    expect(parseAppRouteTarget('/floating-launcher')).toEqual({ rootScreen: 'FloatingLauncher' })
    expect(parseAppRouteTarget('/app/settings/floating-launcher')).toEqual({
      rootScreen: 'FloatingLauncher',
    })
  })

  it('declares required Android overlay, foreground service, and boot receiver in manifest without accessibility service', () => {
    const manifest = fs.readFileSync(
      path.join(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    )
    expect(manifest).toContain('android.permission.SYSTEM_ALERT_WINDOW')
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE')
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_SPECIAL_USE')
    expect(manifest).toContain('FloatingLauncherService')
    expect(manifest).toContain('FloatingLauncherBootReceiver')
    expect(manifest).not.toContain('BIND_ACCESSIBILITY_SERVICE')
  })

  it('implements native Kotlin FloatingLauncherService, Prefs, Module, and BootReceiver', () => {
    const modulesDir = path.join(
      process.cwd(),
      'android',
      'app',
      'src',
      'main',
      'java',
      'com',
      'lifeflow',
      'app',
      'modules',
    )
    const serviceSrc = fs.readFileSync(path.join(modulesDir, 'FloatingLauncherService.kt'), 'utf8')
    expect(serviceSrc).toContain('TYPE_APPLICATION_OVERLAY')
    expect(serviceSrc).toContain('startForeground')
    expect(serviceSrc).toContain('/api/notes')
    expect(serviceSrc).toContain('/api/tasks')
    expect(serviceSrc).toContain('/api/habits/log')
    expect(serviceSrc).toContain('/api/expenses')
    expect(serviceSrc).toContain('isSubmitting')
    expect(serviceSrc).toContain('enqueueOfflineAction')

    const pkgSrc = fs.readFileSync(path.join(modulesDir, 'LifeFlowNativePackage.kt'), 'utf8')
    expect(pkgSrc).toContain('LifeFlowFloatingLauncherModule')
  })
})
