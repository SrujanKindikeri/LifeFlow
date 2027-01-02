import mongoose, { Document, Model, Schema } from 'mongoose'

export type DataSourceHealthStatus = 'healthy' | 'degraded' | 'unconfigured' | 'error'

export interface ICinemaDataSourceStatus extends Document {
  _id: mongoose.Types.ObjectId
  providerKey: string
  name: string
  status: DataSourceHealthStatus
  lastRunAt: Date | null
  lastSuccessAt: Date | null
  lastError: string | null
  recordsSynced: number
  totalRecords: number
  updatedAt: Date
}

const CinemaDataSourceStatusSchema = new Schema<ICinemaDataSourceStatus>(
  {
    providerKey: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    status: {
      type: String,
      enum: ['healthy', 'degraded', 'unconfigured', 'error'],
      default: 'unconfigured',
    },
    lastRunAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 1000 },
    recordsSynced: { type: Number, default: 0, min: 0 },
    totalRecords: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    collection: 'cinemadatasourcestatuses',
  },
)

const CinemaDataSourceStatus: Model<ICinemaDataSourceStatus> =
  mongoose.models.CinemaDataSourceStatus ||
  mongoose.model<ICinemaDataSourceStatus>('CinemaDataSourceStatus', CinemaDataSourceStatusSchema)

export default CinemaDataSourceStatus
