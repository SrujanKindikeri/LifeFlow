import mongoose, { Document, Model, Schema } from 'mongoose'

export type ListeningRoomPrivacy = 'private' | 'friends' | 'public'

export interface IListeningRoomParticipant {
  membershipId?: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  role: 'host' | 'listener'
  joinedAt: Date
  lastSeenAt: Date
}

export interface IListeningRoomPlaybackState {
  seq: number
  isPlaying: boolean
  currentTime: number
  playbackRate: number
  updatedAt: Date
  updatedBy: string
}

export interface IListeningRoomTrackInfo {
  trackKey: string
  sourceType?: 'local' | 'youtube'
  youtubeVideoId?: string
  youtubePlaylistId?: string
  youtubeUrl?: string
  thumbnailUrl?: string
  title: string
  artist: string
  album: string
  durationSeconds: number
  artworkGradient: string
}

export interface IListeningRoom extends Document {
  roomCode: string
  name: string
  hostId: mongoose.Types.ObjectId
  privacy: ListeningRoomPrivacy
  isActive: boolean
  currentTrack: IListeningRoomTrackInfo | null
  queue: IListeningRoomTrackInfo[]
  participants: IListeningRoomParticipant[]
  playback: IListeningRoomPlaybackState
  createdAt: Date
  updatedAt: Date
}

const TrackInfoSchema = new Schema<IListeningRoomTrackInfo>(
  {
    trackKey: { type: String, required: true, maxlength: 200 },
    sourceType: { type: String, enum: ['local', 'youtube'], default: 'local' },
    youtubeVideoId: { type: String, maxlength: 32, default: '' },
    youtubePlaylistId: { type: String, maxlength: 80, default: '' },
    youtubeUrl: { type: String, maxlength: 500, default: '' },
    thumbnailUrl: { type: String, maxlength: 500, default: '' },
    title: { type: String, required: true, maxlength: 200 },
    artist: { type: String, default: 'Unknown Artist', maxlength: 160 },
    album: { type: String, default: 'Local Library', maxlength: 160 },
    durationSeconds: { type: Number, min: 0, default: 0 },
    artworkGradient: {
      type: String,
      default: 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
    },
  },
  { _id: false },
)

const ListeningRoomParticipantSchema = new Schema<IListeningRoomParticipant>(
  {
    membershipId: {
      type: String,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: { type: String, required: true },
    name: { type: String, required: true, maxlength: 80 },
    publicId: { type: String, default: '' },
    avatar: { type: String, default: null },
    role: { type: String, enum: ['host', 'listener'], default: 'listener' },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { _id: false },
)

const ListeningRoomSchema = new Schema<IListeningRoom>(
  {
    roomCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    privacy: { type: String, enum: ['private', 'friends', 'public'], default: 'friends' },
    isActive: { type: Boolean, default: true, index: true },
    currentTrack: { type: TrackInfoSchema, default: null },
    queue: { type: [TrackInfoSchema], default: [] },
    participants: { type: [ListeningRoomParticipantSchema], default: [] },
    playback: {
      seq: { type: Number, default: 0 },
      isPlaying: { type: Boolean, default: false },
      currentTime: { type: Number, min: 0, default: 0 },
      playbackRate: { type: Number, min: 0.5, max: 2, default: 1 },
      updatedAt: { type: Date, default: Date.now },
      updatedBy: { type: String, default: '' },
    },
  },
  { timestamps: true },
)

const existingListeningRoomModel = mongoose.models.ListeningRoom
if (
  existingListeningRoomModel &&
  (!existingListeningRoomModel.schema.path('currentTrack.sourceType') ||
    !existingListeningRoomModel.schema.path('participants.membershipId'))
) {
  delete mongoose.models.ListeningRoom
}

const ListeningRoom: Model<IListeningRoom> =
  mongoose.models.ListeningRoom ||
  mongoose.model<IListeningRoom>('ListeningRoom', ListeningRoomSchema)

export default ListeningRoom
