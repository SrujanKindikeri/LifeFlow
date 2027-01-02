import mongoose, { Document, Model, Schema } from 'mongoose'

export interface ICinemaAuditLog extends Document {
  _id: mongoose.Types.ObjectId
  actorId: string
  actorName: string
  actorRole: string
  action: string
  entityType: string
  entityId: string
  entityLabel: string
  details: Record<string, unknown>
  createdAt: Date
}

const CinemaAuditLogSchema = new Schema<ICinemaAuditLog>(
  {
    actorId: { type: String, required: true, trim: true, maxlength: 120 },
    actorName: { type: String, required: true, trim: true, maxlength: 140 },
    actorRole: { type: String, required: true, trim: true, maxlength: 80 },
    action: { type: String, required: true, trim: true, maxlength: 120, index: true },
    entityType: { type: String, required: true, trim: true, maxlength: 80, index: true },
    entityId: { type: String, required: true, trim: true, maxlength: 120 },
    entityLabel: { type: String, default: '', trim: true, maxlength: 300 },
    details: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'cinemaauditlogs',
  },
)

CinemaAuditLogSchema.index({ createdAt: -1 })

const CinemaAuditLog: Model<ICinemaAuditLog> =
  mongoose.models.CinemaAuditLog ||
  mongoose.model<ICinemaAuditLog>('CinemaAuditLog', CinemaAuditLogSchema)

export default CinemaAuditLog
