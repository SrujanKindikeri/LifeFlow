import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IEntertainmentContent extends Document {
  _id: mongoose.Types.ObjectId
  movieId: string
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
  posterUrl: string
  posterGradient: string
  accentColor: string
  featured: boolean
  enabled: boolean
  provider: string
  licenseRegion: string
  moderationNotes: string | null
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const EntertainmentContentSchema = new Schema<IEntertainmentContent>(
  {
    movieId: { type: String, required: true, unique: true, trim: true, maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    tagline: { type: String, default: '', trim: true, maxlength: 300 },
    overview: { type: String, default: '', trim: true, maxlength: 2000 },
    genres: { type: [String], default: [], index: true },
    releaseYear: { type: Number, default: 2025, min: 1900, max: 2100 },
    durationMinutes: { type: Number, default: 90, min: 1, max: 1000 },
    rating: { type: Number, default: 8.0, min: 0, max: 10 },
    director: { type: String, default: 'Unknown', trim: true, maxlength: 120 },
    cast: { type: [String], default: [] },
    streamUrl: { type: String, required: true, trim: true, maxlength: 1000 },
    posterUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    posterGradient: {
      type: String,
      default: 'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)',
      maxlength: 300,
    },
    accentColor: { type: String, default: '#2563eb', maxlength: 32 },
    featured: { type: Boolean, default: false, index: true },
    enabled: { type: Boolean, default: true, index: true },
    provider: { type: String, default: 'licensed_catalog', trim: true, maxlength: 80 },
    licenseRegion: { type: String, default: 'GLOBAL', trim: true, maxlength: 40 },
    moderationNotes: { type: String, default: null, maxlength: 1000 },
    updatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'entertainmentcontents',
  },
)

EntertainmentContentSchema.index({ enabled: 1, featured: -1, updatedAt: -1 })

const EntertainmentContent: Model<IEntertainmentContent> =
  mongoose.models.EntertainmentContent ||
  mongoose.model<IEntertainmentContent>('EntertainmentContent', EntertainmentContentSchema)

export default EntertainmentContent
