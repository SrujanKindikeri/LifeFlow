import mongoose, { Document, Model, Schema } from 'mongoose'

export type RoomPrivacy = 'private' | 'friends' | 'invite_only' | 'public'
export type RoomSourceType =
  | 'catalog'
  | 'custom_url'
  | 'local_file'
  | 'screen_share'
  | 'youtube'
  | 'vimeo'
  | 'dailymotion'
  | 'hls'
  | 'dash'
export type LocalFileStatus = 'none' | 'matched' | 'mismatched'

export interface IYouTubeRequest {
  requestId: string
  videoId: string
  playlistId?: string
  title: string
  thumbnailUrl: string
  requestedByUserId: string
  requestedByName: string
  status: 'pending' | 'accepted' | 'rejected'
  createdAt: Date
}

export interface IRoomParticipant {
  userId: string
  name: string
  publicId: string
  avatar: string | null
  role: 'host' | 'guest'
  joinedAt: Date
  lastSeenAt: Date
  micOn: boolean
  camOn: boolean
  localFileStatus?: LocalFileStatus
  localFileName?: string
  localFileSize?: number
  localFileHash?: string
}

export interface IWatchRoom extends Document {
  roomCode: string
  name: string
  hostId: mongoose.Types.ObjectId
  sourceType: RoomSourceType
  movieId: string
  movieTitle: string
  streamUrl: string
  posterGradient: string
  localFile?: {
    fileName?: string
    fileSize?: number
    sha256?: string
  }
  youtube?: {
    videoId?: string
    playlistId?: string
    title?: string
    thumbnailUrl?: string
    sharedByUserId?: string
    sharedByName?: string
  }
  sharedVideo?: {
    provider: string
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
    durationSeconds?: number
    sharedByUserId?: string
    sharedByName?: string
  }
  allowSharedControl: boolean
  youtubeRequests: IYouTubeRequest[]
  privacy: RoomPrivacy
  isActive: boolean
  participants: IRoomParticipant[]
  playback: {
    seq: number
    isPlaying: boolean
    currentTime: number
    playbackRate: number
    updatedAt: Date
    updatedBy: string
  }
  createdAt: Date
  updatedAt: Date
}

const RoomParticipantSchema = new Schema<IRoomParticipant>(
  {
    userId: { type: String, required: true },
    name: { type: String, required: true },
    publicId: { type: String, default: '' },
    avatar: { type: String, default: null },
    role: { type: String, enum: ['host', 'guest'], default: 'guest' },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    micOn: { type: Boolean, default: false },
    camOn: { type: Boolean, default: false },
    localFileStatus: {
      type: String,
      enum: ['none', 'matched', 'mismatched'],
      default: 'none',
    },
    localFileName: { type: String, maxlength: 260 },
    localFileSize: { type: Number, min: 0 },
    localFileHash: { type: String, maxlength: 128 },
  },
  { _id: false },
)

const WatchRoomSchema = new Schema<IWatchRoom>(
  {
    roomCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sourceType: {
      type: String,
      enum: [
        'catalog',
        'custom_url',
        'local_file',
        'screen_share',
        'youtube',
        'vimeo',
        'dailymotion',
        'hls',
        'dash',
      ],
      default: 'catalog',
    },
    movieId: { type: String, required: true, trim: true, maxlength: 120 },
    movieTitle: { type: String, required: true, trim: true, maxlength: 200 },
    streamUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    posterGradient: { type: String, default: 'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)' },
    localFile: {
      fileName: { type: String, maxlength: 260 },
      fileSize: { type: Number, min: 0 },
      sha256: { type: String, maxlength: 128 },
    },
    youtube: {
      videoId: { type: String, maxlength: 32 },
      playlistId: { type: String, maxlength: 128 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500 },
      sharedByUserId: { type: String, maxlength: 64 },
      sharedByName: { type: String, maxlength: 80 },
    },
    sharedVideo: {
      provider: { type: String, maxlength: 32 },
      videoId: { type: String, maxlength: 64 },
      playlistId: { type: String, maxlength: 128 },
      url: { type: String, maxlength: 1000 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500 },
      durationSeconds: { type: Number, min: 0 },
      sharedByUserId: { type: String, maxlength: 64 },
      sharedByName: { type: String, maxlength: 80 },
    },
    allowSharedControl: { type: Boolean, default: false },
    youtubeRequests: {
      type: [
        new Schema<IYouTubeRequest>(
          {
            requestId: { type: String, required: true },
            videoId: { type: String, required: true, maxlength: 32 },
            title: { type: String, required: true, maxlength: 200 },
            thumbnailUrl: { type: String, default: '', maxlength: 500 },
            requestedByUserId: { type: String, required: true },
            requestedByName: { type: String, required: true, maxlength: 80 },
            status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    privacy: {
      type: String,
      enum: ['private', 'friends', 'invite_only', 'public'],
      default: 'friends',
    },
    isActive: { type: Boolean, default: true, index: true },
    participants: { type: [RoomParticipantSchema], default: [] },
    playback: {
      seq: { type: Number, default: 0 },
      isPlaying: { type: Boolean, default: false },
      currentTime: { type: Number, default: 0, min: 0 },
      playbackRate: { type: Number, default: 1, min: 0.25, max: 2 },
      updatedAt: { type: Date, default: Date.now },
      updatedBy: { type: String, default: '' },
    },
  },
  { timestamps: true },
)

const existingWatchRoomModel = mongoose.models.WatchRoom
if (
  existingWatchRoomModel &&
  !existingWatchRoomModel.schema.path('sharedVideo.provider')
) {
  delete mongoose.models.WatchRoom
}

const WatchRoom: Model<IWatchRoom> =
  mongoose.models.WatchRoom || mongoose.model<IWatchRoom>('WatchRoom', WatchRoomSchema)

export default WatchRoom
