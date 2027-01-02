'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Flag, Heart, MessageCircle, Newspaper, Search, Share2, Trash2 } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { CinemaNewsView } from '@/lib/entertainment/cinema-format'

interface EnrichedNewsArticle extends CinemaNewsView {
  viewCount?: number
  likeCount?: number
  commentCount?: number
  shareCount?: number
  likedByMe?: boolean
}

interface NewsCommentItem {
  _id: string
  userName: string
  body: string
  parentCommentId: string | null
  isOwner: boolean
  createdAt: string
}

const CATEGORIES = [
  { id: 'all', label: 'All Updates' },
  { id: 'announcements', label: 'Film Announcements' },
  { id: 'casting', label: 'Casting News' },
  { id: 'celebrities', label: 'Actors & Directors' },
  { id: 'production', label: 'Production Updates' },
  { id: 'release_dates', label: 'Release Updates' },
  { id: 'ott', label: 'OTT Announcements' },
  { id: 'awards', label: 'Awards & Festivals' },
  { id: 'industry', label: 'Industry Developments' },
]

export default function IndustryUpdatesPage() {
  const { success, error } = useToast()
  const [articles, setArticles] = useState<EnrichedNewsArticle[]>([])
  const [category, setCategory] = useState('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)
  const [openCommentsFor, setOpenCommentsFor] = useState<string | null>(null)
  const [commentsMap, setCommentsMap] = useState<Record<string, NewsCommentItem[]>>({})
  const [commentInput, setCommentInput] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (category !== 'all') params.set('category', category)
      if (q.trim()) params.set('q', q.trim())
      const res = await fetch(`/api/entertainment/cinema/news?${params.toString()}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const d = await res.json()
        setArticles(d.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [category, q])

  useEffect(() => {
    void load()
  }, [load])

  async function toggleComments(articleId: string) {
    if (openCommentsFor === articleId) {
      setOpenCommentsFor(null)
      return
    }
    setOpenCommentsFor(articleId)
    void fetch(`/api/entertainment/cinema/news/${articleId}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'view' }),
    })
    const res = await fetch(`/api/entertainment/cinema/news/${articleId}/interact`, { cache: 'no-store' })
    if (res.ok) {
      const d = await res.json()
      setCommentsMap((prev) => ({ ...prev, [articleId]: d.comments ?? [] }))
    }
  }

  async function handleLike(articleId: string) {
    const res = await fetch(`/api/entertainment/cinema/news/${articleId}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_like' }),
    })
    if (res.ok) {
      const d = await res.json()
      setArticles((prev) =>
        prev.map((a) => (a._id === articleId ? { ...a, likedByMe: d.likedByMe, likeCount: d.likeCount } : a)),
      )
    }
  }

  async function handleShare(art: EnrichedNewsArticle) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(art.url).catch(() => undefined)
    }
    const res = await fetch(`/api/entertainment/cinema/news/${art._id}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'share' }),
    })
    if (res.ok) {
      const d = await res.json()
      setArticles((prev) => prev.map((a) => (a._id === art._id ? { ...a, shareCount: d.shareCount } : a)))
      success('Article link copied!')
    }
  }

  async function handleAddComment(articleId: string) {
    const body = commentInput.trim()
    if (!body) return
    const res = await fetch(`/api/entertainment/cinema/news/${articleId}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_comment', body }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not post comment')
      return
    }
    setCommentInput('')
    setCommentsMap((prev) => ({ ...prev, [articleId]: [...(prev[articleId] ?? []), d.comment] }))
    setArticles((prev) =>
      prev.map((a) => (a._id === articleId ? { ...a, commentCount: d.commentCount } : a)),
    )
  }

  async function handleReportArticle(articleId: string) {
    const res = await fetch(`/api/entertainment/cinema/news/${articleId}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'report_article', reason: 'Reported by user from Industry Updates' }),
    })
    if (res.ok) success('Article reported for review')
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Newspaper size={22} style={{ color: 'var(--accent)' }} /> Industry Updates
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Verified film announcements, casting, OTT news, box-office reports, and festivals.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search news or source..."
            className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent pl-9 pr-3 py-2 text-xs"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition ${
              category === c.id ? 'bg-indigo-600 text-white' : 'glass-subtle hover:opacity-80'
            }`}
            style={category === c.id ? undefined : { color: 'var(--text-secondary)' }}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Loading industry news...
          </p>
        </GlassCard>
      ) : articles.length === 0 ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No industry articles available yet.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {articles.map((art) => (
            <GlassCard key={art._id} padding="md" className="flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 font-semibold">
                    {art.sourceName}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {new Date(art.publishedAt).toLocaleDateString()}
                  </span>
                </div>
                <h2 className="text-sm font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                  {art.title}
                </h2>
                {art.summary && (
                  <p className="text-xs line-clamp-3" style={{ color: 'var(--text-secondary)' }}>
                    {art.summary}
                  </p>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleLike(art._id)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                      style={{ color: art.likedByMe ? '#ef4444' : 'var(--text-muted)' }}
                    >
                      <Heart size={13} fill={art.likedByMe ? 'currentColor' : 'none'} /> {art.likeCount ?? 0}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleComments(art._id)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <MessageCircle size={13} /> {art.commentCount ?? 0}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShare(art)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Share2 size={13} /> {art.shareCount ?? 0}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReportArticle(art._id)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label="Report article"
                    >
                      <Flag size={12} />
                    </button>
                  </div>
                  <a
                    href={art.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    Read article <ExternalLink size={12} />
                  </a>
                </div>

                {openCommentsFor === art._id && (
                  <div className="space-y-2 pt-2">
                    {(commentsMap[art._id] ?? []).map((c) => (
                      <div key={c._id} className="glass-subtle rounded-lg px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                        <div>
                          <strong style={{ color: 'var(--text-primary)' }}>{c.userName}:</strong>{' '}
                          <span style={{ color: 'var(--text-secondary)' }}>{c.body}</span>
                        </div>
                        {c.isOwner && (
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(`/api/entertainment/cinema/news/${art._id}/interact`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ action: 'delete_comment', commentId: c._id }),
                              })
                              setCommentsMap((prev) => ({
                                ...prev,
                                [art._id]: (prev[art._id] ?? []).filter((x) => x._id !== c._id),
                              }))
                            }}
                            className="text-rose-500 cursor-pointer"
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentInput}
                        onChange={(e) => setCommentInput(e.target.value)}
                        placeholder="Write a comment..."
                        className="flex-1 rounded-lg border border-black/10 dark:border-white/15 bg-transparent px-2.5 py-1 text-xs"
                      />
                      <GlassButton size="xs" variant="secondary" onClick={() => void handleAddComment(art._id)}>
                        Post
                      </GlassButton>
                    </div>
                  </div>
                )}
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  )
}
