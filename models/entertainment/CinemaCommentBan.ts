import mongoose, { Document, Model, Schema } from 'mongoose'

export interface ICinemaCommentBan extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  userName: string
  reason: string
  suspendedUntil: Date | null
  active: boolean
  bannedBy: string
  createdAt: Date
  updatedAt: Date
}

const CinemaCommentBanSchema = new Schema<ICinemaCommentBan>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    userName: { type: String, default: '', trim: true, maxlength: 140 },
    reason: { type: String, required: true, trim: true, maxlength: 600 },
    suspendedUntil: { type: Date, default: null },
    active: { type: Boolean, default: true, index: true },
    bannedBy: { type: String, required: true, trim: true, maxlength: 120 },
  },
  {
    timestamps: true,
    collection: 'cinemacommentbans',
  },
)

const CinemaCommentBan: Model<ICinemaCommentBan> =
  mongoose.models.CinemaCommentBan ||
  mongoose.model<ICinemaCommentBan>('CinemaCommentBan', CinemaCommentBanSchema)

export default CinemaCommentBan
