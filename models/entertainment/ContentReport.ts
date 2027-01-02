import mongoose, { Document, Model, Schema } from 'mongoose'

export type CinemaReportTargetType =
  | 'movie_review'
  | 'movie_comment'
  | 'industry_article'
  | 'article_comment'

export interface IContentReport extends Document {
  _id: mongoose.Types.ObjectId
  targetType: CinemaReportTargetType
  targetId: mongoose.Types.ObjectId
  targetTitle: string
  reporterUserId: mongoose.Types.ObjectId
  reporterName: string
  reason: string
  status: 'open' | 'resolved' | 'dismissed'
  resolutionNote: string | null
  resolvedBy: string | null
  resolvedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const ContentReportSchema = new Schema<IContentReport>(
  {
    targetType: {
      type: String,
      enum: ['movie_review', 'movie_comment', 'industry_article', 'article_comment'],
      required: true,
      index: true,
    },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    targetTitle: { type: String, default: '', trim: true, maxlength: 300 },
    reporterUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reporterName: { type: String, required: true, trim: true, maxlength: 120 },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ['open', 'resolved', 'dismissed'],
      default: 'open',
      index: true,
    },
    resolutionNote: { type: String, default: null, maxlength: 1000 },
    resolvedBy: { type: String, default: null },
    resolvedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    collection: 'cinemacontentreports',
  },
)

ContentReportSchema.index({ targetType: 1, targetId: 1, reporterUserId: 1 }, { unique: true })
ContentReportSchema.index({ status: 1, createdAt: -1 })

const ContentReport: Model<IContentReport> =
  mongoose.models.ContentReport ||
  mongoose.model<IContentReport>('ContentReport', ContentReportSchema)

export default ContentReport
