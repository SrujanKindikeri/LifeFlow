import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IProjectMilestone {
  id: string
  title: string
  dueDate?: string
  completed: boolean
}

export interface IAcademicAssignment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  kind: 'assignment' | 'project'
  projectMode?: 'individual' | 'group'
  semesterId: mongoose.Types.ObjectId
  subjectId?: mongoose.Types.ObjectId | null
  title: string
  description?: string
  assignedDate?: string
  dueDate?: string
  status: 'pending' | 'in_progress' | 'submitted' | 'evaluated' | 'overdue'
  priority: 'low' | 'medium' | 'high'
  marksObtained?: number
  maxMarks?: number
  feedback?: string
  submissionUrl?: string
  vaultDocumentIds: string[]
  teamMembers: string[]
  milestones: IProjectMilestone[]
  progressPercent: number
  linkedTaskId?: string | null
  linkedCalendarEventId?: string | null
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const MilestoneSchema = new Schema<IProjectMilestone>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    dueDate: { type: String, trim: true, maxlength: 10 },
    completed: { type: Boolean, default: false },
  },
  { _id: false },
)

const AcademicAssignmentSchema = new Schema<IAcademicAssignment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    kind: { type: String, enum: ['assignment', 'project'], default: 'assignment' },
    projectMode: { type: String, enum: ['individual', 'group'], default: 'individual' },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    description: { type: String, trim: true, maxlength: 2000 },
    assignedDate: { type: String, trim: true, maxlength: 10 },
    dueDate: { type: String, trim: true, maxlength: 10 },
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'submitted', 'evaluated', 'overdue'],
      default: 'pending',
    },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    marksObtained: { type: Number, min: 0 },
    maxMarks: { type: Number, min: 0 },
    feedback: { type: String, trim: true, maxlength: 1000 },
    submissionUrl: { type: String, trim: true, maxlength: 500 },
    vaultDocumentIds: { type: [String], default: [] },
    teamMembers: { type: [String], default: [] },
    milestones: { type: [MilestoneSchema], default: [] },
    progressPercent: { type: Number, default: 0, min: 0, max: 100 },
    linkedTaskId: { type: String, default: null },
    linkedCalendarEventId: { type: String, default: null },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicAssignmentSchema.index({ userId: 1, semesterId: 1, dueDate: 1 })
AcademicAssignmentSchema.index({ userId: 1, status: 1 })

const AcademicAssignment: Model<IAcademicAssignment> =
  mongoose.models.AcademicAssignment ||
  mongoose.model<IAcademicAssignment>('AcademicAssignment', AcademicAssignmentSchema)

export default AcademicAssignment
