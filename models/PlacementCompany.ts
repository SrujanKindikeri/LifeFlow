import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IPlacementCompany extends Document {
  _id: mongoose.Types.ObjectId
  name: string
  logoUrl?: string
  industry?: string
  website?: string
  location?: string
  description?: string
  contactName?: string
  contactEmail?: string
  contactPhone?: string
  isActive: boolean
  createdByAdminId: string
  createdAt: Date
  updatedAt: Date
}

const PlacementCompanySchema = new Schema<IPlacementCompany>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160, index: true },
    logoUrl: { type: String, trim: true, maxlength: 500 },
    industry: { type: String, trim: true, maxlength: 100 },
    website: { type: String, trim: true, maxlength: 300 },
    location: { type: String, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 2000 },
    contactName: { type: String, trim: true, maxlength: 120 },
    contactEmail: { type: String, trim: true, maxlength: 180 },
    contactPhone: { type: String, trim: true, maxlength: 40 },
    isActive: { type: Boolean, default: true },
    createdByAdminId: { type: String, required: true },
  },
  { timestamps: true },
)

const PlacementCompany: Model<IPlacementCompany> =
  mongoose.models.PlacementCompany ||
  mongoose.model<IPlacementCompany>('PlacementCompany', PlacementCompanySchema)

export default PlacementCompany
