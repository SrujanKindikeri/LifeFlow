import mongoose, { Document, Model, Schema } from 'mongoose'

export type MovieInterestType = 'interested' | 'not_interested'

export interface IMovieInterest extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  movieId: mongoose.Types.ObjectId
  movieSlug: string
  interestType: MovieInterestType
  notifyOnRelease: boolean
  createdAt: Date
  updatedAt: Date
}

const MovieInterestSchema = new Schema<IMovieInterest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    movieId: { type: Schema.Types.ObjectId, ref: 'CinemaMovie', required: true, index: true },
    movieSlug: { type: String, required: true, trim: true, maxlength: 160 },
    interestType: {
      type: String,
      enum: ['interested', 'not_interested'],
      required: true,
      index: true,
    },
    notifyOnRelease: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    collection: 'movieinterests',
  },
)

MovieInterestSchema.index({ userId: 1, movieId: 1 }, { unique: true })
MovieInterestSchema.index({ movieId: 1, interestType: 1, createdAt: -1 })

const MovieInterest: Model<IMovieInterest> =
  mongoose.models.MovieInterest ||
  mongoose.model<IMovieInterest>('MovieInterest', MovieInterestSchema)

export default MovieInterest
