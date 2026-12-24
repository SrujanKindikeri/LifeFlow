export interface EntertainmentMovie {
  id: string
  title: string
  tagline: string
  overview: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  rating: number
  director: string
  cast: string[]
  streamUrl: string
  accentColor: string
  posterGradient: string
  featured?: boolean
}

// Demo/sample movies removed; populated only from real catalog sources when configured.
export const ENTERTAINMENT_CATALOG: EntertainmentMovie[] = []

export const ALL_ENTERTAINMENT_GENRES: string[] = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'Mystery',
  'Sci-Fi',
  'Thriller',
]

export function getMovieById(id: string): EntertainmentMovie | undefined {
  return ENTERTAINMENT_CATALOG.find((m) => m.id === id)
}

export function searchCatalog(options?: { q?: string; genre?: string }): EntertainmentMovie[] {
  const q = options?.q?.trim().toLowerCase() ?? ''
  const genre = options?.genre?.trim() ?? ''
  return ENTERTAINMENT_CATALOG.filter((m) => {
    const matchesGenre = !genre || genre === 'All' || m.genres.includes(genre)
    const matchesQuery =
      !q ||
      m.title.toLowerCase().includes(q) ||
      m.tagline.toLowerCase().includes(q) ||
      m.overview.toLowerCase().includes(q) ||
      m.director.toLowerCase().includes(q) ||
      m.genres.some((g) => g.toLowerCase().includes(q))
    return matchesGenre && matchesQuery
  })
}
