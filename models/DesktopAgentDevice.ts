import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IDesktopAgentDevice extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  deviceId: string
  deviceName: string
  platform: string
  agentVersion: string
  deviceTokenHash: string
  tokenExpiresAt: Date
  revoked: boolean
  revokedAt?: Date | null
  lastHeartbeatAt?: Date | null
  lastSyncAt?: Date | null
  islandState: {
    enabled: boolean
    visible: boolean
    expanded: boolean
    defaultPosition: 'top-center' | 'top-left' | 'top-right' | 'bottom-right'
    position?: { x: number; y: number; displayId?: number } | null
    alwaysOnTop: boolean
    snapToEdge: boolean
    launchAtStartup: boolean
    shortcut: string
    themeMode: 'follow' | 'light' | 'dark'
    density: 'compact' | 'comfortable'
    visibleSections: string[]
  }
  monitoringState: {
    desktopFocusEnabled: boolean
    websiteTrackingEnabled: boolean
    trackingPaused: boolean
    systemHealthEnabled: boolean
    currentApp?: string | null
    currentCategory?: string | null
    isIdle: boolean
    timerStatus: 'idle' | 'running' | 'paused'
    timerSubject?: string | null
    timerElapsedSeconds: number
  }
  systemHealth?: {
    cpuPercent: number
    ramUsedMb: number
    ramTotalMb: number
    ramPercent: number
    diskFreeGb: number | null
    diskTotalGb: number | null
    batteryPercent: number | null
    batteryCharging: boolean | null
    networkOnline: boolean
    sampledAt: Date
  } | null
  createdAt: Date
  updatedAt: Date
}

const DesktopAgentDeviceSchema = new Schema<IDesktopAgentDevice>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true, trim: true, maxlength: 120 },
    deviceName: { type: String, required: true, trim: true, maxlength: 120 },
    platform: { type: String, default: 'win32', maxlength: 32 },
    agentVersion: { type: String, default: '0.2.0', maxlength: 32 },
    deviceTokenHash: { type: String, required: true },
    tokenExpiresAt: { type: Date, required: true },
    revoked: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
    lastHeartbeatAt: { type: Date, default: null },
    lastSyncAt: { type: Date, default: null },
    islandState: {
      type: {
        enabled: { type: Boolean, default: true },
        visible: { type: Boolean, default: true },
        expanded: { type: Boolean, default: false },
        defaultPosition: {
          type: String,
          enum: ['top-center', 'top-left', 'top-right', 'bottom-right'],
          default: 'top-center',
        },
        position: { type: Schema.Types.Mixed, default: null },
        alwaysOnTop: { type: Boolean, default: true },
        snapToEdge: { type: Boolean, default: true },
        launchAtStartup: { type: Boolean, default: false },
        shortcut: { type: String, default: 'CommandOrControl+Shift+Space' },
        themeMode: { type: String, enum: ['follow', 'light', 'dark'], default: 'follow' },
        density: { type: String, enum: ['compact', 'comfortable'], default: 'compact' },
        visibleSections: {
          type: [String],
          default: ['today', 'focus', 'study', 'tasks', 'ai'],
        },
      },
      default: () => ({}),
    },
    monitoringState: {
      type: {
        desktopFocusEnabled: { type: Boolean, default: false },
        websiteTrackingEnabled: { type: Boolean, default: false },
        trackingPaused: { type: Boolean, default: false },
        systemHealthEnabled: { type: Boolean, default: false },
        currentApp: { type: String, default: null },
        currentCategory: { type: String, default: null },
        isIdle: { type: Boolean, default: false },
        timerStatus: { type: String, enum: ['idle', 'running', 'paused'], default: 'idle' },
        timerSubject: { type: String, default: null },
        timerElapsedSeconds: { type: Number, default: 0 },
      },
      default: () => ({}),
    },
    systemHealth: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
)

DesktopAgentDeviceSchema.index({ userId: 1, deviceId: 1 }, { unique: true })

const DesktopAgentDevice: Model<IDesktopAgentDevice> =
  mongoose.models.DesktopAgentDevice ||
  mongoose.model<IDesktopAgentDevice>('DesktopAgentDevice', DesktopAgentDeviceSchema)

export default DesktopAgentDevice
