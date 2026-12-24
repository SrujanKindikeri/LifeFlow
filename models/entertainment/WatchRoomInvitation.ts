import mongoose, { Document, Model, Schema } from 'mongoose'

export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'

export interface IWatchRoomInvitation extends Document {
  roomId: mongoose.Types.ObjectId
  roomCode: string
  roomName: string
  movieTitle: string
  inviterId: mongoose.Types.ObjectId
  inviterName: string
  inviteeId: mongoose.Types.ObjectId
  status: InvitationStatus
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const WatchRoomInvitationSchema = new Schema<IWatchRoomInvitation>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'WatchRoom', required: true, index: true },
    roomCode: { type: String, required: true },
    roomName: { type: String, required: true, maxlength: 100 },
    movieTitle: { type: String, required: true, maxlength: 200 },
    inviterId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    inviterName: { type: String, required: true, maxlength: 100 },
    inviteeId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'cancelled', 'expired'],
      default: 'pending',
      index: true,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true },
)

WatchRoomInvitationSchema.index({ roomId: 1, inviteeId: 1, status: 1 })

const WatchRoomInvitation: Model<IWatchRoomInvitation> =
  mongoose.models.WatchRoomInvitation ||
  mongoose.model<IWatchRoomInvitation>('WatchRoomInvitation', WatchRoomInvitationSchema)

export default WatchRoomInvitation
