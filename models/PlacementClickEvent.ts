import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IPlacementClickEvent extends Document {
  placementId: string
  userId: string
  lifeFlowId?: string
  targetHost: string
  targetUrl: string
  clickedAt: Date
  createdAt: Date
  updatedAt: Date
}

const PlacementClickEventSchema = new Schema<IPlacementClickEvent>(
  {
    placementId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    lifeFlowId: { type: String, trim: true },
    targetHost: { type: String, required: true, trim: true, maxlength: 200 },
    targetUrl: { type: String, required: true, trim: true, maxlength: 500 },
    clickedAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: true },
)

PlacementClickEventSchema.index({ placementId: 1, clickedAt: -1 })
PlacementClickEventSchema.index({ placementId: 1, userId: 1, clickedAt: -1 })

export const PlacementClickEvent: Model<IPlacementClickEvent> =
  mongoose.models.PlacementClickEvent ||
  mongoose.model<IPlacementClickEvent>('PlacementClickEvent', PlacementClickEventSchema)
