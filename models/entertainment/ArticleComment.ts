import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IArticleComment extends Document {
  _id: mongoose.Types.ObjectId
  articleId: mongoose.Types.ObjectId
  articleTitle: string
  parentCommentId: mongoose.Types.ObjectId | null
  userId: mongoose.Types.ObjectId
  userName: string
  userPublicId: string
  body: string
  editedAt: Date | null
  likes: mongoose.Types.ObjectId[]
  likeCount: number
  reportedBy: mongoose.Types.ObjectId[]
  reportCount: number
  moderationStatus: 'visible' | 'hidden'
  moderationNote: string | null
  moderatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const ArticleCommentSchema = new Schema<IArticleComment>(
  {
    articleId: { type: Schema.Types.ObjectId, ref: 'CinemaNewsArticle', required: true, index: true },
    articleTitle: { type: String, default: '', trim: true, maxlength: 400 },
    parentCommentId: { type: Schema.Types.ObjectId, ref: 'ArticleComment', default: null, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userName: { type: String, required: true, trim: true, maxlength: 120 },
    userPublicId: { type: String, default: '', trim: true, maxlength: 40 },
    body: { type: String, required: true, trim: true, maxlength: 1200 },
    editedAt: { type: Date, default: null },
    likes: { type: [Schema.Types.ObjectId], default: [] },
    likeCount: { type: Number, default: 0, min: 0 },
    reportedBy: { type: [Schema.Types.ObjectId], default: [] },
    reportCount: { type: Number, default: 0, min: 0 },
    moderationStatus: {
      type: String,
      enum: ['visible', 'hidden'],
      default: 'visible',
      index: true,
    },
    moderationNote: { type: String, default: null, maxlength: 1000 },
    moderatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'articlecomments',
  },
)

ArticleCommentSchema.index({ articleId: 1, moderationStatus: 1, createdAt: 1 })

const ArticleComment: Model<IArticleComment> =
  mongoose.models.ArticleComment ||
  mongoose.model<IArticleComment>('ArticleComment', ArticleCommentSchema)

export default ArticleComment
