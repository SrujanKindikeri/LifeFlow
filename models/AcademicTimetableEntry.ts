import mongoose, { Document, Model, Schema } from 'mongoose'

export type TimetableClassType = 'L' | 'P' | 'T'

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

export interface IAcademicTimetableEntry extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId?: mongoose.Types.ObjectId | null
  subjectId?: mongoose.Types.ObjectId | null
  dayOfWeek: number // 0=Sunday .. 6=Saturday
  dayName: string
  startTime: string // HH:MM (24h)
  endTime: string // HH:MM (24h)
  subjectCode: string
  subjectName?: string
  roomNumber?: string
  facultyName?: string
  academicTerm?: string
  color?: string
  activeStartDate?: string
  activeEndDate?: string
  cancelledDates?: string[]
  classType: TimetableClassType
  groupCode?: string
  sourceDocumentId?: string
  sourceFilename?: string
  sourcePage?: number
  rawSourceText?: string
  extractionConfidence?: number
  calendarEventId?: mongoose.Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const AcademicTimetableEntrySchema = new Schema<IAcademicTimetableEntry>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    dayOfWeek: { type: Number, required: true, min: 0, max: 6 },
    dayName: {
      type: String,
      required: true,
      enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    },
    startTime: { type: String, required: true, trim: true, maxlength: 5 },
    endTime: { type: String, required: true, trim: true, maxlength: 5 },
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    subjectName: { type: String, trim: true, maxlength: 140 },
    roomNumber: { type: String, trim: true, maxlength: 60 },
    facultyName: { type: String, trim: true, maxlength: 120 },
    academicTerm: { type: String, trim: true, maxlength: 80 },
    color: { type: String, trim: true, maxlength: 20 },
    activeStartDate: { type: String, trim: true, maxlength: 10 },
    activeEndDate: { type: String, trim: true, maxlength: 10 },
    cancelledDates: { type: [String], default: [] },
    classType: { type: String, enum: ['L', 'P', 'T'], default: 'L' },
    groupCode: { type: String, trim: true, maxlength: 40 },
    sourceDocumentId: { type: String, trim: true, maxlength: 80 },
    sourceFilename: { type: String, trim: true, maxlength: 220 },
    sourcePage: { type: Number, min: 1, default: 1 },
    rawSourceText: { type: String, trim: true, maxlength: 600 },
    extractionConfidence: { type: Number, min: 0, max: 1, default: 1 },
    calendarEventId: { type: Schema.Types.ObjectId, ref: 'CalendarEvent', default: null },
  },
  { timestamps: true },
)

AcademicTimetableEntrySchema.index({ userId: 1, dayOfWeek: 1, startTime: 1 })
AcademicTimetableEntrySchema.index({ userId: 1, semesterId: 1, dayOfWeek: 1, startTime: 1 })

const AcademicTimetableEntry: Model<IAcademicTimetableEntry> =
  mongoose.models.AcademicTimetableEntry ||
  mongoose.model<IAcademicTimetableEntry>('AcademicTimetableEntry', AcademicTimetableEntrySchema)

export default AcademicTimetableEntry
