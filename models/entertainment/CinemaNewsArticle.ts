import mongoose, { Document, Model, Schema } from 'mongoose'

export type CinemaNewsCategory =
  | 'announcements'
  | 'casting'
  | 'celebrities'
  | 'production'
  | 'release_dates'
  | 'ott'
  | 'box_office'
  | 'awards'
  | 'industry'

export type NewsPublicationStatus = 'draft' | 'scheduled' | 'published' | 'archived'

export interface ICinemaNewsArticle extends Document {
  _id: mongoose.Types.ObjectId
  externalId: string
  title: string
  summary: string
  body: string
  url: string
  sourceName: string
  category: CinemaNewsCategory
  imageUrl: string
  authorType: 'rss' | 'admin'
  adminAuthorId: string | null
  status: NewsPublicationStatus
  scheduledFor: Date | null
  publishedAt: Date
  moderationStatus: 'approved' | 'hidden'
  featured: boolean
  viewCount: number
  likes: mongoose.Types.ObjectId[]
  likeCount: number
  commentCount: number
  shareCount: number
  reportedBy: mongoose.Types.ObjectId[]
  reportCount: number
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
    body: { type: String, default: '', trim: true, maxlength: 15000 },
    url: { type: String, required: true, unique: true, trim: true, maxlength: 1000 },
    sourceName: { type: String, required: true, trim: true, maxlength: 140 },
    category: {
      type: String,
      enum: [
        'announcements',
        'casting',
        'celebrities',
        'production',
        'release_dates',
        'ott',
        'box_office',
        'awards',
        'industry',
      ],
      default: 'announcements',
      index: true,
    },
    imageUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    authorType: { type: String, enum: ['rss', 'admin'], default: 'rss', index: true },
    adminAuthorId: { type: String, default: null },
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'published', 'archived'],
      default: 'published',
      index: true,
    },
    scheduledFor: { type: Date, default: null },
    publishedAt: { type: Date, required: true, index: true },
    moderationStatus: {
      type: String,
      enum: ['approved', 'hidden'],
      default: 'approved',
      index: true,
    },
    featured: { type: Boolean, default: false, index: true },
    viewCount: { type: Number, default: 0, min: 0 },
    likes: { type: [Schema.Types.ObjectId], default: [] },
    likeCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },
    shareCount: { type: Number, default: 0, min: 0 },
    reportedBy: { type: [Schema.Types.ObjectId], default: [] },
    reportCount: { type: Number, default: 0, min: 0 },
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
