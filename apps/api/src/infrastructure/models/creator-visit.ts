import mongoose, { type Model, type Types } from "mongoose";

export interface CreatorVisitRecord {
  viewerId: Types.ObjectId;
  creatorId: Types.ObjectId;
  visitCount: number;
  lastVisitedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new mongoose.Schema<CreatorVisitRecord>({
  viewerId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqUser", required: true },
  creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqUser", required: true },
  visitCount: { type: Number, default: 1, min: 1 },
  lastVisitedAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true, versionKey: false });

schema.index({ viewerId: 1, creatorId: 1 }, { unique: true });
schema.index({ viewerId: 1, lastVisitedAt: -1 });
schema.index({ lastVisitedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });

export const CreatorVisitModel: Model<CreatorVisitRecord> =
  (mongoose.models["NerloqCreatorVisit"] as Model<CreatorVisitRecord> | undefined) ??
  mongoose.model<CreatorVisitRecord>("NerloqCreatorVisit", schema, "creator_visits");
