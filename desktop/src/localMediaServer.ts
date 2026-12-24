import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { dialog, type BrowserWindow } from 'electron'

interface RegisteredLocalMedia {
  filePath: string
  fileName: string
  fileSize: number
  sha256: string
  mimeType: string
}

export interface LocalMovieSelectionResult {
  canceled: boolean
  fileName?: string
  fileSize?: number
  sha256?: string
  localStreamUrl?: string
}

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
}

export interface LocalMusicLibraryEntry {
  trackKey: string
  filePath: string
  fileName: string
  fileSize: number
  mimeType: string
  localStreamUrl?: string
  missing?: boolean
}

const registeredMedia = new Map<string, RegisteredLocalMedia>()
let mediaServer: http.Server | null = null
let mediaPort: number | null = null

async function ensureMediaServer(): Promise<number> {
  if (mediaServer && mediaPort !== null) {
    return mediaPort
  }

  return await new Promise<number>((resolve, reject) => {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    }

    const server = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders)
        res.end()
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, corsHeaders)
        res.end()
        return
      }

      const rawUrl = req.url || ''
      const match = /^\/media\/([a-f0-9]{48,64})$/.exec(rawUrl.split('?')[0])
      if (!match) {
        res.writeHead(404)
        res.end()
        return
      }

      const entry = registeredMedia.get(match[1])
      if (!entry || !fs.existsSync(entry.filePath)) {
        res.writeHead(404)
        res.end()
        return
      }

      const total = entry.fileSize
      const rangeHeader = req.headers.range

      if (rangeHeader) {
        const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
        if (!rangeMatch) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }
        const start = rangeMatch[1] ? Number(rangeMatch[1]) : 0
        const end = rangeMatch[2] ? Math.min(Number(rangeMatch[2]), total - 1) : total - 1
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }

        res.writeHead(206, {
          ...corsHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Content-Type': entry.mimeType,
          'Cache-Control': 'no-store',
        })
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        fs.createReadStream(entry.filePath, { start, end }).pipe(res)
        return
      }

      res.writeHead(200, {
        ...corsHeaders,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total),
        'Content-Type': entry.mimeType,
        'Cache-Control': 'no-store',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      fs.createReadStream(entry.filePath).pipe(res)
    })

    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local media loopback server'))
        return
      }
      mediaServer = server
      mediaPort = addr.port
      resolve(addr.port)
    })
  })
}

async function computeFileSha256Node(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath, { highWaterMark: 2 * 1024 * 1024 })
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

export async function selectAndRegisterLocalMovie(
  parentWindow: BrowserWindow | null,
): Promise<LocalMovieSelectionResult> {
  const options: Electron.OpenDialogOptions = {
    title: 'Select Movie From Computer',
    properties: ['openFile'],
    filters: [
      {
        name: 'Video Files',
        extensions: ['mp4', 'webm', 'mkv', 'mov', 'ogg', 'ogv', 'm4v'],
      },
    ],
  }

  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, options)
    : await dialog.showOpenDialog(options)

  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true }
  }

  const filePath = result.filePaths[0]
  const stat = fs.statSync(filePath)
  const fileName = path.basename(filePath)
  const ext = path.extname(fileName).toLowerCase()
  const mimeType = MIME_BY_EXT[ext] ?? 'video/mp4'
  const sha256 = await computeFileSha256Node(filePath)
  const port = await ensureMediaServer()

  const token = crypto.randomBytes(24).toString('hex')
  registeredMedia.set(token, {
    filePath,
    fileName,
    fileSize: stat.size,
    sha256,
    mimeType,
  })

  return {
    canceled: false,
    fileName,
    fileSize: stat.size,
    sha256,
    localStreamUrl: `http://127.0.0.1:${port}/media/${token}`,
  }
}

export async function selectAndRegisterLocalMusic(
  parentWindow: BrowserWindow | null,
  userDataDir: string,
): Promise<{ canceled: boolean; tracks: LocalMusicLibraryEntry[] }> {
  const options: Electron.OpenDialogOptions = {
    title: 'Import Local Music',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Audio Files',
        extensions: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg'],
      },
    ],
  }

  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, options)
    : await dialog.showOpenDialog(options)

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true, tracks: [] }
  }

  const port = await ensureMediaServer()
  const libraryPath = path.join(userDataDir, 'music-library.json')
  let existing: LocalMusicLibraryEntry[] = []
  try {
    if (fs.existsSync(libraryPath)) {
      existing = JSON.parse(fs.readFileSync(libraryPath, 'utf8')) as LocalMusicLibraryEntry[]
    }
  } catch {
    existing = []
  }
  const byKey = new Map<string, LocalMusicLibraryEntry>()
  for (const item of existing) {
    if (item?.trackKey) byKey.set(item.trackKey, item)
  }

  const imported: LocalMusicLibraryEntry[] = []
  for (const filePath of result.filePaths) {
    if (!fs.existsSync(filePath)) continue
    const stat = fs.statSync(filePath)
    const fileName = path.basename(filePath)
    const ext = path.extname(fileName).toLowerCase()
    const mimeType = ext === '.ogg' ? 'audio/ogg' : (MIME_BY_EXT[ext] ?? 'audio/mpeg')
    const sha256 = await computeFileSha256Node(filePath)
    const trackKey = `music:${sha256}`
    const token = crypto.randomBytes(24).toString('hex')
    registeredMedia.set(token, {
      filePath,
      fileName,
      fileSize: stat.size,
      sha256,
      mimeType,
    })
    const entry: LocalMusicLibraryEntry = {
      trackKey,
      filePath,
      fileName,
      fileSize: stat.size,
      mimeType,
      localStreamUrl: `http://127.0.0.1:${port}/media/${token}`,
      missing: false,
    }
    byKey.set(trackKey, {
      trackKey,
      filePath,
      fileName,
      fileSize: stat.size,
      mimeType,
    })
    imported.push(entry)
  }

  try {
    fs.writeFileSync(libraryPath, JSON.stringify(Array.from(byKey.values()), null, 2), 'utf8')
  } catch {
    // ignore disk write issues
  }

  return { canceled: false, tracks: imported }
}

export async function loadRegisteredLocalMusicLibrary(
  userDataDir: string,
): Promise<LocalMusicLibraryEntry[]> {
  const libraryPath = path.join(userDataDir, 'music-library.json')
  if (!fs.existsSync(libraryPath)) return []

  let stored: LocalMusicLibraryEntry[] = []
  try {
    stored = JSON.parse(fs.readFileSync(libraryPath, 'utf8')) as LocalMusicLibraryEntry[]
  } catch {
    return []
  }

  const port = await ensureMediaServer()
  const resolved: LocalMusicLibraryEntry[] = []
  for (const item of stored) {
    if (!item?.trackKey || !item?.filePath) continue
    if (!fs.existsSync(item.filePath)) {
      resolved.push({ ...item, missing: true, localStreamUrl: undefined })
      continue
    }
    const token = crypto.randomBytes(24).toString('hex')
    registeredMedia.set(token, {
      filePath: item.filePath,
      fileName: item.fileName,
      fileSize: item.fileSize,
      sha256: item.trackKey.replace(/^music:/, ''),
      mimeType: item.mimeType || 'audio/mpeg',
    })
    resolved.push({
      ...item,
      missing: false,
      localStreamUrl: `http://127.0.0.1:${port}/media/${token}`,
    })
  }
  return resolved
}

export function removeLocalMusicFromLibrary(userDataDir: string, trackKey: string): void {
  const libraryPath = path.join(userDataDir, 'music-library.json')
  if (!fs.existsSync(libraryPath)) return
  try {
    const stored = JSON.parse(fs.readFileSync(libraryPath, 'utf8')) as LocalMusicLibraryEntry[]
    const filtered = stored.filter((item) => item?.trackKey !== trackKey)
    fs.writeFileSync(libraryPath, JSON.stringify(filtered, null, 2), 'utf8')
  } catch {
    // ignore
  }
}

export function stopLocalMediaServer(): void {
  registeredMedia.clear()
  if (mediaServer) {
    try {
      mediaServer.close()
    } catch {
      // ignore
    }
    mediaServer = null
    mediaPort = null
  }
}
