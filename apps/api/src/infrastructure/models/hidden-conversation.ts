import mongoose, { type Model, type Types } from "mongoose";
export interface HiddenConversationRecord { userId: Types.ObjectId; conversationId: Types.ObjectId; reason: "deleted" | "blocked-start"; createdAt: Date; }
const schema = new mongoose.Schema<HiddenConversationRecord>({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqUser", required: true },
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqConversation", required: true },
  reason: { type: String, enum: ["deleted", "blocked-start"], default: "deleted", required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
schema.index({ userId: 1, conversationId: 1 }, { unique: true });
export const HiddenConversationModel: Model<HiddenConversationRecord> =
  (mongoose.models["NerloqHiddenConversation"] as Model<HiddenConversationRecord> | undefined) ??
  mongoose.model<HiddenConversationRecord>("NerloqHiddenConversation", schema, "hidden_conversations");
