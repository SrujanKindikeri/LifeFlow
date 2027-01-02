import mongoose, { Document, Model, Schema } from 'mongoose'

export type BoxOfficeTerritory = 'domestic' | 'worldwide' | 'overseas'
export type BoxOfficePeriod = 'today' | 'opening_day' | 'first_week' | 'weekend' | 'total'

export interface IBoxOfficeRecord extends Document {
  _id: mongoose.Types.ObjectId
  movieId: mongoose.Types.ObjectId
  movieSlug: string
  movieTitle: string
  industry: string
  language: string
  amount: number
  currency: string
  territory: BoxOfficeTerritory
  period: BoxOfficePeriod
  budget: number | null
  reportingDate: string // YYYY-MM-DD
  sourceName: string
  verificationStatus: 'verified' | 'estimate'
  archived: boolean
  notes: string
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const BoxOfficeRecordSchema = new Schema<IBoxOfficeRecord>(
  {
    movieId: { type: Schema.Types.ObjectId, ref: 'CinemaMovie', required: true, index: true },
    movieSlug: { type: String, required: true, trim: true, maxlength: 160 },
    movieTitle: { type: String, required: true, trim: true, maxlength: 240 },
    industry: { type: String, default: '', trim: true, maxlength: 80 },
    language: { type: String, required: true, trim: true, maxlength: 40, index: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', trim: true, maxlength: 12 },
    territory: {
      type: String,
      enum: ['domestic', 'worldwide', 'overseas'],
      required: true,
      index: true,
    },
    period: {
      type: String,
      enum: ['today', 'opening_day', 'first_week', 'weekend', 'total'],
      required: true,
      index: true,
    },
    budget: { type: Number, default: null, min: 0 },
    reportingDate: { type: String, required: true, trim: true, maxlength: 20, index: true },
    sourceName: { type: String, required: true, trim: true, maxlength: 140 },
    verificationStatus: {
      type: String,
      enum: ['verified', 'estimate'],
      default: 'estimate',
      index: true,
    },
    archived: { type: Boolean, default: false, index: true },
    notes: { type: String, default: '', trim: true, maxlength: 600 },
    updatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'boxofficerecords',
  },
)

BoxOfficeRecordSchema.index({ archived: 1, territory: 1, period: 1, amount: -1 })
BoxOfficeRecordSchema.index({ movieId: 1, reportingDate: -1 })

const BoxOfficeRecord: Model<IBoxOfficeRecord> =
  mongoose.models.BoxOfficeRecord ||
  mongoose.model<IBoxOfficeRecord>('BoxOfficeRecord', BoxOfficeRecordSchema)

export default BoxOfficeRecord
