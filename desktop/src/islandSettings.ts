import fs from 'node:fs'
import path from 'node:path'

export interface IslandShortcuts {
  toggleVisible: string
  toggleExpand: string
  focusAi: string
  quickNote: string
  quickTask: string
}

export interface IslandPosition {
  x: number
  y: number
  displayId?: number
}

export interface IslandSettings {
  enabled: boolean
  visible: boolean
  alwaysOnTop: boolean
  snapToEdge: boolean
  launchAtStartup: boolean
  hideSensitivePreviews: boolean
  systemHealthEnabled: boolean
  themeMode: 'follow' | 'light' | 'dark'
  density: 'compact' | 'comfortable'
  defaultPosition: 'top-center' | 'top-left' | 'top-right' | 'bottom-right'
  visibleSections: string[]
  shortcuts: IslandShortcuts
  position: IslandPosition | null
}

export interface RectBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface DisplayLike {
  id: number
  bounds: RectBounds
  workArea: RectBounds
  scaleFactor: number
}

export const DEFAULT_ISLAND_SHORTCUTS: IslandShortcuts = {
  toggleVisible: 'CommandOrControl+Shift+I',
  toggleExpand: 'CommandOrControl+Shift+Space',
  focusAi: 'CommandOrControl+Shift+A',
  quickNote: 'CommandOrControl+Shift+N',
  quickTask: 'CommandOrControl+Shift+T',
}

export const DEFAULT_ISLAND_SETTINGS: IslandSettings = {
  enabled: true,
  visible: true,
  alwaysOnTop: true,
  snapToEdge: true,
  launchAtStartup: false,
  hideSensitivePreviews: false,
  systemHealthEnabled: false,
  themeMode: 'follow',
  density: 'compact',
  defaultPosition: 'top-center',
  visibleSections: ['today', 'focus', 'tasks', 'habits', 'notes', 'study', 'ai'],
  shortcuts: { ...DEFAULT_ISLAND_SHORTCUTS },
  position: null,
}

export const ISLAND_COMPACT_SIZE = { width: 212, height: 64 }
export const ISLAND_TOAST_SIZE = { width: 320, height: 70 }
export const ISLAND_EXPANDED_SIZE = { width: 424, height: 380 }
export const ISLAND_EDGE_MARGIN = 10

export function getIslandSettingsPath(userDataDir: string): string {
  return path.join(userDataDir, 'desktop-island-settings.json')
}

function sanitizeShortcut(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64) return fallback
  // Must contain at least one modifier + key to avoid hijacking single keys
  if (!trimmed.includes('+')) return fallback
  return trimmed
}

function sanitizePosition(raw: unknown): IslandPosition | null {
  if (!raw || typeof raw !== 'object') return null
  const pos = raw as Record<string, unknown>
  const x = Number(pos.x)
  const y = Number(pos.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const displayId = pos.displayId !== undefined && Number.isFinite(Number(pos.displayId))
    ? Number(pos.displayId)
    : undefined
  return { x: Math.round(x), y: Math.round(y), ...(displayId !== undefined ? { displayId } : {}) }
}

export function loadIslandSettings(userDataDir: string): IslandSettings {
  const filePath = getIslandSettingsPath(userDataDir)
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<IslandSettings>
      const sc = (parsed.shortcuts ?? {}) as Partial<IslandShortcuts>
      return {
        enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : DEFAULT_ISLAND_SETTINGS.enabled,
        visible: parsed.visible !== undefined ? Boolean(parsed.visible) : DEFAULT_ISLAND_SETTINGS.visible,
        alwaysOnTop:
          parsed.alwaysOnTop !== undefined ? Boolean(parsed.alwaysOnTop) : DEFAULT_ISLAND_SETTINGS.alwaysOnTop,
        snapToEdge:
          parsed.snapToEdge !== undefined ? Boolean(parsed.snapToEdge) : DEFAULT_ISLAND_SETTINGS.snapToEdge,
        launchAtStartup:
          parsed.launchAtStartup !== undefined
            ? Boolean(parsed.launchAtStartup)
            : DEFAULT_ISLAND_SETTINGS.launchAtStartup,
        hideSensitivePreviews:
          parsed.hideSensitivePreviews !== undefined
            ? Boolean(parsed.hideSensitivePreviews)
            : DEFAULT_ISLAND_SETTINGS.hideSensitivePreviews,
        systemHealthEnabled:
          parsed.systemHealthEnabled !== undefined
            ? Boolean(parsed.systemHealthEnabled)
            : DEFAULT_ISLAND_SETTINGS.systemHealthEnabled,
        themeMode:
          parsed.themeMode === 'light' || parsed.themeMode === 'dark' || parsed.themeMode === 'follow'
            ? parsed.themeMode
            : DEFAULT_ISLAND_SETTINGS.themeMode,
        density:
          parsed.density === 'compact' || parsed.density === 'comfortable'
            ? parsed.density
            : DEFAULT_ISLAND_SETTINGS.density,
        defaultPosition:
          parsed.defaultPosition === 'top-center' ||
          parsed.defaultPosition === 'top-left' ||
          parsed.defaultPosition === 'top-right' ||
          parsed.defaultPosition === 'bottom-right'
            ? parsed.defaultPosition
            : DEFAULT_ISLAND_SETTINGS.defaultPosition,
        visibleSections: Array.isArray(parsed.visibleSections)
          ? parsed.visibleSections.map((s) => String(s))
          : [...DEFAULT_ISLAND_SETTINGS.visibleSections],
        shortcuts: {
          toggleVisible: sanitizeShortcut(sc.toggleVisible, DEFAULT_ISLAND_SHORTCUTS.toggleVisible),
          toggleExpand: sanitizeShortcut(sc.toggleExpand, DEFAULT_ISLAND_SHORTCUTS.toggleExpand),
          focusAi: sanitizeShortcut(sc.focusAi, DEFAULT_ISLAND_SHORTCUTS.focusAi),
          quickNote: sanitizeShortcut(sc.quickNote, DEFAULT_ISLAND_SHORTCUTS.quickNote),
          quickTask: sanitizeShortcut(sc.quickTask, DEFAULT_ISLAND_SHORTCUTS.quickTask),
        },
        position: sanitizePosition(parsed.position),
      }
    }
  } catch {
    // Fall back to defaults on corrupted JSON
  }
  return {
    ...DEFAULT_ISLAND_SETTINGS,
    shortcuts: { ...DEFAULT_ISLAND_SHORTCUTS },
  }
}

export function saveIslandSettings(
  userDataDir: string,
  patch: Partial<IslandSettings> & { shortcuts?: Partial<IslandShortcuts> },
): IslandSettings {
  const current = loadIslandSettings(userDataDir)
  const scPatch = (patch.shortcuts ?? {}) as Partial<IslandShortcuts>
  const next: IslandSettings = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    visible: patch.visible !== undefined ? Boolean(patch.visible) : current.visible,
    alwaysOnTop: patch.alwaysOnTop !== undefined ? Boolean(patch.alwaysOnTop) : current.alwaysOnTop,
    snapToEdge: patch.snapToEdge !== undefined ? Boolean(patch.snapToEdge) : current.snapToEdge,
    launchAtStartup:
      patch.launchAtStartup !== undefined ? Boolean(patch.launchAtStartup) : current.launchAtStartup,
    hideSensitivePreviews:
      patch.hideSensitivePreviews !== undefined
        ? Boolean(patch.hideSensitivePreviews)
        : current.hideSensitivePreviews,
    systemHealthEnabled:
      patch.systemHealthEnabled !== undefined
        ? Boolean(patch.systemHealthEnabled)
        : current.systemHealthEnabled,
    themeMode:
      patch.themeMode === 'light' || patch.themeMode === 'dark' || patch.themeMode === 'follow'
        ? patch.themeMode
        : current.themeMode,
    density:
      patch.density === 'compact' || patch.density === 'comfortable'
        ? patch.density
        : current.density,
    defaultPosition:
      patch.defaultPosition === 'top-center' ||
      patch.defaultPosition === 'top-left' ||
      patch.defaultPosition === 'top-right' ||
      patch.defaultPosition === 'bottom-right'
        ? patch.defaultPosition
        : current.defaultPosition,
    visibleSections: Array.isArray(patch.visibleSections)
      ? patch.visibleSections.map((s) => String(s))
      : current.visibleSections,
    shortcuts: {
      toggleVisible:
        scPatch.toggleVisible !== undefined
          ? sanitizeShortcut(scPatch.toggleVisible, current.shortcuts.toggleVisible)
          : current.shortcuts.toggleVisible,
      toggleExpand:
        scPatch.toggleExpand !== undefined
          ? sanitizeShortcut(scPatch.toggleExpand, current.shortcuts.toggleExpand)
          : current.shortcuts.toggleExpand,
      focusAi:
        scPatch.focusAi !== undefined
          ? sanitizeShortcut(scPatch.focusAi, current.shortcuts.focusAi)
          : current.shortcuts.focusAi,
      quickNote:
        scPatch.quickNote !== undefined
          ? sanitizeShortcut(scPatch.quickNote, current.shortcuts.quickNote)
          : current.shortcuts.quickNote,
      quickTask:
        scPatch.quickTask !== undefined
          ? sanitizeShortcut(scPatch.quickTask, current.shortcuts.quickTask)
          : current.shortcuts.quickTask,
    },
    position: patch.position !== undefined ? sanitizePosition(patch.position) : current.position,
  }

  fs.mkdirSync(userDataDir, { recursive: true })
  fs.writeFileSync(getIslandSettingsPath(userDataDir), JSON.stringify(next, null, 2), 'utf8')
  return next
}

/**
 * Clamp window coordinates to the display's workArea (which excludes Windows taskbar & system bars).
 */
export function clampIslandBoundsToWorkArea(
  bounds: RectBounds,
  workArea: RectBounds,
  margin = 6,
): { x: number; y: number } {
  const maxX = Math.max(workArea.x + margin, workArea.x + workArea.width - bounds.width - margin)
  const maxY = Math.max(workArea.y + margin, workArea.y + workArea.height - bounds.height - margin)
  const minX = workArea.x + margin
  const minY = workArea.y + margin

  return {
    x: Math.round(Math.min(Math.max(bounds.x, minX), maxX)),
    y: Math.round(Math.min(Math.max(bounds.y, minY), maxY)),
  }
}

/**
 * Optional snap-to-edge behavior when the user finishes dragging near a workArea edge or top-center.
 */
export function snapIslandPositionToEdge(
  bounds: RectBounds,
  workArea: RectBounds,
  snapThreshold = 20,
  margin = ISLAND_EDGE_MARGIN,
): { x: number; y: number } {
  let { x, y } = clampIslandBoundsToWorkArea(bounds, workArea, margin)

  const leftEdge = workArea.x + margin
  const rightEdge = workArea.x + workArea.width - bounds.width - margin
  const topEdge = workArea.y + margin
  const bottomEdge = workArea.y + workArea.height - bounds.height - margin
  const centerX = workArea.x + Math.round((workArea.width - bounds.width) / 2)

  if (Math.abs(x - leftEdge) <= snapThreshold) x = leftEdge
  else if (Math.abs(x - rightEdge) <= snapThreshold) x = rightEdge
  else if (Math.abs(x - centerX) <= snapThreshold) x = centerX

  if (Math.abs(y - topEdge) <= snapThreshold) y = topEdge
  else if (Math.abs(y - bottomEdge) <= snapThreshold) y = bottomEdge

  return { x: Math.round(x), y: Math.round(y) }
}

/**
 * Resolve a safe on-screen position for the island across multiple monitors and DPI changes.
 * Falls back to top-center of primary display's workArea if saved display disappeared or coordinates are off-screen.
 */
export function resolveSafeIslandPosition(
  savedPos: IslandPosition | null,
  displays: DisplayLike[],
  primaryDisplay: DisplayLike,
  size: { width: number; height: number },
): { x: number; y: number; display: DisplayLike } {
  if (!savedPos) {
    const defaultX = primaryDisplay.workArea.x + Math.round((primaryDisplay.workArea.width - size.width) / 2)
    const defaultY = primaryDisplay.workArea.y + ISLAND_EDGE_MARGIN
    return {
      ...clampIslandBoundsToWorkArea({ x: defaultX, y: defaultY, ...size }, primaryDisplay.workArea),
      display: primaryDisplay,
    }
  }

  // Find matching display by displayId or point containment
  let targetDisplay =
    (savedPos.displayId !== undefined ? displays.find((d) => d.id === savedPos.displayId) : undefined) ??
    displays.find((d) => {
      const wa = d.workArea
      return savedPos.x >= wa.x - 100 && savedPos.x <= wa.x + wa.width && savedPos.y >= wa.y - 40 && savedPos.y <= wa.y + wa.height
    })

  if (!targetDisplay) {
    targetDisplay = primaryDisplay
    const defaultX = primaryDisplay.workArea.x + Math.round((primaryDisplay.workArea.width - size.width) / 2)
    const defaultY = primaryDisplay.workArea.y + ISLAND_EDGE_MARGIN
    return {
      ...clampIslandBoundsToWorkArea({ x: defaultX, y: defaultY, ...size }, primaryDisplay.workArea),
      display: primaryDisplay,
    }
  }

  const clamped = clampIslandBoundsToWorkArea(
    { x: savedPos.x, y: savedPos.y, width: size.width, height: size.height },
    targetDisplay.workArea,
  )
  return { ...clamped, display: targetDisplay }
}
