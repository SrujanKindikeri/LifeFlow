import mongoose, { Document, Model, Schema } from 'mongoose'

export type AttendancePromptStatus =
  | 'pending'
  | 'present'
  | 'absent'
  | 'excused'
  | 'cancelled'
  | 'holiday'
  | 'duty_leave'
  | 'snoozed'

export interface IAttendancePrompt extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  timetableEntryId: mongoose.Types.ObjectId
  subjectId?: mongoose.Types.ObjectId | null
  semesterId?: mongoose.Types.ObjectId | null
  subjectCode: string
  subjectName?: string
  date: string // YYYY-MM-DD
  startTime: string // HH:MM
  endTime: string // HH:MM
  classType: 'L' | 'P' | 'T'
  roomNumber?: string
  facultyName?: string
  uniqueSessionKey: string
  status: AttendancePromptStatus
  scheduledNotifyAt: Date
  notificationSentAt?: Date | null
  snoozeCount: number
  respondedAt?: Date | null
  attendanceSessionId?: mongoose.Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const AttendancePromptSchema = new Schema<IAttendancePrompt>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    timetableEntryId: { type: Schema.Types.ObjectId, ref: 'AcademicTimetableEntry', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    subjectName: { type: String, trim: true, maxlength: 140 },
    date: { type: String, required: true, maxlength: 10 },
    startTime: { type: String, required: true, maxlength: 5 },
    endTime: { type: String, required: true, maxlength: 5 },
    classType: { type: String, enum: ['L', 'P', 'T'], default: 'L' },
    roomNumber: { type: String, trim: true, maxlength: 60 },
    facultyName: { type: String, trim: true, maxlength: 120 },
    uniqueSessionKey: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending', 'present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave', 'snoozed'],
      default: 'pending',
      index: true,
    },
    scheduledNotifyAt: { type: Date, required: true, index: true },
    notificationSentAt: { type: Date, default: null },
    snoozeCount: { type: Number, default: 0, min: 0 },
    respondedAt: { type: Date, default: null },
    attendanceSessionId: { type: Schema.Types.ObjectId, ref: 'AttendanceSession', default: null },
  },
  { timestamps: true },
)

AttendancePromptSchema.index({ userId: 1, date: 1, status: 1 })
AttendancePromptSchema.index({ status: 1, scheduledNotifyAt: 1 })

const AttendancePrompt: Model<IAttendancePrompt> =
  mongoose.models.AttendancePrompt ||
  mongoose.model<IAttendancePrompt>('AttendancePrompt', AttendancePromptSchema)

export default AttendancePrompt
