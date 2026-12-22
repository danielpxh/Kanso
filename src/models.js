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
    // Archived boards are hidden from the main lists but kept with all their data.
    archivedAt: { type: Date, default: null },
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
    // Archived cards leave the board but can be restored.
    archivedAt: { type: Date, default: null },
    checklist: [
      {
        text: { type: String, required: true, trim: true, maxlength: 200 },
        done: { type: Boolean, default: false },
      },
    ],
    attachments: [
      {
        name: { type: String, required: true, maxlength: 160 },
        publicId: { type: String, required: true },
        resourceType: { type: String, enum: ['image', 'video', 'raw'], required: true },
        format: { type: String, default: '' },
        version: { type: Number, required: true },
        bytes: { type: Number, default: 0 },
        uploadedBy: { type: Types.ObjectId, ref: 'User', required: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    commentCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);
cardSchema.index({ list: 1, position: 1 });
cardSchema.index({ board: 1 });
cardSchema.index({ assignee: 1, archivedAt: 1 });

const activitySchema = new Schema(
  {
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    actor: { type: Types.ObjectId, ref: 'User', required: true },
    summary: { type: String, required: true, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
activitySchema.index({ board: 1, createdAt: -1 });

const commentSchema = new Schema(
  {
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    card: { type: Types.ObjectId, ref: 'Card', required: true },
    author: { type: Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    mentions: [{ type: Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true },
);
commentSchema.index({ card: 1, createdAt: 1 });
commentSchema.index({ board: 1 });

export const NOTIFICATION_TYPES = ['assigned', 'mentioned', 'added'];
const notificationSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true },
    actor: { type: Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    board: { type: Types.ObjectId, ref: 'Board', required: true },
    card: { type: Types.ObjectId, ref: 'Card', default: null },
    // Titles at the time, so the bell still reads well if things are renamed or deleted.
    boardTitle: { type: String, default: '' },
    cardTitle: { type: String, default: '' },
    read: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
notificationSchema.index({ user: 1, createdAt: -1 });

export const User = model('User', userSchema);
export const Board = model('Board', boardSchema);
export const List = model('List', listSchema);
export const Card = model('Card', cardSchema);
export const Activity = model('Activity', activitySchema);
export const Comment = model('Comment', commentSchema);
export const Notification = model('Notification', notificationSchema);
