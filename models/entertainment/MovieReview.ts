import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IMovieReviewComment {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  userName: string
  body: string
  createdAt: Date
}

export interface IMovieReview extends Document {
  _id: mongoose.Types.ObjectId
  movieId: mongoose.Types.ObjectId
  movieSlug: string
  movieTitle: string
  userId: mongoose.Types.ObjectId
  userName: string
  userPublicId: string
  rating: number
  title: string
  body: string
  hasSpoilers: boolean
  likes: mongoose.Types.ObjectId[]
  likeCount: number
  comments: IMovieReviewComment[]
  reportedBy: mongoose.Types.ObjectId[]
  reportCount: number
  moderationStatus: 'visible' | 'flagged' | 'hidden'
  moderationNote: string | null
  moderatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const MovieReviewCommentSchema = new Schema<IMovieReviewComment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 600 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
)

const MovieReviewSchema = new Schema<IMovieReview>(
  {
    movieId: { type: Schema.Types.ObjectId, ref: 'CinemaMovie', required: true, index: true },
    movieSlug: { type: String, required: true, trim: true, maxlength: 160, index: true },
    movieTitle: { type: String, required: true, trim: true, maxlength: 240 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userName: { type: String, required: true, trim: true, maxlength: 120 },
    userPublicId: { type: String, default: '', trim: true, maxlength: 40 },
    rating: { type: Number, required: true, min: 1, max: 10 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    hasSpoilers: { type: Boolean, default: false },
    likes: { type: [Schema.Types.ObjectId], default: [] },
    likeCount: { type: Number, default: 0, min: 0 },
    comments: { type: [MovieReviewCommentSchema], default: [] },
    reportedBy: { type: [Schema.Types.ObjectId], default: [] },
    reportCount: { type: Number, default: 0, min: 0, index: true },
    moderationStatus: {
      type: String,
      enum: ['visible', 'flagged', 'hidden'],
      default: 'visible',
      index: true,
    },
    moderationNote: { type: String, default: null, maxlength: 1000 },
    moderatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'moviereviews',
  },
)

MovieReviewSchema.index({ movieId: 1, userId: 1 }, { unique: true })
MovieReviewSchema.index({ moderationStatus: 1, createdAt: -1 })

const MovieReview: Model<IMovieReview> =
  mongoose.models.MovieReview ||
  mongoose.model<IMovieReview>('MovieReview', MovieReviewSchema)

export default MovieReview
