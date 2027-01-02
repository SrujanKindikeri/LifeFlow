import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IMovieComment extends Document {
  _id: mongoose.Types.ObjectId
  reviewId: mongoose.Types.ObjectId
  movieId: mongoose.Types.ObjectId
  movieTitle: string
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
  moderationStatus: 'visible' | 'pending' | 'hidden'
  moderationNote: string | null
  moderatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const MovieCommentSchema = new Schema<IMovieComment>(
  {
    reviewId: { type: Schema.Types.ObjectId, ref: 'MovieReview', required: true, index: true },
    movieId: { type: Schema.Types.ObjectId, ref: 'CinemaMovie', required: true, index: true },
    movieTitle: { type: String, default: '', trim: true, maxlength: 240 },
    parentCommentId: { type: Schema.Types.ObjectId, ref: 'MovieComment', default: null, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userName: { type: String, required: true, trim: true, maxlength: 120 },
    userPublicId: { type: String, default: '', trim: true, maxlength: 40 },
    body: { type: String, required: true, trim: true, maxlength: 1200 },
    editedAt: { type: Date, default: null },
    likes: { type: [Schema.Types.ObjectId], default: [] },
    likeCount: { type: Number, default: 0, min: 0 },
    reportedBy: { type: [Schema.Types.ObjectId], default: [] },
    reportCount: { type: Number, default: 0, min: 0, index: true },
    moderationStatus: {
      type: String,
      enum: ['visible', 'pending', 'hidden'],
      default: 'visible',
      index: true,
    },
    moderationNote: { type: String, default: null, maxlength: 1000 },
    moderatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'moviecomments',
  },
)

MovieCommentSchema.index({ reviewId: 1, moderationStatus: 1, createdAt: 1 })

const MovieComment: Model<IMovieComment> =
  mongoose.models.MovieComment ||
  mongoose.model<IMovieComment>('MovieComment', MovieCommentSchema)

export default MovieComment
