import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, unlink, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import multipart from "@fastify/multipart";
import { config } from "@nerloq/config";
import { deleteMediaFile, getMediaStream, uploadMediaFile } from "../../infrastructure/storage/media-storage.js";
import { Types } from "mongoose";
import { clampPaginationLimit } from "@nerloq/shared";
import { ConversationModel } from "../../infrastructure/models/conversation.js";
import { MessageModel } from "../../infrastructure/models/message.js";
import { UndeliveredMessageModel } from "../../infrastructure/models/undelivered-message.js";
import { HiddenConversationModel } from "../../infrastructure/models/hidden-conversation.js";
import { authenticate } from "../../infrastructure/authentication.js";
import { UserModel } from "../../infrastructure/models/user.js";
import { UserBlockModel } from "../../infrastructure/models/user-block.js";
import { FollowModel } from "../../infrastructure/models/follow.js";
import { UserSettingsModel } from "../../infrastructure/models/user-settings.js";
import { NotificationModel } from "../../infrastructure/models/notification.js";
import { emitToConversation, emitToUser } from "../../infrastructure/realtime/socket.js";
import { decodeCursor, encodeCursor } from "../../infrastructure/pagination.js";

const MESSAGE_MEDIA_ROOT = join(process.cwd(), "var", "media");
const MESSAGE_ATTACHMENT_LIMIT = 25 * 1024 * 1024;
function publicAttachments(attachments: readonly { id: string; type: "image" | "video" | "audio" | "file"; url: string; mimeType: string; name: string | null; sizeBytes: number; durationMs: number | null; width: number | null; height: number | null }[] | undefined) {
  return (attachments ?? []).map(({ id, type, url, mimeType, name, sizeBytes, durationMs, width, height }) => ({ id, type, url, mimeType, name, sizeBytes, durationMs, width, height }));
}
function envelope<T>(data: T, requestId: string) { return { data, requestId, timestamp: new Date().toISOString() }; }
function fail(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, status: number, code: string, message: string, requestId: string) { return reply.code(status).send({ code, message, requestId, timestamp: new Date().toISOString() }); }
function userSummary(user: { _id: Types.ObjectId; username: string; displayName: string; avatarUrl: string | null; verified: boolean }) { return { id: user._id.toString(), username: user.username, displayName: user.displayName, avatarUrl: user.avatarUrl, verified: user.verified }; }
async function notifyMessageRecipient(recipientId: string, actorId: string, logger: FastifyRequest["log"]): Promise<void> {
  try {
    const prefs = await UserSettingsModel.findOne({ userId: recipientId }).select("notifications.messages").lean();
    if (prefs?.notifications?.messages === false) return;
    const notification = await NotificationModel.create({ recipientId, actorId, kind: "system", message: "sent you a message", readAt: null });
    emitToUser(recipientId, "notification:new", { notificationId: notification._id.toString(), kind: "system" });
  } catch (error) {
    logger.error({ err: error, recipientId, actorId }, "Message notification side effect failed");
  }
}

export const messagingRoutes: FastifyPluginAsync = async (app) => {
  if (!app.hasRequestDecorator("parts")) {
    await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_BYTES, files: 2, fields: 8, parts: 10 } });
  }

  app.get("/inbox/conversations", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to view your inbox.", request.id);
    const query = request.query as { cursor?: string; limit?: string };
    const limit = clampPaginationLimit(Number(query.limit) || undefined, 1, 50, 30);
     const filter = decodeCursor(query.cursor, "updatedAt");
    const hiddenRows = await HiddenConversationModel.find({ userId }).distinct("conversationId");
     const rows = await ConversationModel.find({ participantIds: userId, _id: { $nin: hiddenRows }, requestStatus: { $ne: "declined" }, ...filter }).sort({ updatedAt: -1, _id: -1 }).limit(limit + 1).lean();
     const blockedByMe = await UserBlockModel.find({ blockerId: userId }).distinct("blockedId");
     const blockedSet = new Set(blockedByMe.map(id => id.toString()));
    const hasMore = rows.length > limit; const page = rows.slice(0, limit);
    const userIds = [...new Set(page.flatMap(conversation => conversation.participantIds.map(id => id.toString())))];
    const lastMessageIds = page.flatMap(conversation => conversation.lastMessageId ? [conversation.lastMessageId] : []);
    const [users, lastMessages, unreadRows, privateLastMessages] = await Promise.all([
      UserModel.find({ _id: { $in: userIds }, status: "active" }).select("username displayName avatarUrl verified").lean(),
      MessageModel.find({ _id: { $in: lastMessageIds } }).lean(),
      MessageModel.aggregate([{ $match: { conversationId: { $in: page.map(row => row._id) }, senderId: { $ne: new Types.ObjectId(userId) }, readAt: null, deletedAt: null } }, { $group: { _id: "$conversationId", count: { $sum: 1 } } }]),
      UndeliveredMessageModel.find({ conversationId: { $in: page.map(row => row._id) }, senderId: userId }).sort({ createdAt: -1 }).lean(),
    ]);
    const userById = new Map(users.map(user => [user._id.toString(), user]));
    const messageById = new Map(lastMessages.map(message => [message._id.toString(), message]));
    const unreadByConversation = new Map(unreadRows.map(row => [row._id.toString(), row.count as number]));
    const privateByConversation = new Map<string, typeof privateLastMessages[number]>();
    for (const privateMessage of privateLastMessages) if (!privateByConversation.has(privateMessage.conversationId.toString())) privateByConversation.set(privateMessage.conversationId.toString(), privateMessage);
    const items = page.map(conversation => {
      const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
      const peer = peerId ? userById.get(peerId) : undefined;
      const message = conversation.lastMessageId ? messageById.get(conversation.lastMessageId.toString()) : undefined;
      const privateMessage = privateByConversation.get(conversation._id.toString());
      const sender = message ? userById.get(message.senderId.toString()) : privateMessage ? userById.get(userId) : undefined;
      const privateIsLatest = Boolean(privateMessage && (!message || privateMessage.createdAt > message.createdAt));
      const lastMessage = privateIsLatest && privateMessage ? { id: privateMessage._id.toString(), sender: sender ? userSummary(sender) : null, text: privateMessage.text, createdAt: privateMessage.createdAt.toISOString(), readAt: null } : message ? { id: message._id.toString(), sender: sender ? userSummary(sender) : null, text: message.deletedAt ? "Message removed" : message.text, createdAt: message.createdAt.toISOString(), readAt: message.readAt?.toISOString() ?? null } : null;
      return peer ? { id: conversation._id.toString(), peer: userSummary(peer), requestStatus: conversation.requestStatus, incomingRequest: conversation.requestStatus === "pending" && conversation.requesterId?.toString() !== userId, blockedByMe: peerId ? blockedSet.has(peerId) : false, unreadCount: unreadByConversation.get(conversation._id.toString()) ?? 0, lastMessage, updatedAt: privateIsLatest && privateMessage ? privateMessage.createdAt.toISOString() : (conversation.lastMessageAt ?? conversation.createdAt).toISOString() } : null;
    });
     const last = page.at(-1);
     return reply.send(envelope({ items: items.filter(Boolean), pagination: { cursor: hasMore && last ? encodeCursor(last.updatedAt, last._id) : null, hasMore, limit } }, request.id));
  });

  app.post("/inbox/conversations", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to message a creator.", request.id);
    const body = request.body as { recipientId?: unknown; text?: unknown };
    if (typeof body?.recipientId !== "string" || !Types.ObjectId.isValid(body.recipientId) || typeof body.text !== "string" || !body.text.trim() || body.text.trim().length > 4000) return fail(reply, 400, "INVALID_MESSAGE", "Choose a recipient and write a message of up to 4,000 characters.", request.id);
    const recipientId = body.recipientId;
    if (recipientId === userId) return fail(reply, 400, "INVALID_RECIPIENT", "You cannot message yourself.", request.id);
    if (await UserBlockModel.exists({ blockerId: userId, blockedId: recipientId })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Unblock this account before messaging.", request.id);
    const recipient = await UserModel.findOne({ _id: recipientId, status: "active" }).select("username displayName isPrivate").lean();
    if (!recipient) return fail(reply, 404, "RECIPIENT_UNAVAILABLE", "This account is unavailable.", request.id);
    const pair = [new Types.ObjectId(userId), new Types.ObjectId(recipientId)];
    const pairKey = [userId, recipientId].sort().join(":");
    let conversation = await ConversationModel.findOne({ pairKey });
    if (await UserBlockModel.exists({ blockerId: recipientId, blockedId: userId })) {
      if (!conversation) {
        conversation = await ConversationModel.create({ pairKey, participantIds: pair, requesterId: userId, requestStatus: "accepted", lastMessageId: null, lastMessageAt: null });
        await HiddenConversationModel.updateOne({ userId: recipientId, conversationId: conversation._id }, { $setOnInsert: { userId: recipientId, conversationId: conversation._id, reason: "blocked-start" } }, { upsert: true });
      }
      const privateMessage = await UndeliveredMessageModel.create({ conversationId: conversation._id, senderId: userId, text: body.text.trim() });
      const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
      const message = sender ? { id: privateMessage._id.toString(), conversationId: conversation._id.toString(), sender: userSummary(sender), type: "text" as const, text: privateMessage.text, attachments: [], replyToMessageId: null, reactions: [], createdAt: privateMessage.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null, deliveryStatus: "sent" as const } : null;
      emitToUser(userId, "inbox:updated", { conversationId: conversation._id.toString() });
      return reply.code(201).send(envelope({ conversationId: conversation._id.toString(), requestStatus: "accepted" as const, message, discarded: true }, request.id));
    }
    if (conversation?.requestStatus === "declined") return fail(reply, 403, "REQUEST_DECLINED", "This message request was declined.", request.id);
    if (conversation?.requestStatus === "pending") return fail(reply, 409, "MESSAGE_REQUEST_PENDING", "Your message request is awaiting a response.", request.id);
    let requestStatus: "accepted" | "pending" = "accepted";
    if (!conversation) {
      const [recipientFollowsSender, settings] = await Promise.all([FollowModel.exists({ followerId: recipientId, creatorId: userId, status: "active" }), UserSettingsModel.findOne({ userId: recipientId }).select("allowMessageRequests").lean()]);
      if (!recipientFollowsSender) {
        if (settings?.allowMessageRequests === false) return fail(reply, 403, "MESSAGE_REQUESTS_DISABLED", "This account is not accepting message requests.", request.id);
        requestStatus = "pending";
      }
      try { conversation = await ConversationModel.create({ pairKey, participantIds: pair, requesterId: userId, requestStatus, lastMessageId: null, lastMessageAt: null }); }
      catch (cause) { if ((cause as { code?: number }).code !== 11000) throw cause; conversation = await ConversationModel.findOne({ pairKey }); if (!conversation) throw cause; if (conversation.requestStatus === "pending") return fail(reply, 409, "MESSAGE_REQUEST_PENDING", "Your message request is awaiting a response.", request.id); if (conversation.requestStatus === "declined") return fail(reply, 403, "REQUEST_DECLINED", "This message request was declined.", request.id); }
    }
    const message = await MessageModel.create({ conversationId: conversation._id, senderId: userId, text: body.text.trim(), replyToMessageId: null });
    conversation.lastMessageId = message._id; conversation.lastMessageAt = message.createdAt; await conversation.save();
    const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
     const messageView = sender ? { id: message._id.toString(), conversationId: conversation._id.toString(), sender: userSummary(sender), type: "text" as const, text: message.text, attachments: [], replyToMessageId: message.replyToMessageId?.toString() ?? null, reactions: [], createdAt: message.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null } : null;
     emitToConversation(conversation._id.toString(), "message:new", { conversationId: conversation._id.toString(), message: messageView });
     for (const participant of conversation.participantIds) emitToUser(participant.toString(), "inbox:updated", { conversationId: conversation._id.toString() });
     if (requestStatus === "pending") emitToUser(recipientId, "message:request", { conversationId: conversation._id.toString() });
     void notifyMessageRecipient(recipientId, userId, request.log);
    return reply.code(201).send(envelope({ conversationId: conversation._id.toString(), requestStatus, message: messageView }, request.id));
  });

  app.get("/inbox/conversations/:conversationId/messages", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to read messages.", request.id);
    const { conversationId } = request.params as { conversationId: string };
    if (!Types.ObjectId.isValid(conversationId)) return fail(reply, 400, "INVALID_CONVERSATION_ID", "Conversation id is invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId });
    if (await HiddenConversationModel.exists({ userId, conversationId })) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is no longer in your inbox.", request.id);
    if (!conversation || conversation.requestStatus === "declined") return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const blockedByMe = Boolean(await UserBlockModel.exists({ blockerId: userId, blockedId: peerId }));
    const blockedMe = Boolean(await UserBlockModel.exists({ blockerId: peerId, blockedId: userId }));
    if (blockedByMe) {
      const peer = await UserModel.findById(peerId).select("username displayName avatarUrl verified status").lean();
      return reply.send(envelope({ conversation: { id: conversationId, peer: peer ? userSummary(peer) : null, requestStatus: conversation.requestStatus, incomingRequest: false, blockedByMe: true }, items: [], pagination: { cursor: null, hasMore: false, limit: 50 }, unreadBoundaryId: null }, request.id));
    }
    const query = request.query as { cursor?: string; limit?: string };
    const limit = clampPaginationLimit(Number(query.limit) || undefined, 1, 50, 30);
     const filter = decodeCursor(query.cursor);
    const rows = await MessageModel.find({ conversationId, ...filter }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = rows.length > limit; const page = rows.slice(0, limit);
    const firstUnread = await MessageModel.findOne({ conversationId, senderId: { $ne: userId }, readAt: null, deletedAt: null }).sort({ createdAt: 1, _id: 1 }).select("_id").lean();
    const unreadBoundaryId = firstUnread?._id.toString() ?? null;
    if (firstUnread) {
      const readAt = new Date();
      const markedRead = await MessageModel.updateMany({ conversationId, senderId: { $ne: userId }, readAt: null, deletedAt: null }, { $set: { readAt } });
      if (markedRead.modifiedCount > 0) emitToConversation(conversationId, "messages:read", { conversationId, readerId: userId, readAt: readAt.toISOString() });
    }
    const senderIds = [...new Set(page.map(row => row.senderId.toString()))];
    const senders = await UserModel.find({ _id: { $in: senderIds } }).select("username displayName avatarUrl verified").lean();
    const byId = new Map(senders.map(user => [user._id.toString(), user]));
    const messages = page.reverse().map(row => { const sender = byId.get(row.senderId.toString()); return sender ? { id: row._id.toString(), conversationId, sender: userSummary(sender), type: row.attachments?.[0]?.type ?? "text", text: row.deletedAt ? null : row.attachments?.length ? null : row.text, attachments: publicAttachments(row.attachments), replyToMessageId: row.replyToMessageId?.toString() ?? null, reactions: (row.reactions ?? []).map(reaction => ({ userId: reaction.userId.toString(), emoji: reaction.emoji })), createdAt: row.createdAt.toISOString(), editedAt: row.editedAt?.toISOString() ?? null, deletedAt: row.deletedAt?.toISOString() ?? null, readAt: row.senderId.toString() === userId ? row.readAt?.toISOString() ?? null : new Date().toISOString() } : null; });
    const privateRows = blockedMe ? await UndeliveredMessageModel.find({ conversationId, senderId: userId }).sort({ createdAt: 1, _id: 1 }).limit(100).lean() : [];
    const currentUser = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
    const privateMessages = currentUser ? privateRows.map(row => ({ id: row._id.toString(), conversationId, sender: userSummary(currentUser), type: "text" as const, text: row.text, attachments: [], replyToMessageId: null, reactions: [], createdAt: row.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null, deliveryStatus: "sent" as const })) : [];
    const peerUserId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    const peer = peerUserId ? await UserModel.findById(peerUserId).select("username displayName avatarUrl verified status").lean() : null;
     const oldest = page.at(0);
     return reply.send(envelope({ conversation: { id: conversationId, peer: peer ? userSummary(peer) : null, requestStatus: blockedMe ? "accepted" : conversation.requestStatus, incomingRequest: !blockedMe && conversation.requestStatus === "pending" && conversation.requesterId?.toString() !== userId, blockedByMe: false }, items: [...messages.filter((message): message is NonNullable<typeof message> => message !== null), ...privateMessages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), pagination: { cursor: hasMore && oldest ? encodeCursor(oldest.createdAt, oldest._id) : null, hasMore, limit }, unreadBoundaryId }, request.id));
  });

  app.post("/inbox/conversations/:conversationId/messages", { config: { rateLimit: { max: 40, timeWindow: 60_000 } } }, async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to send messages.", request.id);
    const { conversationId } = request.params as { conversationId: string }; const body = request.body as { text?: unknown; replyToMessageId?: unknown };
    if (!Types.ObjectId.isValid(conversationId) || typeof body?.text !== "string" || !body.text.trim() || body.text.trim().length > 4000) return fail(reply, 400, "INVALID_MESSAGE", "Write a message of up to 4,000 characters.", request.id);
    if (body.replyToMessageId !== undefined && (typeof body.replyToMessageId !== "string" || !Types.ObjectId.isValid(body.replyToMessageId))) return fail(reply, 400, "INVALID_REPLY", "The message being replied to is invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId });
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Messaging is unavailable for this account relationship.", request.id);
    if (await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Unblock this account before messaging.", request.id);
    if (await UserBlockModel.exists({ blockerId: peerId, blockedId: userId })) {
      const privateMessage = await UndeliveredMessageModel.create({ conversationId, senderId: userId, text: body.text.trim() });
      const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
      const message = sender ? { id: privateMessage._id.toString(), conversationId, sender: userSummary(sender), type: "text" as const, text: privateMessage.text, attachments: [], replyToMessageId: null, reactions: [], createdAt: privateMessage.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null, deliveryStatus: "sent" as const } : null;
      emitToUser(userId, "inbox:updated", { conversationId });
      return reply.code(201).send(envelope({ message, discarded: true }, request.id));
    }
    if (conversation.requestStatus !== "accepted") return fail(reply, 403, "CONVERSATION_NOT_ACCEPTED", "Accept this message request before replying.", request.id);
    let replyToMessageId: Types.ObjectId | null = null;
    if (typeof body.replyToMessageId === "string") {
      const original = await MessageModel.findOne({ _id: body.replyToMessageId, conversationId }).select("_id").lean();
      if (!original) return fail(reply, 404, "REPLY_UNAVAILABLE", "The message being replied to is not in this conversation.", request.id);
      replyToMessageId = original._id;
    }
    const message = await MessageModel.create({ conversationId, senderId: userId, text: body.text.trim(), replyToMessageId });
    conversation.lastMessageId = message._id; conversation.lastMessageAt = message.createdAt; await conversation.save();
    const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
     const messageView = sender ? { id: message._id.toString(), conversationId, sender: userSummary(sender), type: "text" as const, text: message.text, attachments: [], replyToMessageId: message.replyToMessageId?.toString() ?? null, reactions: [], createdAt: message.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null } : null;
     emitToConversation(conversationId, "message:new", { conversationId, message: messageView });
     for (const participant of conversation.participantIds) emitToUser(participant.toString(), "inbox:updated", { conversationId });
     void notifyMessageRecipient(peerId, userId, request.log);
    return reply.code(201).send(envelope({ message: messageView }, request.id));
  });

  app.post("/inbox/conversations/:conversationId/attachments", { bodyLimit: MESSAGE_ATTACHMENT_LIMIT + 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: 60_000 } } }, async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to send an attachment.", request.id);
    const { conversationId } = request.params as { conversationId: string };
    if (!Types.ObjectId.isValid(conversationId)) return fail(reply, 400, "INVALID_CONVERSATION_ID", "Conversation id is invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId });
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Messaging is unavailable for this account relationship.", request.id);
    if (await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Unblock this account before sending attachments.", request.id);
    if (await UserBlockModel.exists({ blockerId: peerId, blockedId: userId })) {
      let received = false;
      for await (const part of request.parts()) { if (part.type === "file") { received = true; part.file.resume(); } }
      if (!received) return fail(reply, 400, "ATTACHMENT_REQUIRED", "Choose a file to send.", request.id);
      const privateMessage = await UndeliveredMessageModel.create({ conversationId, senderId: userId, text: "Attachment" });
      const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
      const message = sender ? { id: privateMessage._id.toString(), conversationId, sender: userSummary(sender), type: "text" as const, text: "Attachment", attachments: [], replyToMessageId: null, reactions: [], createdAt: privateMessage.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null, deliveryStatus: "sent" as const } : null;
      return reply.code(201).send(envelope({ message, discarded: true }, request.id));
    }
    if (conversation.requestStatus !== "accepted") return fail(reply, 403, "CONVERSATION_NOT_ACCEPTED", "Accept this message request before sending attachments.", request.id);

    await mkdir(MESSAGE_MEDIA_ROOT, { recursive: true, mode: 0o700 });
    let tempPath: string | null = null;
    let storedPath: string | null = null;
    let cloudUploaded = false;
    let createdMessageId: Types.ObjectId | null = null;
    let storageKey = "";
    let attachment: { id: string; type: "image" | "video" | "audio" | "file"; url: string; mimeType: string; name: string | null; sizeBytes: number; durationMs: null; width: null; height: null; storageKey: string; storageProvider: "local" | "s3" | "r2" } | null = null;
    let fileSeen = false;
    try {
      for await (const part of request.parts()) {
        if (part.type !== "file" || part.fieldname !== "file" || fileSeen) {
          if (part.type === "file") part.file.resume();
          throw Object.assign(new Error("Choose one attachment file."), { statusCode: 400, code: "INVALID_ATTACHMENT" });
        }
        fileSeen = true;
        const mimeType = part.mimetype.toLowerCase();
        const extensions: Record<string, string> = {
          "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
          "video/mp4": ".mp4", "video/webm": ".webm",
          "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/ogg": ".ogg", "audio/wav": ".wav",
          "application/pdf": ".pdf", "text/plain": ".txt",
          "application/msword": ".doc",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
          "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
        };
        const extension = extensions[mimeType];
        if (!extension) {
          part.file.resume();
          throw Object.assign(new Error("This file type is not supported. Choose an image, video, audio, PDF, or Office document."), { statusCode: 415, code: "UNSUPPORTED_ATTACHMENT_TYPE" });
        }
        const fileId = randomUUID();
        storageKey = `${fileId}${extension}`;
        tempPath = join(MESSAGE_MEDIA_ROOT, `${fileId}.upload`);
        storedPath = join(MESSAGE_MEDIA_ROOT, storageKey);
        let sizeBytes = 0;
        const inspector = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            sizeBytes += chunk.length;
            if (sizeBytes > MESSAGE_ATTACHMENT_LIMIT) {
              callback(Object.assign(new Error("Attachments must be 25 MB or smaller."), { statusCode: 413, code: "ATTACHMENT_TOO_LARGE" }));
              return;
            }
            callback(null, chunk);
          },
        });
        await pipeline(part.file, inspector, createWriteStream(tempPath, { flags: "wx", mode: 0o600 }));
        if (part.file.truncated || sizeBytes < 1) throw Object.assign(new Error("The attachment is empty or exceeds the size limit."), { statusCode: 413, code: "INVALID_ATTACHMENT_SIZE" });
        const storageProvider = config.MEDIA_STORAGE_PROVIDER === "local" ? "local" : config.MEDIA_STORAGE_PROVIDER;
        if (storageProvider === "local") {
          await rename(tempPath, storedPath);
          tempPath = null;
        } else {
          await uploadMediaFile(storageKey, tempPath, mimeType);
          cloudUploaded = true;
          await unlink(tempPath);
          tempPath = null;
        }
        const type = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("video/") ? "video" : mimeType.startsWith("audio/") ? "audio" : "file";
        const safeName = basename((part.filename || `attachment${extension}`).replace(/\\/g, "/")).replace(/[\r\n"]/g, "_").slice(0, 180);
        const attachmentId = randomUUID();
        attachment = { id: attachmentId, type, url: `/api/v1/inbox/attachments/${attachmentId}`, mimeType, name: safeName, sizeBytes, durationMs: null, width: null, height: null, storageKey, storageProvider };
      }
      if (!attachment) return fail(reply, 400, "ATTACHMENT_REQUIRED", "Choose a file to send.", request.id);
      const message = await MessageModel.create({ conversationId, senderId: userId, text: "Attachment", attachments: [attachment], replyToMessageId: null });
      createdMessageId = message._id;
      conversation.lastMessageId = message._id;
      conversation.lastMessageAt = message.createdAt;
      await conversation.save();
      const sender = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
      const messageView = sender ? { id: message._id.toString(), conversationId, sender: userSummary(sender), type: attachment.type, text: null, attachments: publicAttachments(message.attachments), replyToMessageId: null, reactions: [], createdAt: message.createdAt.toISOString(), editedAt: null, deletedAt: null, readAt: null } : null;
      emitToConversation(conversationId, "message:new", { conversationId, message: messageView });
      for (const participant of conversation.participantIds) emitToUser(participant.toString(), "inbox:updated", { conversationId });
      void notifyMessageRecipient(peerId, userId, request.log);
      return reply.code(201).send(envelope({ message: messageView }, request.id));
    } catch (error) {
      if (createdMessageId) await MessageModel.deleteOne({ _id: createdMessageId }).catch(cleanupError => request.log.error({ err: cleanupError, messageId: createdMessageId }, "Message cleanup failed after attachment upload error"));
      if (tempPath) await unlink(tempPath).catch(() => undefined);
      if (storedPath) await unlink(storedPath).catch(() => undefined);
      if (cloudUploaded && storageKey) await deleteMediaFile(storageKey).catch(cleanupError => request.log.error({ err: cleanupError, storageKey }, "Cloud attachment cleanup failed"));
      const err = error as { statusCode?: number; code?: string; message?: string };
      const status = err.statusCode ?? (err.code === "FST_REQ_FILE_TOO_LARGE" ? 413 : 500);
      if (status >= 500) request.log.error({ err: error }, "Message attachment upload failed");
      return fail(reply, status, err.code ?? "ATTACHMENT_UPLOAD_FAILED", status >= 500 ? "The attachment could not be uploaded." : err.message ?? "The attachment could not be uploaded.", request.id);
    }
  });

  app.get("/inbox/attachments/:attachmentId", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to view this attachment.", request.id);
    const { attachmentId } = request.params as { attachmentId: string };
    const message = await MessageModel.findOne({ "attachments.id": attachmentId }).select("attachments conversationId").lean();
    if (!message) return fail(reply, 404, "ATTACHMENT_UNAVAILABLE", "This attachment is unavailable.", request.id);
    const conversation = await ConversationModel.findOne({ _id: message.conversationId, participantIds: userId, requestStatus: "accepted" }).select("participantIds").lean();
    const peerId = conversation?.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!conversation || !peerId || await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 404, "ATTACHMENT_UNAVAILABLE", "This attachment is unavailable.", request.id);
    const attachment = message.attachments?.find(item => item.id === attachmentId);
    if (!attachment) return fail(reply, 404, "ATTACHMENT_UNAVAILABLE", "This attachment is unavailable.", request.id);
    try {
      let stream: NodeJS.ReadableStream;
      if (attachment.storageProvider === "local") {
        const safeKey = basename(attachment.storageKey);
        if (safeKey !== attachment.storageKey) return fail(reply, 404, "ATTACHMENT_UNAVAILABLE", "This attachment is unavailable.", request.id);
        stream = createReadStream(resolve(MESSAGE_MEDIA_ROOT, safeKey));
        const file = await stat(resolve(MESSAGE_MEDIA_ROOT, safeKey));
        reply.header("Content-Length", String(file.size));
      } else {
        stream = await getMediaStream(attachment.storageKey) as NodeJS.ReadableStream;
      }
      reply.type(attachment.mimeType);
      reply.header("Content-Disposition", `inline; filename="${basename(attachment.name ?? "attachment").replace(/["\r\n]/g, "_")}"`);
      reply.header("Cache-Control", "private, no-store");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(stream);
    } catch (error) {
      request.log.error({ err: error, attachmentId }, "Message attachment could not be read");
      return fail(reply, 500, "ATTACHMENT_READ_FAILED", "This attachment could not be opened.", request.id);
    }
  });

  app.delete("/inbox/messages/:messageId", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to remove messages.", request.id);
    const { messageId } = request.params as { messageId: string };
    if (!Types.ObjectId.isValid(messageId)) return fail(reply, 400, "INVALID_MESSAGE_ID", "Message id is invalid.", request.id);
    const message = await MessageModel.findById(messageId);
    if (!message || message.senderId.toString() !== userId || message.deletedAt) return fail(reply, 404, "MESSAGE_UNAVAILABLE", "This message is unavailable or cannot be removed.", request.id);
    const conversation = await ConversationModel.findOne({ _id: message.conversationId, participantIds: userId });
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (peerId && await UserBlockModel.exists({ $or: [{ blockerId: userId, blockedId: peerId }, { blockerId: peerId, blockedId: userId }] })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Message actions are unavailable while this account relationship is blocked.", request.id);
    message.text = "Message removed";
    message.deletedAt = new Date();
    await message.save();
    emitToConversation(message.conversationId.toString(), "message:updated", { conversationId: message.conversationId.toString(), messageId: message._id.toString(), deletedAt: message.deletedAt.toISOString() });
    return reply.send(envelope({ removed: true }, request.id));
  });

  app.post("/inbox/messages/:messageId/reactions", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to react to messages.", request.id);
    const { messageId } = request.params as { messageId: string };
    const body = request.body as { emoji?: unknown };
    const allowed = ["❤️", "😂", "😮", "😢", "👍", "🔥"];
    if (!Types.ObjectId.isValid(messageId) || typeof body?.emoji !== "string" || !allowed.includes(body.emoji)) return fail(reply, 400, "INVALID_REACTION", "Choose a supported reaction.", request.id);
    const message = await MessageModel.findById(messageId);
    if (!message || message.deletedAt) return fail(reply, 404, "MESSAGE_UNAVAILABLE", "This message is unavailable.", request.id);
    const conversation = await ConversationModel.findOne({ _id: message.conversationId, participantIds: userId, requestStatus: "accepted" });
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (peerId && await UserBlockModel.exists({ $or: [{ blockerId: userId, blockedId: peerId }, { blockerId: peerId, blockedId: userId }] })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Message actions are unavailable while this account relationship is blocked.", request.id);
    const existingReactions = message.reactions ?? [];
    const current = existingReactions.find(reaction => reaction.userId.toString() === userId);
    const withoutCurrentUser = existingReactions.filter(reaction => reaction.userId.toString() !== userId);
    message.reactions = current?.emoji === body.emoji
      ? withoutCurrentUser
      : [...withoutCurrentUser, { userId: new Types.ObjectId(userId), emoji: body.emoji }];
    await message.save();
    const reactions = (message.reactions ?? []).map(reaction => ({ userId: reaction.userId.toString(), emoji: reaction.emoji }));
    emitToConversation(message.conversationId.toString(), "message:updated", { conversationId: message.conversationId.toString(), messageId, reactions });
    return reply.send(envelope({ reactions }, request.id));
  });

  app.post("/inbox/conversations/:conversationId/accept", async (request, reply) => {
    const userId = await authenticate(request); if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to accept message requests.", request.id);
    const { conversationId } = request.params as { conversationId: string }; if (!Types.ObjectId.isValid(conversationId)) return fail(reply, 400, "INVALID_CONVERSATION_ID", "Conversation id is invalid.", request.id);
    const candidate = await ConversationModel.findOne({ _id: conversationId, participantIds: userId, requestStatus: "pending", requesterId: { $ne: userId } });
    if (!candidate) return fail(reply, 404, "REQUEST_UNAVAILABLE", "This message request is unavailable.", request.id);
    const peerId = candidate.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId || await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 404, "REQUEST_UNAVAILABLE", "This message request is unavailable.", request.id);
     candidate.requestStatus = "accepted"; await candidate.save();
     emitToConversation(conversationId, "conversation:accepted", { conversationId });
     for (const participant of candidate.participantIds) {
       emitToUser(participant.toString(), "conversation:accepted", { conversationId });
       emitToUser(participant.toString(), "inbox:updated", { conversationId });
     }
    return reply.send(envelope({ accepted: true }, request.id));
  });

  app.delete("/inbox/conversations/:conversationId", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to delete this chat.", request.id);
    const { conversationId } = request.params as { conversationId: string };
    if (!Types.ObjectId.isValid(conversationId)) return fail(reply, 400, "INVALID_CONVERSATION_ID", "Conversation id is invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId }).select("_id").lean();
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    await HiddenConversationModel.updateOne({ userId, conversationId }, { $setOnInsert: { userId, conversationId, reason: "deleted" } }, { upsert: true });
    await UndeliveredMessageModel.deleteMany({ conversationId, senderId: userId });
    return reply.send(envelope({ removed: true }, request.id));
  });

  app.delete("/inbox/conversations/:conversationId/request", async (request, reply) => {
    const userId = await authenticate(request); if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to manage message requests.", request.id);
    const { conversationId } = request.params as { conversationId: string }; if (!Types.ObjectId.isValid(conversationId)) return fail(reply, 400, "INVALID_CONVERSATION_ID", "Conversation id is invalid.", request.id);
    const conversation = await ConversationModel.findOneAndUpdate({ _id: conversationId, participantIds: userId, requestStatus: "pending", requesterId: { $ne: userId } }, { $set: { requestStatus: "declined" } }, { new: true });
    if (!conversation) return fail(reply, 404, "REQUEST_UNAVAILABLE", "This message request is unavailable.", request.id);
     emitToConversation(conversationId, "conversation:declined", { conversationId });
     for (const participant of conversation.participantIds) {
       emitToUser(participant.toString(), "conversation:declined", { conversationId });
       emitToUser(participant.toString(), "inbox:updated", { conversationId });
     }
    return reply.send(envelope({ declined: true }, request.id));
  });

  // LiveKit call setup. API secrets stay on the server; clients receive only short-lived room tokens.
  app.post("/inbox/conversations/:conversationId/calls", { config: { rateLimit: { max: 5, timeWindow: 60_000 } } }, async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to start a call.", request.id);
    const { conversationId } = request.params as { conversationId: string };
    const body = request.body as { callId?: unknown; mode?: unknown };
    if (!Types.ObjectId.isValid(conversationId) || typeof body?.callId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.callId) || (body.mode !== "voice" && body.mode !== "video")) {
      return fail(reply, 400, "INVALID_CALL", "Call details are invalid.", request.id);
    }
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId }).select("participantIds requestStatus").lean();
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable for calls.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId || await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Unblock this account before calling.", request.id);
    const peerBlocksCaller = Boolean(await UserBlockModel.exists({ blockerId: peerId, blockedId: userId }));
    if (conversation.requestStatus !== "accepted" && !peerBlocksCaller) return fail(reply, 403, "CONVERSATION_NOT_ACCEPTED", "Accept this message request before calling.", request.id);
    const serverUrl = process.env["LIVEKIT_URL"]?.trim();
    const apiKey = process.env["LIVEKIT_API_KEY"]?.trim();
    const apiSecret = process.env["LIVEKIT_API_SECRET"]?.trim();
    if (!serverUrl || !apiKey || !apiSecret) return fail(reply, 503, "LIVEKIT_NOT_CONFIGURED", "Voice and video calls are not configured on this server yet.", request.id);
    if (!/^wss?:\/\//i.test(serverUrl)) return fail(reply, 503, "LIVEKIT_URL_INVALID", "The LiveKit server URL must use ws:// or wss://.", request.id);
    const caller = await UserModel.findById(userId).select("username displayName avatarUrl verified").lean();
    if (!caller) return fail(reply, 404, "ACCOUNT_UNAVAILABLE", "Your account is unavailable.", request.id);
    const roomName = `nerloq_${conversationId}_${body.callId.replace(/-/g, "")}`;
    const token = await new SignJWT({ name: caller.displayName, video: { roomJoin: true, room: roomName, canPublish: true, canSubscribe: true, canPublishData: true } })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(apiKey)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(apiSecret));
    if (!peerBlocksCaller) emitToUser(peerId, "call:incoming", {
      conversationId,
      callId: body.callId,
      mode: body.mode,
      caller: userSummary(caller),
      createdAt: new Date().toISOString(),
    });
    return reply.send(envelope({ callId: body.callId, mode: body.mode, serverUrl, token, roomName }, request.id));
  });

  app.post("/inbox/conversations/:conversationId/calls/:callId/token", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to join this call.", request.id);
    const { conversationId, callId } = request.params as { conversationId: string; callId: string };
    if (!Types.ObjectId.isValid(conversationId) || !/^[0-9a-f-]{36}$/i.test(callId)) return fail(reply, 400, "INVALID_CALL", "Call details are invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId }).select("participantIds requestStatus").lean();
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable for calls.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (!peerId || await UserBlockModel.exists({ blockerId: userId, blockedId: peerId })) return fail(reply, 403, "BLOCKED_RELATIONSHIP", "Unblock this account before joining the call.", request.id);
    const peerBlocksCaller = Boolean(await UserBlockModel.exists({ blockerId: peerId, blockedId: userId }));
    if (conversation.requestStatus !== "accepted" && !peerBlocksCaller) return fail(reply, 403, "CONVERSATION_NOT_ACCEPTED", "Accept this message request before joining the call.", request.id);
    const serverUrl = process.env["LIVEKIT_URL"]?.trim();
    const apiKey = process.env["LIVEKIT_API_KEY"]?.trim();
    const apiSecret = process.env["LIVEKIT_API_SECRET"]?.trim();
    if (!serverUrl || !apiKey || !apiSecret) return fail(reply, 503, "LIVEKIT_NOT_CONFIGURED", "Voice and video calls are not configured on this server yet.", request.id);
    if (!/^wss?:\/\//i.test(serverUrl)) return fail(reply, 503, "LIVEKIT_URL_INVALID", "The LiveKit server URL must use ws:// or wss://.", request.id);
    const participant = await UserModel.findById(userId).select("displayName").lean();
    const roomName = `nerloq_${conversationId}_${callId.replace(/-/g, "")}`;
    const token = await new SignJWT({ name: participant?.displayName ?? userId, video: { roomJoin: true, room: roomName, canPublish: true, canSubscribe: true, canPublishData: true } })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(apiKey)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(apiSecret));
    return reply.send(envelope({ serverUrl, token, roomName }, request.id));
  });

  app.post("/inbox/conversations/:conversationId/calls/:callId/end", async (request, reply) => {
    const userId = await authenticate(request);
    if (!userId) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to end this call.", request.id);
    const { conversationId, callId } = request.params as { conversationId: string; callId: string };
    const body = request.body as { status?: unknown };
    if (!Types.ObjectId.isValid(conversationId) || !/^[0-9a-f-]{36}$/i.test(callId) || (body?.status !== "ended" && body?.status !== "declined")) return fail(reply, 400, "INVALID_CALL", "Call details are invalid.", request.id);
    const conversation = await ConversationModel.findOne({ _id: conversationId, participantIds: userId, requestStatus: "accepted" }).select("participantIds").lean();
    if (!conversation) return fail(reply, 404, "CONVERSATION_UNAVAILABLE", "This conversation is unavailable.", request.id);
    const peerId = conversation.participantIds.find(id => id.toString() !== userId)?.toString();
    if (peerId && !(await UserBlockModel.exists({ $or: [{ blockerId: userId, blockedId: peerId }, { blockerId: peerId, blockedId: userId }] }))) emitToUser(peerId, "call:ended", { conversationId, callId, status: body.status, endedBy: userId });
    return reply.send(envelope({ ended: true }, request.id));
  });

};
