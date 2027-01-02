import mongoose, { Document, Model, Schema } from 'mongoose'

export type CinemaNewsCategory =
  | 'announcements'
  | 'casting'
  | 'celebrities'
  | 'release_dates'
  | 'ott'
  | 'box_office'
  | 'awards'

export interface ICinemaNewsArticle extends Document {
  _id: mongoose.Types.ObjectId
  externalId: string
  title: string
  summary: string
  url: string
  sourceName: string
  category: CinemaNewsCategory
  imageUrl: string
  publishedAt: Date
  moderationStatus: 'approved' | 'hidden'
  featured: boolean
  moderationNote: string | null
  moderatedBy: string | null
  syncedAt: Date
  createdAt: Date
  updatedAt: Date
}

const CinemaNewsArticleSchema = new Schema<ICinemaNewsArticle>(
  {
    externalId: { type: String, required: true, unique: true, trim: true, maxlength: 200 },
    title: { type: String, required: true, trim: true, maxlength: 400 },
    summary: { type: String, default: '', trim: true, maxlength: 2000 },
    url: { type: String, required: true, unique: true, trim: true, maxlength: 1000 },
    sourceName: { type: String, required: true, trim: true, maxlength: 140 },
    category: {
      type: String,
      enum: [
        'announcements',
        'casting',
        'celebrities',
        'release_dates',
        'ott',
        'box_office',
        'awards',
      ],
      default: 'announcements',
      index: true,
    },
    imageUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    publishedAt: { type: Date, required: true, index: true },
    moderationStatus: {
      type: String,
      enum: ['approved', 'hidden'],
      default: 'approved',
      index: true,
    },
    featured: { type: Boolean, default: false, index: true },
    moderationNote: { type: String, default: null, maxlength: 1000 },
    moderatedBy: { type: String, default: null },
    syncedAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
    collection: 'cinemanewsarticles',
  },
)

CinemaNewsArticleSchema.index({ moderationStatus: 1, publishedAt: -1 })

const CinemaNewsArticle: Model<ICinemaNewsArticle> =
  mongoose.models.CinemaNewsArticle ||
  mongoose.model<ICinemaNewsArticle>('CinemaNewsArticle', CinemaNewsArticleSchema)

export default CinemaNewsArticle
