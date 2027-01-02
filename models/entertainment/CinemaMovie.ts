import mongoose, { Document, Model, Schema } from 'mongoose'

export type CinemaLanguage =
  | 'Telugu'
  | 'Tamil'
  | 'Hindi'
  | 'Malayalam'
  | 'Kannada'
  | 'Hollywood'
  | 'International'

export type CinemaReleaseStatus =
  | 'upcoming'
  | 'in_theaters'
  | 'ott'
  | 'released'
  | 'delayed'
  | 'cancelled'

export interface ICinemaCastMember {
  name: string
  character?: string
  profileUrl?: string
}

export interface ICinemaBoxOffice {
  domesticCollection: number | null
  worldwideCollection: number | null
  openingDayCollection: number | null
  budget: number | null
  currency: string
  isEstimate: boolean
  sourceName: string
  reportedAt: Date | null
}

export interface ICinemaMovie extends Document {
  _id: mongoose.Types.ObjectId
  slug: string
  tmdbId?: number | null
  title: string
  originalTitle: string
  tagline: string
  overview: string
  posterUrl: string
  backdropUrl: string
  posterGradient: string
  releaseDate: string // YYYY-MM-DD or ''
  releaseYear: number
  languageCode: string // te, ta, hi, ml, kn, en, etc.
  language: CinemaLanguage
  industry: string
  region: 'Indian' | 'International'
  genres: string[]
  cast: ICinemaCastMember[]
  director: string
  runtimeMinutes: number
  trailerUrl: string
  releaseStatus: CinemaReleaseStatus
  ottPlatform: string
  popularity: number
  trendingScore: number
  tmdbRating: number
  tmdbVoteCount: number
  communityRatingAvg: number
  communityRatingCount: number
  interestedCount: number
  watchlistCount: number
  notInterestedCount: number
  featured: boolean
  enabled: boolean
  adminEditedReleaseDate: boolean
  boxOfficeOverride: boolean
  boxOffice: ICinemaBoxOffice
  sourceAttribution: string
  lastSyncedAt: Date | null
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const CinemaCastSchema = new Schema<ICinemaCastMember>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    character: { type: String, default: '', trim: true, maxlength: 120 },
    profileUrl: { type: String, default: '', trim: true, maxlength: 500 },
  },
  { _id: false },
)

const CinemaBoxOfficeSchema = new Schema<ICinemaBoxOffice>(
  {
    domesticCollection: { type: Number, default: null },
    worldwideCollection: { type: Number, default: null },
    openingDayCollection: { type: Number, default: null },
    budget: { type: Number, default: null },
    currency: { type: String, default: 'USD', trim: true, maxlength: 12 },
    isEstimate: { type: Boolean, default: true },
    sourceName: { type: String, default: '', trim: true, maxlength: 120 },
    reportedAt: { type: Date, default: null },
  },
  { _id: false },
)

const CinemaMovieSchema = new Schema<ICinemaMovie>(
  {
    slug: { type: String, required: true, unique: true, trim: true, maxlength: 160 },
    tmdbId: { type: Number, default: undefined },
    title: { type: String, required: true, trim: true, maxlength: 240 },
    originalTitle: { type: String, default: '', trim: true, maxlength: 240 },
    tagline: { type: String, default: '', trim: true, maxlength: 400 },
    overview: { type: String, default: '', trim: true, maxlength: 4000 },
    posterUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    backdropUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    posterGradient: {
      type: String,
      default: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)',
      maxlength: 300,
    },
    releaseDate: { type: String, default: '', trim: true, maxlength: 20, index: true },
    releaseYear: { type: Number, default: 2026, min: 1900, max: 2100 },
    languageCode: { type: String, default: 'en', trim: true, maxlength: 12 },
    language: {
      type: String,
      enum: ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'],
      default: 'Hollywood',
      index: true,
    },
    industry: { type: String, default: '', trim: true, maxlength: 80, index: true },
    region: { type: String, enum: ['Indian', 'International'], default: 'International', index: true },
    genres: { type: [String], default: [], index: true },
    cast: { type: [CinemaCastSchema], default: [] },
    director: { type: String, default: 'TBA', trim: true, maxlength: 140 },
    runtimeMinutes: { type: Number, default: 0, min: 0, max: 1000 },
    trailerUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    releaseStatus: {
      type: String,
      enum: ['upcoming', 'in_theaters', 'ott', 'released', 'delayed', 'cancelled'],
      default: 'released',
      index: true,
    },
    ottPlatform: { type: String, default: '', trim: true, maxlength: 80 },
    popularity: { type: Number, default: 0, index: true },
    trendingScore: { type: Number, default: 0, index: true },
    tmdbRating: { type: Number, default: 0, min: 0, max: 10 },
    tmdbVoteCount: { type: Number, default: 0, min: 0 },
    communityRatingAvg: { type: Number, default: 0, min: 0, max: 10 },
    communityRatingCount: { type: Number, default: 0, min: 0 },
    interestedCount: { type: Number, default: 0, min: 0 },
    watchlistCount: { type: Number, default: 0, min: 0 },
    notInterestedCount: { type: Number, default: 0, min: 0 },
    featured: { type: Boolean, default: false, index: true },
    enabled: { type: Boolean, default: true, index: true },
    adminEditedReleaseDate: { type: Boolean, default: false },
    boxOfficeOverride: { type: Boolean, default: false },
    boxOffice: { type: CinemaBoxOfficeSchema, default: () => ({}) },
    sourceAttribution: { type: String, default: 'TMDB', trim: true, maxlength: 120 },
    lastSyncedAt: { type: Date, default: null },
    updatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'cinemamovies',
  },
)

CinemaMovieSchema.index(
  { tmdbId: 1 },
  { unique: true, partialFilterExpression: { tmdbId: { $type: 'number' } } },
)
CinemaMovieSchema.index({ enabled: 1, trendingScore: -1, popularity: -1 })
CinemaMovieSchema.index({ enabled: 1, releaseStatus: 1, releaseDate: 1 })
CinemaMovieSchema.index({ enabled: 1, language: 1, releaseDate: -1 })

const CinemaMovie: Model<ICinemaMovie> =
  mongoose.models.CinemaMovie ||
  mongoose.model<ICinemaMovie>('CinemaMovie', CinemaMovieSchema)

export default CinemaMovie
