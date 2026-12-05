import mongoose, { Document, Schema } from 'mongoose';

export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'completed' | 'blocked';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskCategory =
  | 'general'
  | 'hr'
  | 'payroll'
  | 'support'
  | 'operations'
  | 'compliance'
  | 'meeting';
export type TaskTargetRole =
  | 'all'
  | 'superadmin'
  | 'hr_manager'
  | 'accounts'
  | 'support'
  | 'employee';

export interface ITaskChecklistItem {
  _id?: mongoose.Types.ObjectId;
  title: string;
  completed: boolean;
}

export interface ITaskComment {
  _id?: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  authorName: string;
  authorRole: string;
  text: string;
  createdAt: Date;
}

export interface ITask extends Document {
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  category: TaskCategory;
  targetRole: TaskTargetRole;
  department?: string;
  startDate?: Date;
  dueDate: Date;
  completedAt?: Date;
  assignedTo?: mongoose.Types.ObjectId;
  assigneeName?: string;
  assigneeEmail?: string;
  assigneeRole?: string;
  createdBy: mongoose.Types.ObjectId;
  creatorName?: string;
  creatorRole?: string;
  tags: string[];
  checklist: ITaskChecklistItem[];
  comments: ITaskComment[];
  progress: number;
  estimatedHours?: number;
  loggedHours?: number;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  createdAt: Date;
  updatedAt: Date;
}

const checklistItemSchema = new Schema<ITaskChecklistItem>(
  {
    title: { type: String, required: true, trim: true },
    completed: { type: Boolean, default: false },
  },
  { _id: true }
);

const commentSchema = new Schema<ITaskComment>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true },
    authorRole: { type: String, required: true },
    text: { type: String, required: true, trim: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const taskSchema = new Schema<ITask>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, default: '' },
    status: {
      type: String,
      enum: ['todo', 'in_progress', 'in_review', 'completed', 'blocked'],
      default: 'todo',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
      index: true,
    },
    category: {
      type: String,
      enum: ['general', 'hr', 'payroll', 'support', 'operations', 'compliance', 'meeting'],
      default: 'general',
      index: true,
    },
    targetRole: {
      type: String,
      enum: ['all', 'superadmin', 'hr_manager', 'accounts', 'support', 'employee'],
      default: 'employee',
      index: true,
    },
    department: { type: String, trim: true, default: '' },
    startDate: { type: Date },
    dueDate: { type: Date, required: true, index: true },
    completedAt: { type: Date },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    assigneeName: { type: String, default: '' },
    assigneeEmail: { type: String, default: '' },
    assigneeRole: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    creatorName: { type: String, default: '' },
    creatorRole: { type: String, default: '' },
    tags: [{ type: String, trim: true }],
    checklist: [checklistItemSchema],
    comments: [commentSchema],
    progress: { type: Number, min: 0, max: 100, default: 0 },
    estimatedHours: { type: Number, min: 0, default: 0 },
    loggedHours: { type: Number, min: 0, default: 0 },
    recurrence: {
      type: String,
      enum: ['none', 'daily', 'weekly', 'monthly'],
      default: 'none',
    },
  },
  { timestamps: true }
);

taskSchema.index({ dueDate: 1, status: 1 });
taskSchema.index({ assignedTo: 1, status: 1 });

export const Task = mongoose.model<ITask>('Task', taskSchema);
