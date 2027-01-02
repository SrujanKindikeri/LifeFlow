export interface CinemaMovieView {
  _id: string
  slug: string
  tmdbId: number | null
  title: string
  originalTitle: string
  tagline: string
  overview: string
  posterUrl: string
  backdropUrl: string
  posterGradient: string
  releaseDate: string
  releaseYear: number
  language: string
  region: 'Indian' | 'International'
  genres: string[]
  cast: Array<{ name: string; character?: string; profileUrl?: string }>
  director: string
  runtimeMinutes: number
  trailerUrl: string
  releaseStatus: 'upcoming' | 'in_theaters' | 'ott' | 'released'
  ottPlatform: string
  tmdbRating: number
  tmdbVoteCount: number
  communityRatingAvg: number
  communityRatingCount: number
  featured: boolean
  boxOffice?: {
    domesticCollection: number | null
    worldwideCollection: number | null
    openingDayCollection: number | null
    budget: number | null
    currency: string
    isEstimate: boolean
    sourceName: string
    reportedAt: string | null
  }
  sourceAttribution?: string
}

export interface CinemaReviewView {
  _id: string
  movieId: string
  movieSlug: string
  movieTitle: string
  userId: string
  userName: string
  userPublicId: string
  rating: number
  title: string
  body: string
  hasSpoilers: boolean
  likeCount: number
  likedByMe?: boolean
  reportedByMe?: boolean
  isOwner?: boolean
  reportCount: number
  moderationStatus: 'visible' | 'flagged' | 'hidden'
  comments: Array<{
    _id: string
    userId: string
    userName: string
    body: string
    createdAt: string
  }>
  createdAt: string
}

export interface CinemaNewsView {
  _id: string
  title: string
  summary: string
  url: string
  sourceName: string
  category: string
  imageUrl: string
  publishedAt: string
  featured: boolean
}

export function formatBoxOfficeAmount(amount: number | null | undefined, currency = 'USD'): string {
  if (amount === null || amount === undefined || amount <= 0) return 'Not reported'
  const sym = currency === 'INR' ? '₹' : currency === 'EUR' ? '€' : '$'
  if (currency === 'INR') {
    if (amount >= 10_000_000) return `${sym}${(amount / 10_000_000).toFixed(2)} Cr`
    if (amount >= 100_000) return `${sym}${(amount / 100_000).toFixed(2)} L`
    return `${sym}${amount.toLocaleString('en-IN')}`
  }
  if (amount >= 1_000_000_000) return `${sym}${(amount / 1_000_000_000).toFixed(2)}B`
  if (amount >= 1_000_000) return `${sym}${(amount / 1_000_000).toFixed(1)}M`
  return `${sym}${amount.toLocaleString('en-US')}`
}

export function releaseStatusLabel(status: string, ottPlatform?: string): string {
  switch (status) {
    case 'upcoming':
      return 'Upcoming'
    case 'in_theaters':
      return 'In Theatres'
    case 'ott':
      return ottPlatform ? `OTT • ${ottPlatform}` : 'On OTT'
    default:
      return 'Released'
  }
}

export function extractYouTubeEmbedUrl(url?: string): string | null {
  if (!url) return null
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{6,15})/)
  return match?.[1] ? `https://www.youtube-nocookie.com/embed/${match[1]}` : null
}
