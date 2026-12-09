'use client'

import { Download, Pencil, Star, X, ShieldCheck, Lock } from 'lucide-react'
import {
  formatBytes,
  formatShortDate,
  formatTypeLabel,
  isBrowserRenderableImage,
  type VaultDocItem,
} from './types'
import { renderVaultFileIcon } from './VaultBrowser'

interface VaultPreviewModalProps {
  preview: {
    doc: VaultDocItem
    objectUrl: string | null
    textContent: string | null
  } | null
  onClose: () => void
  onDownload: (doc: VaultDocItem) => void
  onRename: (doc: VaultDocItem) => void
  onToggleFavorite: (doc: VaultDocItem) => void
}

export function VaultPreviewModal({
  preview,
  onClose,
  onDownload,
  onRename,
  onToggleFavorite,
}: VaultPreviewModalProps) {
  if (!preview) return null
  const { doc, objectUrl, textContent } = preview
  const ext = doc.extension.toLowerCase()

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/55 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${doc.title}`}
    >
      <div
        className="w-full max-w-5xl h-[86vh] rounded-2xl border border-black/10 dark:border-white/15 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Apple Quick Look Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/[0.07] dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-black/[0.04] dark:bg-white/[0.08] flex items-center justify-center shrink-0">
              {renderVaultFileIcon(doc.extension, 18)}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {doc.title}
              </h2>
              <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {formatTypeLabel(doc.extension)} · {formatBytes(doc.sizeBytes)} · Modified {formatShortDate(doc.updatedAt)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleFavorite(doc)}
              title={doc.isFavorite ? 'Remove Favorite' : 'Add to Favorites'}
              className="p-2 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Star size={15} className={doc.isFavorite ? 'fill-amber-400 text-amber-400' : ''} />
            </button>
            <button
              type="button"
              onClick={() => onRename(doc)}
              title="Rename & Edit Details"
              className="p-2 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              onClick={() => onDownload(doc)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#007AFF] hover:bg-[#0066D6] text-white transition-colors"
            >
              <Download size={13} />
              Download
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body: Preview + Metadata Sidebar */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          <div className="flex-1 bg-black/[0.025] dark:bg-black/30 flex items-center justify-center p-4 overflow-auto min-h-0">
            {ext === 'pdf' && objectUrl ? (
              <iframe
                src={objectUrl}
                title={doc.title}
                className="w-full h-full min-h-[420px] rounded-xl border border-black/10 dark:border-white/10 bg-white"
              />
            ) : isBrowserRenderableImage(ext) && objectUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={objectUrl}
                alt={doc.title}
                className="max-h-full max-w-full object-contain rounded-xl shadow-md"
              />
            ) : textContent !== null ? (
              <pre className="w-full h-full p-4 rounded-xl bg-white dark:bg-zinc-950 border border-black/[0.07] dark:border-white/[0.08] text-xs leading-relaxed overflow-auto whitespace-pre-wrap font-mono">
                {textContent}
              </pre>
            ) : (
              <div className="max-w-md text-center space-y-3 p-6 rounded-2xl bg-white/80 dark:bg-zinc-900/80 border border-black/[0.07] dark:border-white/[0.08]">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#007AFF]/10 flex items-center justify-center">
                  {renderVaultFileIcon(doc.extension, 28)}
                </div>
                <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {doc.originalFilename}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {ext === 'heic'
                    ? 'HEIC images are decrypted securely. Download to open in your native Photos viewer.'
                    : `Decrypted ${formatTypeLabel(doc.extension)} ready for download.`}
                </p>
                {doc.textPreview && (
                  <div className="text-left p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-[11px] max-h-36 overflow-auto whitespace-pre-wrap">
                    {doc.textPreview}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onDownload(doc)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[#007AFF] text-white hover:bg-[#0066D6]"
                >
                  <Download size={13} />
                  Download Decrypted File
                </button>
              </div>
            )}
          </div>

          {/* Metadata Inspector */}
          <aside className="lg:w-72 shrink-0 border-t lg:border-t-0 lg:border-l border-black/[0.07] dark:border-white/[0.08] p-4 space-y-4 overflow-y-auto text-xs">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>
                Information
              </p>
              <dl className="space-y-2">
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Original File</dt>
                  <dd className="font-medium truncate text-right">{doc.originalFilename}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Kind</dt>
                  <dd className="font-medium">{formatTypeLabel(doc.extension)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Size</dt>
                  <dd className="font-medium">{formatBytes(doc.sizeBytes)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Created</dt>
                  <dd className="font-medium">{formatShortDate(doc.createdAt)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: 'var(--text-muted)' }}>Modified</dt>
                  <dd className="font-medium">{formatShortDate(doc.updatedAt)}</dd>
                </div>
              </dl>
            </div>

            {doc.description && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--text-muted)' }}>
                  Description
                </p>
                <p className="leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                  {doc.description}
                </p>
              </div>
            )}

            {doc.tags.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-muted)' }}>
                  Tags
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {doc.tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[11px]"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
              <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                <ShieldCheck size={14} />
                <span>AES-256-GCM Encrypted</span>
              </div>
              {(doc.pinProtected || doc.folderPinProtected) && (
                <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <Lock size={13} />
                  <span>PIN Protected</span>
                </div>
              )}
              <p className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Private by default. Opening or previewing this document never grants AI access without your explicit approval.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
