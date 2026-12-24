'use client'

export interface LocalMusicAsset {
  trackKey: string
  fileName: string
  fileSize: number
  mimeType: string
  title: string
  artist: string
  album: string
  durationSeconds: number
  artworkGradient: string
  file?: File
  localStreamUrl?: string
  updatedAt: number
}

const DB_NAME = 'lifeflow-music-db'
const STORE_NAME = 'local_tracks'
const DB_VERSION = 1

const ARTWORK_GRADIENTS = [
  'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)',
  'linear-gradient(135deg, #0EA5E9 0%, #6366F1 100%)',
  'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)',
  'linear-gradient(135deg, #059669 0%, #0284C7 100%)',
  'linear-gradient(135deg, #D97706 0%, #DC2626 100%)',
]

export function pickArtworkGradient(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  return ARTWORK_GRADIENTS[Math.abs(hash) % ARTWORK_GRADIENTS.length]
}

export function parseAudioFileName(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[^/.]+$/, '').trim()
  const parts = base.split(' - ')
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim() || 'Unknown Artist',
      title: parts.slice(1).join(' - ').trim() || base,
    }
  }
  return { title: base || 'Untitled Track', artist: 'Unknown Artist' }
}

export async function readAudioDuration(url: string): Promise<number> {
  if (typeof window === 'undefined') return 0
  return await new Promise<number>((resolve) => {
    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    const cleanup = () => {
      audio.src = ''
      audio.remove()
    }
    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0
      cleanup()
      resolve(dur)
    }
    audio.onerror = () => {
      cleanup()
      resolve(0)
    }
    audio.src = url
  })
}

function openMusicDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'trackKey' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open music database'))
  })
}

export async function saveLocalMusicAsset(asset: LocalMusicAsset): Promise<void> {
  try {
    const db = await openMusicDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(asset)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // Fallback gracefully if IndexedDB is restricted
  }
}

export async function getAllLocalMusicAssets(): Promise<Record<string, LocalMusicAsset>> {
  try {
    const db = await openMusicDb()
    const list = await new Promise<LocalMusicAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => resolve((req.result as LocalMusicAsset[]) ?? [])
      req.onerror = () => reject(req.error)
    })
    const map: Record<string, LocalMusicAsset> = {}
    for (const item of list) {
      map[item.trackKey] = item
    }
    return map
  } catch {
    return {}
  }
}

export async function deleteLocalMusicAsset(trackKey: string): Promise<void> {
  try {
    const db = await openMusicDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(trackKey)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // ignore
  }
}
