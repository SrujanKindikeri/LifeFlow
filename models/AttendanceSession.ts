import mongoose, { Document, Model, Schema } from 'mongoose'

export type AttendanceRecordSource =
  | 'manual'
  | 'timetable_prompt'
  | 'official_import'
  | 'email'
  | 'gmail_email_action'
  | 'gmail_daily_attendance_page'

export interface IAttendanceAuditEntry {
  previousStatus?: string
  newStatus: string
  source?: string
  note?: string
  changedAt: Date
}

export interface IAttendanceSession extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  subjectId: mongoose.Types.ObjectId
  semesterId: mongoose.Types.ObjectId
  timetableEntryId?: mongoose.Types.ObjectId | null
  date: string // YYYY-MM-DD
  sessionLabel: string // e.g. 'Lecture 1', 'Lab', '09:00-09:50 (L)'
  startTime?: string
  endTime?: string
  classType?: 'L' | 'P' | 'T'
  roomNumber?: string
  facultyName?: string
  source: AttendanceRecordSource
  status: 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave'
  dutyLeaveStatus?: 'pending' | 'approved' | 'rejected' | null
  dutyLeaveReason?: string
  dutyLeaveDocumentUrl?: string
  dutyLeaveDocumentName?: string
  confirmedAt?: Date | null
  emailNotificationId?: string | null
  note?: string
  auditHistory: IAttendanceAuditEntry[]
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const AttendanceSessionSchema = new Schema<IAttendanceSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', required: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', required: true },
    timetableEntryId: { type: Schema.Types.ObjectId, ref: 'AcademicTimetableEntry', default: null },
    date: { type: String, required: true, maxlength: 10 },
    sessionLabel: { type: String, default: 'Session 1', trim: true, maxlength: 60 },
    startTime: { type: String, trim: true, maxlength: 5 },
    endTime: { type: String, trim: true, maxlength: 5 },
    classType: { type: String, enum: ['L', 'P', 'T'] },
    roomNumber: { type: String, trim: true, maxlength: 60 },
    facultyName: { type: String, trim: true, maxlength: 120 },
    source: {
      type: String,
      enum: [
        'manual',
        'timetable_prompt',
        'official_import',
        'email',
        'gmail_email_action',
        'gmail_daily_attendance_page',
      ],
      default: 'manual',
    },
    status: {
      type: String,
      enum: ['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave'],
      default: 'present',
    },
    dutyLeaveStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', null],
      default: null,
    },
    dutyLeaveReason: { type: String, trim: true, maxlength: 300 },
    dutyLeaveDocumentUrl: { type: String, trim: true, maxlength: 500 },
    dutyLeaveDocumentName: { type: String, trim: true, maxlength: 160 },
    confirmedAt: { type: Date, default: null },
    emailNotificationId: { type: String, trim: true, maxlength: 160, default: null },
    note: { type: String, trim: true, maxlength: 300 },
    auditHistory: {
      type: [
        new Schema(
          {
            previousStatus: { type: String },
            newStatus: { type: String, required: true },
            source: { type: String, maxlength: 40 },
            note: { type: String, maxlength: 300 },
            changedAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AttendanceSessionSchema.index(
  { userId: 1, subjectId: 1, date: 1, sessionLabel: 1 },
  { unique: true },
)
AttendanceSessionSchema.index({ userId: 1, semesterId: 1, date: -1 })

const AttendanceSession: Model<IAttendanceSession> =
  mongoose.models.AttendanceSession ||
  mongoose.model<IAttendanceSession>('AttendanceSession', AttendanceSessionSchema)

export default AttendanceSession
