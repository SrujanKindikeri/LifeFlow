import mongoose, { Document, Model, Schema } from 'mongoose'

export type FriendStatus = 'pending' | 'accepted' | 'declined' | 'blocked'

export interface IEntertainmentFriend extends Document {
  requesterId: mongoose.Types.ObjectId
  recipientId: mongoose.Types.ObjectId
  status: FriendStatus
  createdAt: Date
  updatedAt: Date
}

const EntertainmentFriendSchema = new Schema<IEntertainmentFriend>(
  {
    requesterId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'blocked'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true },
)

EntertainmentFriendSchema.index({ requesterId: 1, recipientId: 1 }, { unique: true })
EntertainmentFriendSchema.index({ recipientId: 1, status: 1 })
EntertainmentFriendSchema.index({ requesterId: 1, status: 1 })

const EntertainmentFriend: Model<IEntertainmentFriend> =
  mongoose.models.EntertainmentFriend ||
  mongoose.model<IEntertainmentFriend>('EntertainmentFriend', EntertainmentFriendSchema)

export default EntertainmentFriend
