import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyPluginAsync } from "fastify";
import multipart from "@fastify/multipart";
import { config } from "@nerloq/config";
import { UserModel } from "../../infrastructure/models/user.js";
import { SessionModel } from "../../infrastructure/models/session.js";
import { uploadMediaFile, getMediaStream } from "../../infrastructure/storage/media-storage.js";
import { isSafeCoverImage } from "../videos/media-validation.js";

const MEDIA_ROOT = join(process.cwd(), "var", "media");
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, { ext: string; mime: string }> = {
  "image/jpeg": { ext: "jpg", mime: "image/jpeg" },
  "image/png": { ext: "png", mime: "image/png" },
  "image/webp": { ext: "webp", mime: "image/webp" },
};

export const avatarRoutes: FastifyPluginAsync = async app => {
  await app.register(multipart, {
    limits: { fileSize: MAX_AVATAR_BYTES, files: 1, fields: 0, parts: 1 },
  });

  app.post("/auth/avatar", async (request, reply) => {
    let tempPath: string | null = null;
    try {
      await request.jwtVerify();
      const userId = request.user.sub;
      const session = await SessionModel.findOne({
        _id: request.user.sid,
        userId,
        expiresAt: { $gt: new Date() },
      });
      if (!session) return reply.code(401).send({ code: "SESSION_EXPIRED", message: "Your session has expired." });

      const part = await request.file();
      if (!part) return reply.code(400).send({ code: "AVATAR_REQUIRED", message: "Choose an image to upload." });

      const imageType = TYPES[part.mimetype];
      if (!imageType) {
        part.file.resume();
        return reply.code(415).send({ code: "UNSUPPORTED_AVATAR", message: "Use a JPEG, PNG or WebP image." });
      }

      const data = await part.toBuffer();
      if (data.length > MAX_AVATAR_BYTES) {
        return reply.code(413).send({ code: "AVATAR_TOO_LARGE", message: "Profile pictures must be 5 MB or smaller." });
      }
      if (!isSafeCoverImage(part.mimetype, data)) {
        return reply.code(422).send({ code: "INVALID_AVATAR", message: "That image is invalid or its dimensions are unsupported. Use an image no larger than 2048 × 2048." });
      }

      await mkdir(MEDIA_ROOT, { recursive: true, mode: 0o700 });
      const key = `avatar-${randomUUID()}.${imageType.ext}`;
      tempPath = join(MEDIA_ROOT, `${key}.upload`);
      await writeFile(tempPath, data, { flag: "wx", mode: 0o600 });

      if (config.MEDIA_STORAGE_PROVIDER === "local") {
        await rename(tempPath, join(MEDIA_ROOT, key));
        tempPath = null;
      } else {
        await uploadMediaFile(`avatars/${key}`, tempPath, imageType.mime);
        await unlink(tempPath);
        tempPath = null;
      }

      const avatarUrl = `/api/v1/media/avatars/${key}`;
      const user = await UserModel.findByIdAndUpdate(userId, { avatarUrl }, { new: true });
      if (!user) return reply.code(404).send({ code: "USER_NOT_FOUND", message: "Your account could not be found." });

      return reply.send({
        data: { avatarUrl },
        requestId: request.id,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      if (tempPath) await unlink(tempPath).catch(() => undefined);
      const status = typeof error === "object" && error !== null && "statusCode" in error
        ? Number(error.statusCode) : 400;
      request.log.warn({ err: error }, "Profile avatar upload failed");
      return reply.code(status >= 400 && status < 600 ? status : 400).send({
        code: "AVATAR_UPLOAD_FAILED",
        message: status === 413 ? "Profile pictures must be 5 MB or smaller." : "The profile picture could not be uploaded.",
        requestId: request.id,
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get("/media/avatars/:key", async (request, reply) => {
    const { key } = request.params as { key: string };
    const match = /^avatar-[a-f0-9-]{36}\.(jpg|png|webp)$/.exec(key);
    if (!match) return reply.code(404).send({ message: "Image not found." });

    const mime = match[1] === "jpg" ? "image/jpeg" : match[1] === "png" ? "image/png" : "image/webp";
    try {
      if (config.MEDIA_STORAGE_PROVIDER === "local") {
        const path = join(MEDIA_ROOT, key);
        const info = await stat(path);
        reply.header("Content-Length", info.size);
        reply.header("Cache-Control", "public, max-age=86400, immutable");
        return reply.type(mime).send(createReadStream(path));
      }
      const stream = await getMediaStream(`avatars/${key}`);
      reply.header("Cache-Control", "public, max-age=86400, immutable");
      return reply.type(mime).send(stream);
    } catch {
      return reply.code(404).send({ message: "Image not found." });
    }
  });
};
