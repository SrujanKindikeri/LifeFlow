import mongoose, { Document, Model, Schema } from 'mongoose'

export type ListeningInviteStatus = 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'

export interface IListeningRoomInvitation extends Document {
  roomId: mongoose.Types.ObjectId
  roomCode: string
  roomName: string
  trackTitle: string
  inviterId: mongoose.Types.ObjectId
  inviterName: string
  inviteeId: mongoose.Types.ObjectId
  status: ListeningInviteStatus
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const ListeningRoomInvitationSchema = new Schema<IListeningRoomInvitation>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'ListeningRoom', required: true, index: true },
    roomCode: { type: String, required: true },
    roomName: { type: String, required: true, maxlength: 100 },
    trackTitle: { type: String, default: 'Listening Session', maxlength: 200 },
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

ListeningRoomInvitationSchema.index({ roomId: 1, inviteeId: 1, status: 1 })

const ListeningRoomInvitation: Model<IListeningRoomInvitation> =
  mongoose.models.ListeningRoomInvitation ||
  mongoose.model<IListeningRoomInvitation>(
    'ListeningRoomInvitation',
    ListeningRoomInvitationSchema,
  )

export default ListeningRoomInvitation
