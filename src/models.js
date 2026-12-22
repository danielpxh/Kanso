import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;

export const BOARD_COLORS = ['emerald', 'sky', 'violet', 'rose', 'amber', 'slate', 'lime', 'orange'];
export const LABELS = ['green', 'yellow', 'orange', 'red', 'purple', 'blue'];
export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Empty for people who only sign in with Google, GitHub or SSO.
    passwordHash: { type: String, default: null },
    // Linked sign-in accounts. key is "provider:subject", e.g. "google:1093...".
    identities: [
      {
        _id: false,
        key: { type: String, required: true },
        provider: { type: String, required: true },
      },
    ],
  },
  { timestamps: true },
);
// One provider account can belong to only one Kanso user.
userSchema.index({ 'identities.key': 1 }, { unique: true, partialFilterExpression: { 'identities.key': { $exists: true } } });

const boardSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', trim: true, maxlength: 280 },
    color: { type: String, enum: BOARD_COLORS, default: 'emerald' },
    owner: { type: Types.ObjectId, ref: 'User', required: true },
    // The owner is always in members. Membership checks only need this array.
    members: [{ type: Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true },
);
boardSchema.index({ members: 1, updatedAt: -1 });

const listSchema = new Schema(
  {
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    title: { type: String, required: true, trim: true, maxlength: 60 },
    position: { type: Number, required: true },
  },
  { timestamps: true },
);
listSchema.index({ board: 1, position: 1 });

const cardSchema = new Schema(
  {
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    list: { type: Types.ObjectId, ref: 'List', required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', maxlength: 4000 },
    position: { type: Number, required: true },
    priority: { type: String, enum: PRIORITIES, default: 'none' },
    labels: [{ type: String, enum: LABELS }],
    dueDate: { type: Date, default: null },
    assignee: { type: Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);
cardSchema.index({ list: 1, position: 1 });
cardSchema.index({ board: 1 });

const activitySchema = new Schema(
  {
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    actor: { type: Types.ObjectId, ref: 'User', required: true },
    summary: { type: String, required: true, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
activitySchema.index({ board: 1, createdAt: -1 });

export const User = model('User', userSchema);
export const Board = model('Board', boardSchema);
export const List = model('List', listSchema);
export const Card = model('Card', cardSchema);
export const Activity = model('Activity', activitySchema);
