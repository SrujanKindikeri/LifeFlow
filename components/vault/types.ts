export interface VaultFolderItem {
  id: string
  name: string
  parentId: string | null
  color: string
  pinProtected: boolean
  pinVersion: number
  createdAt: string
}

export interface VaultDocItem {
  id: string
  folderId: string | null
  title: string
  originalFilename: string
  extension: string
  mimeType: string
  sizeBytes: number
  checksumSha256: string
  tags: string[]
  description: string
  textPreview: string | null
  pinProtected: boolean
  folderPinProtected: boolean
  pinVersion: number
  isFavorite: boolean
  deleted?: boolean
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface VaultUsageInfo {
  documentCount: number
  folderCount: number
  protectedCount: number
  protectedFolderCount?: number
  deletedCount?: number
  usedBytes: number
  encryptedUsedBytes: number
  quotaBytes: number
  maxFileBytes: number
  utilizationPct: number
  autoLockMinutes: number
  storageProvider: string
}

export interface VaultLogItem {
  _id: string
  action: string
  outcome: string
  platform: string
  reason?: string | null
  sizeBytes?: number | null
  createdAt: string
}

export type VaultSidebarSection = 'all' | 'recents' | 'favorites' | 'trash' | 'folder'
export type VaultViewMode = 'grid' | 'list'
export type VaultSortBy = 'name' | 'date' | 'type' | 'size'
export type VaultSortOrder = 'asc' | 'desc'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / Math.pow(1024, idx)
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatTypeLabel(ext: string): string {
  const upper = ext.toUpperCase()
  switch (ext.toLowerCase()) {
    case 'pdf': return 'PDF Document'
    case 'doc':
    case 'docx': return 'Word Document'
    case 'xls':
    case 'xlsx': return 'Spreadsheet'
    case 'ppt':
    case 'pptx': return 'Presentation'
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'heic': return `${upper} Image`
    case 'txt': return 'Plain Text'
    case 'zip': return 'ZIP Archive'
    default: return `${upper} File`
  }
}

export function isImageExtension(ext: string): boolean {
  return ['jpg', 'jpeg', 'png', 'heic'].includes(ext.toLowerCase())
}

export function isBrowserRenderableImage(ext: string): boolean {
  return ['jpg', 'jpeg', 'png'].includes(ext.toLowerCase())
}
