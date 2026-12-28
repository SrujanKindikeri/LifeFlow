import mongoose, { Document, Model, Schema } from 'mongoose'

export type EmailAttendanceAction = 'present' | 'absent' | 'choose' | 'daily_timetable'

export interface IAttendanceEmailToken extends Document {
  _id: mongoose.Types.ObjectId
  tokenHash: string
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  timetableEntryId?: mongoose.Types.ObjectId | null
  date: string // YYYY-MM-DD in student's timezone
  subjectCode: string
  subjectName?: string
  startTime: string
  endTime: string
  facultyName?: string
  roomNumber?: string
  permittedAction: EmailAttendanceAction
  timezone: string
  emailNotificationId?: string | null
  expiresAt: Date
  usedAt?: Date | null
  usedStatus?: 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave' | null
  usedIp?: string
  usedUserAgent?: string
  createdAt: Date
  updatedAt: Date
}

const AttendanceEmailTokenSchema = new Schema<IAttendanceEmailToken>(
  {
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true },
    timetableEntryId: {
      type: Schema.Types.ObjectId,
      ref: 'AcademicTimetableEntry',
      required: false,
      default: null,
    },
    date: { type: String, required: true, maxlength: 10 },
    subjectCode: { type: String, default: 'DAILY', uppercase: true, maxlength: 32 },
    subjectName: { type: String, maxlength: 140 },
    startTime: { type: String, default: '00:00', maxlength: 5 },
    endTime: { type: String, default: '23:59', maxlength: 5 },
    facultyName: { type: String, maxlength: 120 },
    roomNumber: { type: String, maxlength: 60 },
    permittedAction: {
      type: String,
      enum: ['present', 'absent', 'choose', 'daily_timetable'],
      default: 'choose',
    },
    timezone: { type: String, default: 'Asia/Kolkata', maxlength: 64 },
    emailNotificationId: { type: String, maxlength: 160, default: null },
    expiresAt: { type: Date, required: true, index: true },
    usedAt: { type: Date, default: null },
    usedStatus: {
      type: String,
      enum: ['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave', null],
      default: null,
    },
    usedIp: { type: String, maxlength: 100 },
    usedUserAgent: { type: String, maxlength: 300 },
  },
  { timestamps: true },
)

AttendanceEmailTokenSchema.index({ userId: 1, timetableEntryId: 1, date: 1 })

const AttendanceEmailToken: Model<IAttendanceEmailToken> =
  mongoose.models.AttendanceEmailToken ||
  mongoose.model<IAttendanceEmailToken>('AttendanceEmailToken', AttendanceEmailTokenSchema)

export default AttendanceEmailToken
