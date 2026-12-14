'use client'

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Download,
  FileText,
  Maximize2,
  Printer,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'

function isImageType(mime: string, filename: string): boolean {
  const m = (mime || '').toLowerCase()
  if (m.startsWith('image/')) return true
  return /\.(png|jpe?g|webp)$/i.test(filename || '')
}

function isPdfType(mime: string, filename: string): boolean {
  const m = (mime || '').toLowerCase()
  if (m === 'application/pdf') return true
  return /\.pdf$/i.test(filename || '')
}

export function AcademicDocumentViewerClient({
  docId,
  profileId,
  source,
  filename,
  mimeType,
  title,
  version,
}: {
  docId: string
  profileId: string
  source: 'vault' | 'verification_upload'
  filename: string
  mimeType: string
  title: string
  version?: string
}) {
  const previewUrl = `/api/admin/academic-verification/documents/${encodeURIComponent(docId)}?profileId=${encodeURIComponent(profileId)}&source=${encodeURIComponent(source)}&mode=preview`
  const downloadUrl = `/api/admin/academic-verification/documents/${encodeURIComponent(docId)}?profileId=${encodeURIComponent(profileId)}&source=${encodeURIComponent(source)}&mode=download`

  const [checking, setChecking] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [resolvedMime, setResolvedMime] = useState(mimeType)
  const [zoom, setZoom] = useState(1)
  const [fitScreen, setFitScreen] = useState(true)
  const [rotation, setRotation] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  useEffect(() => {
    let cancelled = false
    async function verifyAccess() {
      setChecking(true)
      setLoadError(null)
      try {
        const res = await fetch(previewUrl, { method: 'GET', cache: 'no-store' })
        if (!res.ok) {
          const text = await res.text().catch(() => '')
          let msg = `Unable to load document (HTTP ${res.status}).`
          try {
            const j = JSON.parse(text) as { error?: string | { message?: string } }
            if (typeof j.error === 'string') msg = j.error
            else if (j.error?.message) msg = j.error.message
          } catch {
            // keep default message
          }
          if (!cancelled) setLoadError(msg)
          return
        }
        const ct = res.headers.get('content-type')
        if (ct && !cancelled) setResolvedMime(ct.split(';')[0])
      } catch {
        if (!cancelled) setLoadError('Network error while loading document.')
      } finally {
        if (!cancelled) setChecking(false)
      }
    }
    if (docId && profileId) {
      void verifyAccess()
    } else {
      setChecking(false)
      setLoadError('Missing document or profile identifier.')
    }
    return () => {
      cancelled = true
    }
  }, [docId, profileId, previewUrl])

  const isImg = isImageType(resolvedMime, filename)
  const isPdf = isPdfType(resolvedMime, filename)

  const handlePrint = () => {
    if (isPdf && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.focus()
        iframeRef.current.contentWindow.print()
        return
      } catch {
        // Fallback to window.print()
      }
    }
    window.print()
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFFFF] text-[#111827]">
      {/* Toolbar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-sm font-bold text-[#111827] truncate">
              {title || filename || 'Document Viewer'}
              {version ? ` (v${version})` : ''}
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-[#EFF6FF] text-[#2563EB] border border-[#BFDBFE]">
              {resolvedMime || 'document'}
            </span>
          </div>
          <p className="text-[11px] text-[#6B7280] truncate">{filename}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isImg && !loadError && (
            <>
              <button
                type="button"
                disabled={zoom <= 0.25 && !fitScreen}
                onClick={() => {
                  setFitScreen(false)
                  setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:opacity-40"
                title="Zoom Out"
              >
                <ZoomOut size={13} className="text-[#2563EB]" />
              </button>
              <span className="tabular-nums text-[11px] font-medium text-[#6B7280] px-1">
                {fitScreen ? 'Fit' : `${Math.round(zoom * 100)}%`}
              </span>
              <button
                type="button"
                disabled={zoom >= 3 && !fitScreen}
                onClick={() => {
                  setFitScreen(false)
                  setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:opacity-40"
                title="Zoom In"
              >
                <ZoomIn size={13} className="text-[#2563EB]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFitScreen(true)
                  setZoom(1)
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                  fitScreen
                    ? 'bg-[#EFF6FF] text-[#2563EB] border-[#2563EB] font-semibold'
                    : 'bg-[#FFFFFF] text-[#111827] border-[#E5E7EB] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
                }`}
              >
                <Maximize2 size={13} /> Fit
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              >
                <RotateCw size={13} className="text-[#2563EB]" /> Rotate
              </button>
            </>
          )}
          {!loadError && (isImg || isPdf) && (
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              title="Print document"
            >
              <Printer size={13} className="text-[#2563EB]" /> Print
            </button>
          )}
          <a
            href={downloadUrl}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2"
          >
            <Download size={13} /> Download Original
          </a>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 overflow-auto bg-[#F8FAFC]">
        {checking ? (
          <div className="text-center space-y-2 text-xs text-[#6B7280]">
            <div className="w-7 h-7 border-2 border-[#2563EB] border-t-transparent rounded-full animate-spin mx-auto" />
            <p>Loading secure document...</p>
          </div>
        ) : loadError ? (
          <div className="max-w-md rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 text-center space-y-2 shadow-sm">
            <AlertTriangle size={24} className="mx-auto text-rose-600" />
            <p className="text-sm font-bold text-[#111827]">Document Unavailable</p>
            <p className="text-xs text-[#6B7280]">{loadError}</p>
          </div>
        ) : isImg ? (
          <div className="w-full h-full flex items-center justify-center overflow-auto">
            <div className="p-3 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={filename}
                onError={() => setLoadError('Image failed to render.')}
                style={{
                  transform: `rotate(${rotation}deg) scale(${fitScreen ? 1 : zoom})`,
                  transition: 'transform 150ms ease',
                }}
                className={fitScreen ? 'max-h-[82vh] max-w-full object-contain rounded-lg bg-[#FFFFFF]' : 'rounded-lg bg-[#FFFFFF]'}
              />
            </div>
          </div>
        ) : isPdf ? (
          <iframe
            ref={iframeRef}
            src={previewUrl}
            title={filename}
            className="w-full h-[85vh] rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] shadow-sm"
          />
        ) : (
          <div className="max-w-md rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-8 text-center space-y-3 shadow-sm">
            <FileText size={28} className="mx-auto text-[#2563EB]" />
            <p className="text-sm font-semibold text-[#111827]">Inline preview is not supported for {resolvedMime}</p>
            <p className="text-xs text-[#6B7280]">{filename}</p>
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <Download size={13} /> Download {filename}
            </a>
          </div>
        )}
      </main>
    </div>
  )
}
