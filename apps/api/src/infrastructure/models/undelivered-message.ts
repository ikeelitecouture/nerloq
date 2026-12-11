import mongoose, { type Model, type Types } from "mongoose";
export interface UndeliveredMessageRecord {
  conversationId: Types.ObjectId;
  senderId: Types.ObjectId;
  text: string;
  createdAt: Date;
}
const schema = new mongoose.Schema<UndeliveredMessageRecord>({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqConversation", required: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: "NerloqUser", required: true },
  text: { type: String, required: true, trim: true, maxlength: 4000 },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
schema.index({ conversationId: 1, senderId: 1, createdAt: -1, _id: -1 });
export const UndeliveredMessageModel: Model<UndeliveredMessageRecord> =
  (mongoose.models["NerloqUndeliveredMessage"] as Model<UndeliveredMessageRecord> | undefined) ??
  mongoose.model<UndeliveredMessageRecord>("NerloqUndeliveredMessage", schema, "undelivered_messages");
