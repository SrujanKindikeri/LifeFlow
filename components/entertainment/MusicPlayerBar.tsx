'use client'

import {
  ExternalLink,
  Heart,
  ListMusic,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import { useMusicPlayer } from './MusicPlayerContext'

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

export function MusicPlayerBar() {
  const {
    currentTrack,
    queue,
    isPlaying,
    currentTime,
    duration,
    volume,
    shuffle,
    repeat,
    queueOpen,
    fullscreenOpen,
    playTrack,
    togglePlay,
    playNext,
    playPrevious,
    seek,
    setVolume,
    toggleShuffle,
    cycleRepeat,
    toggleLike,
    removeFromQueue,
    setQueueOpen,
    setFullscreenOpen,
  } = useMusicPlayer()

  if (!currentTrack) return null

  const totalDur = duration > 0 ? duration : currentTrack.durationSeconds || 0

  return (
    <>
      {/* Persistent Bottom Player */}
      <div
        className="fixed bottom-0 left-0 right-0 z-40 px-3 sm:px-6 py-2.5 backdrop-blur-xl border-t"
        style={{
          background: 'var(--glass-bg, rgba(255,255,255,0.88))',
          borderColor: 'var(--border)',
          boxShadow: '0 -8px 30px rgba(15, 23, 42, 0.08)',
        }}
      >
        <div className="max-w-6xl mx-auto flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            {/* Track Info */}
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {currentTrack.sourceType === 'youtube' && currentTrack.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={currentTrack.thumbnailUrl}
                  alt={currentTrack.title}
                  className="w-11 h-11 rounded-xl object-cover shrink-0 shadow-sm bg-black"
                />
              ) : (
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
                  style={{ background: currentTrack.artworkGradient }}
                >
                  <Music2 size={18} />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  {currentTrack.title}
                </p>
                <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                  {currentTrack.artist} • {currentTrack.album}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void toggleLike(currentTrack)}
                aria-label={currentTrack.isLiked ? 'Unlike track' : 'Like track'}
                className="p-1.5 rounded-lg nav-hover cursor-pointer shrink-0"
                style={{ color: currentTrack.isLiked ? '#ef4444' : 'var(--text-muted)' }}
              >
                <Heart size={15} fill={currentTrack.isLiked ? 'currentColor' : 'none'} />
              </button>
              {currentTrack.sourceType === 'youtube' && currentTrack.youtubeUrl && (
                <a
                  href={currentTrack.youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open on YouTube"
                  className="p-1.5 rounded-lg nav-hover shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <ExternalLink size={14} />
                </a>
              )}
            </div>

            {/* Center Transport Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={toggleShuffle}
                aria-label="Toggle shuffle"
                className="hidden sm:inline-flex p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: shuffle ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                <Shuffle size={15} />
              </button>
              <button
                type="button"
                onClick={() => void playPrevious()}
                aria-label="Previous track"
                className="p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                onClick={() => void togglePlay()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-9 h-9 rounded-full flex items-center justify-center text-white cursor-pointer shadow-sm"
                style={{ background: 'var(--accent)' }}
              >
                {isPlaying ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
              </button>
              <button
                type="button"
                onClick={() => void playNext()}
                aria-label="Next track"
                className="p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <SkipForward size={16} />
              </button>
              <button
                type="button"
                onClick={cycleRepeat}
                aria-label="Cycle repeat mode"
                className="hidden sm:inline-flex p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: repeat !== 'off' ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                {repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
              </button>
            </div>

            {/* Volume, Queue, Fullscreen */}
            <div className="hidden md:flex items-center gap-2 flex-1 justify-end">
              <Volume2 size={14} style={{ color: 'var(--text-muted)' }} />
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Volume"
                className="w-20 accent-blue-600 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => setQueueOpen(!queueOpen)}
                aria-label="Toggle queue"
                className="p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: queueOpen ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                <ListMusic size={16} />
              </button>
              <button
                type="button"
                onClick={() => setFullscreenOpen(true)}
                aria-label="Fullscreen player"
                className="p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={15} />
              </button>
            </div>
          </div>

          {/* Seek Bar */}
          <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span className="w-8 text-right tabular-nums">{formatTime(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={totalDur > 0 ? totalDur : 100}
              step={1}
              value={Math.min(currentTime, totalDur || 100)}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Seek track"
              className="flex-1 h-1 accent-blue-600 cursor-pointer"
            />
            <span className="w-8 tabular-nums">{formatTime(totalDur)}</span>
          </div>
        </div>
      </div>

      {/* Official YouTube Mini Embed when playing a YouTube Music / YouTube track */}
      {currentTrack.sourceType === 'youtube' &&
        (currentTrack.youtubeVideoId || currentTrack.youtubePlaylistId) &&
        !fullscreenOpen && (
          <div
            className="fixed bottom-24 left-4 z-40 w-72 max-w-[calc(100vw-2rem)] rounded-2xl overflow-hidden glass shadow-xl"
            style={{ border: '1px solid var(--border)' }}
          >
            <iframe
              title={currentTrack.title}
              src={
                currentTrack.youtubePlaylistId && !currentTrack.youtubeVideoId
                  ? `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(currentTrack.youtubePlaylistId)}&autoplay=1&enablejsapi=1`
                  : `https://www.youtube.com/embed/${encodeURIComponent(currentTrack.youtubeVideoId || '')}?autoplay=1&enablejsapi=1`
              }
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              className="w-full aspect-video bg-black"
            />
          </div>
        )}

      {/* Queue Drawer */}
      {queueOpen && (
        <div
          className="fixed bottom-24 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl glass p-4 shadow-2xl space-y-3"
          style={{ border: '1px solid var(--border)' }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Up Next ({queue.length})
            </h3>
            <button
              type="button"
              onClick={() => setQueueOpen(false)}
              className="p-1 rounded-lg nav-hover cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={14} />
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto space-y-1.5">
            {queue.map((t, idx) => (
              <div
                key={`${t._id}-${idx}`}
                className="glass-subtle rounded-xl px-2.5 py-2 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => void playTrack(t, queue)}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <p
                    className="text-xs font-semibold truncate"
                    style={{
                      color: t._id === currentTrack._id ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    {t.title}
                  </p>
                  <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {t.artist}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => removeFromQueue(idx)}
                  aria-label="Remove from queue"
                  className="p-1 rounded nav-hover cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fullscreen Player Overlay */}
      {fullscreenOpen && (
        <div
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center p-6 backdrop-blur-2xl"
          style={{ background: 'rgba(248, 250, 252, 0.96)' }}
        >
          <button
            type="button"
            onClick={() => setFullscreenOpen(false)}
            aria-label="Exit fullscreen player"
            className="absolute top-6 right-6 p-2.5 rounded-xl glass cursor-pointer"
            style={{ color: 'var(--text-primary)' }}
          >
            <Minimize2 size={18} />
          </button>

          <div className="w-full max-w-md space-y-6 text-center">
            {currentTrack.sourceType === 'youtube' &&
            (currentTrack.youtubeVideoId || currentTrack.youtubePlaylistId) ? (
              <iframe
                title={currentTrack.title}
                src={
                  currentTrack.youtubePlaylistId && !currentTrack.youtubeVideoId
                    ? `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(currentTrack.youtubePlaylistId)}&autoplay=1&enablejsapi=1`
                    : `https://www.youtube.com/embed/${encodeURIComponent(currentTrack.youtubeVideoId || '')}?autoplay=1&enablejsapi=1`
                }
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                className="w-full aspect-video rounded-2xl bg-black shadow-2xl"
              />
            ) : (
              <div
                className="w-56 h-56 mx-auto rounded-3xl flex items-center justify-center text-white shadow-2xl"
                style={{ background: currentTrack.artworkGradient }}
              >
                <Music2 size={64} />
              </div>
            )}

            <div>
              <h2 className="text-2xl font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                {currentTrack.title}
              </h2>
              <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
                {currentTrack.artist} • {currentTrack.album}
              </p>
            </div>

            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={totalDur > 0 ? totalDur : 100}
                step={1}
                value={Math.min(currentTime, totalDur || 100)}
                onChange={(e) => seek(Number(e.target.value))}
                className="w-full accent-blue-600 cursor-pointer"
              />
              <div className="flex justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(totalDur)}</span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={toggleShuffle}
                className="p-2 rounded-xl nav-hover cursor-pointer"
                style={{ color: shuffle ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                <Shuffle size={18} />
              </button>
              <button
                type="button"
                onClick={() => void playPrevious()}
                className="p-2.5 rounded-xl glass cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <SkipBack size={20} />
              </button>
              <button
                type="button"
                onClick={() => void togglePlay()}
                className="w-14 h-14 rounded-full flex items-center justify-center text-white cursor-pointer shadow-lg"
                style={{ background: 'var(--accent)' }}
              >
                {isPlaying ? <Pause size={24} /> : <Play size={24} fill="currentColor" />}
              </button>
              <button
                type="button"
                onClick={() => void playNext()}
                className="p-2.5 rounded-xl glass cursor-pointer"
                style={{ color: 'var(--text-primary)' }}
              >
                <SkipForward size={20} />
              </button>
              <button
                type="button"
                onClick={cycleRepeat}
                className="p-2 rounded-xl nav-hover cursor-pointer"
                style={{ color: repeat !== 'off' ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                {repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
