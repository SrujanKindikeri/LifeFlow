import mongoose, { Document, Model, Schema } from 'mongoose'

export type CalendarEventCategory =
  | 'personal'
  | 'class'
  | 'meeting'
  | 'appointment'
  | 'deadline'
  | 'work'
  | 'health'
  | 'other'

export type CalendarRecurrenceFrequency =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom'

export interface CalendarEventAttendee {
  name: string
  email?: string
  personId?: mongoose.Types.ObjectId | string
  lifeFlowId?: string
}

export interface CalendarRecurrenceRule {
  frequency: CalendarRecurrenceFrequency
  interval: number
  /** 0 = Sunday .. 6 = Saturday */
  daysOfWeek: number[]
  /** Inclusive YYYY-MM-DD end date, or null/undefined */
  endDate?: string | null
  /** Maximum occurrence count (1..365), or null/undefined */
  count?: number | null
}

export type CalendarReminderDeliveryStatus =
  | 'pending'
  | 'sent_in_app'
  | 'sent_push'
  | 'sent_to_smtp'
  | 'failed'
  | 'skipped'

export interface ICalendarEvent extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  title: string
  description?: string
  category: CalendarEventCategory
  color?: string
  location?: string
  /** UTC instant when initial occurrence starts */
  startAt: Date
  /** UTC instant when initial occurrence ends */
  endAt: Date
  /** Local date in event.timezone (YYYY-MM-DD) */
  startDate: string
  /** Local end date in event.timezone (YYYY-MM-DD) */
  endDate: string
  /** Local start time HH:MM (24h), omitted when allDay=true */
  startTime?: string
  /** Local end time HH:MM (24h), omitted when allDay=true */
  endTime?: string
  allDay: boolean
  timezone: string
  attendees: CalendarEventAttendee[]
  recurrence: CalendarRecurrenceRule
  /** YYYY-MM-DD dates deleted or overridden from a recurring master series */
  excludedDates: string[]
  /** Set on detached single-occurrence overrides edited from a recurring master */
  seriesMasterId?: mongoose.Types.ObjectId | null
  /** YYYY-MM-DD original occurrence date replaced by this detached override */
  occurrenceDate?: string | null
  /** Reminder offsets in minutes before event start (e.g. [15, 60]) */
  reminderMinutesBefore: number[]
  /** Keys "<occurrenceDate>:<minutesBefore>" already processed by scheduler */
  remindersSent: string[]
  lastReminderStatus?: CalendarReminderDeliveryStatus | null
  lastReminderAt?: Date | null
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const AttendeeSchema = new Schema<CalendarEventAttendee>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, trim: true, maxlength: 200 },
    personId: { type: Schema.Types.ObjectId, ref: 'Person' },
    lifeFlowId: { type: String, trim: true, maxlength: 20 },
  },
  { _id: false },
)

const RecurrenceSchema = new Schema<CalendarRecurrenceRule>(
  {
    frequency: {
      type: String,
      enum: ['none', 'daily', 'weekly', 'monthly', 'custom'],
      default: 'none',
    },
    interval: { type: Number, default: 1, min: 1, max: 365 },
    daysOfWeek: { type: [Number], default: [] },
    endDate: { type: String, default: null },
    count: { type: Number, default: null, min: 1, max: 365 },
  },
  { _id: false },
)

const CalendarEventSchema = new Schema<ICalendarEvent>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    category: {
      type: String,
      enum: ['personal', 'class', 'meeting', 'appointment', 'deadline', 'work', 'health', 'other'],
      default: 'personal',
    },
    color: { type: String, trim: true, maxlength: 16 },
    location: { type: String, trim: true, maxlength: 200, default: '' },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    startTime: { type: String },
    endTime: { type: String },
    allDay: { type: Boolean, default: false },
    timezone: { type: String, default: 'Asia/Kolkata', maxlength: 80 },
    attendees: { type: [AttendeeSchema], default: [] },
    recurrence: {
      type: RecurrenceSchema,
      default: () => ({ frequency: 'none', interval: 1, daysOfWeek: [], endDate: null, count: null }),
    },
    excludedDates: { type: [String], default: [] },
    seriesMasterId: { type: Schema.Types.ObjectId, ref: 'CalendarEvent', default: null },
    occurrenceDate: { type: String, default: null },
    reminderMinutesBefore: { type: [Number], default: [15] },
    remindersSent: { type: [String], default: [] },
    lastReminderStatus: {
      type: String,
      enum: ['pending', 'sent_in_app', 'sent_push', 'sent_to_smtp', 'failed', 'skipped', null],
      default: null,
    },
    lastReminderAt: { type: Date, default: null },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, index: true, sparse: true },
  },
  { timestamps: true },
)

CalendarEventSchema.index({ userId: 1, startDate: 1 })
CalendarEventSchema.index({ userId: 1, 'recurrence.frequency': 1, startDate: 1 })
CalendarEventSchema.index({ userId: 1, category: 1, startDate: 1 })
CalendarEventSchema.index({ userId: 1, seriesMasterId: 1, occurrenceDate: 1 }, {
  unique: true,
  partialFilterExpression: {
    seriesMasterId: { $type: 'objectId' },
    occurrenceDate: { $type: 'string' },
  },
})

const CalendarEvent: Model<ICalendarEvent> =
  mongoose.models.CalendarEvent ||
  mongoose.model<ICalendarEvent>('CalendarEvent', CalendarEventSchema)

export default CalendarEvent
