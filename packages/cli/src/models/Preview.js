import mongoose from 'mongoose';
const status = ['BUILDING', 'RUNNING', 'SLEEPING', 'DESTROYED', 'FAILED'];
const previewSchema = new mongoose.Schema(
  {
    prNumber: {
      type: Number,
      required: true,
    },
    project: {
      type: String,
      required: true,
      trim: true,
    },
    composeProject: {
      type: String,
      required: true,
    },
    repo: {
      type: String,
      required: true,
      trim: true,
    },
    branch: {
      type: String,
      required: true,
      trim: true,
    },
    commitSha: {
      type: String,
      required: true,
      trim: true,
    },
    url: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: status,
      default: 'BUILDING',
      required: true,
    },
    ramUsageMb: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastAccessedAt: {
      type: Date,
      default: Date.now,
    },
    ttlExpiresAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Compound unique index to prevent duplicate records for the same PR in a project
previewSchema.index({ project: 1, prNumber: 1 }, { unique: true });

export const Preview =
  mongoose.models.Preview || mongoose.model('Preview', previewSchema);

export default Preview;