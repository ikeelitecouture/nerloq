import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { config } from "@nerloq/config";
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema, updateProfileSchema } from "@nerloq/validation";
import { UserModel } from "../../infrastructure/models/user.js";
import { SessionModel } from "../../infrastructure/models/session.js";
import { disconnectRealtimeSession, disconnectRealtimeUser } from "../../infrastructure/realtime/socket.js";
import { AuthService, AuthServiceError, toPublicUser } from "./service.js";
import { hashPassword } from "./crypto.js";
import { REFRESH_COOKIE, clearSessionCookies, setSessionCookies } from "./cookies.js";

const authService = new AuthService();

function success<T>(data: T, requestId: string) {
  return { data, requestId, timestamp: new Date().toISOString() };
}

function setAccess(reply: FastifyReply, userId: string, sessionId: string): string {
  return reply.server.jwt.sign({ sub: userId, sid: sessionId }, { expiresIn: config.JWT_ACCESS_EXPIRES_IN });
}

function parseBody<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } } }, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const error = new AuthServiceError(400, "VALIDATION_ERROR", "Please check the submitted details.");
    Object.assign(error, { details: result.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })) });
    throw error;
  }
  return result.data;
}

function sendFailure(reply: FastifyReply, request: FastifyRequest, error: unknown) {
  if (error instanceof AuthServiceError) {
    const details = "details" in error ? (error as AuthServiceError & { details?: unknown }).details : undefined;
    return reply.code(error.statusCode).send({
      code: error.code,
      message: error.message,
      ...(details ? { details } : {}),
      requestId: request.id,
      timestamp: new Date().toISOString(),
    });
  }
  if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
    return reply.code(409).send({ code: "PROFILE_CONFLICT", message: "That username is already in use.", requestId: request.id, timestamp: new Date().toISOString() });
  }
  if (typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 401) {
    return reply.code(401).send({ code: "AUTHENTICATION_REQUIRED", message: "Sign in to continue.", requestId: request.id, timestamp: new Date().toISOString() });
  }
  request.log.error({ err: error }, "Authentication request failed");
  return reply.code(500).send({ code: "INTERNAL_SERVER_ERROR", message: "An unexpected server error occurred.", requestId: request.id, timestamp: new Date().toISOString() });
}

async function issueCookies(reply: FastifyReply, userId: string, sessionId: string, refreshToken: string): Promise<void> {
  const accessToken = setAccess(reply, userId, sessionId);
  setSessionCookies(reply, accessToken, refreshToken);
}



async function authenticatedOwner(request: FastifyRequest) {
  await request.jwtVerify();
  const userId = request.user.sub;
  const session = await SessionModel.findOne({ _id: request.user.sid, userId, expiresAt: { $gt: new Date() } });
  if (!session) throw new AuthServiceError(401, "SESSION_EXPIRED", "Your session is no longer valid.");
  const owner = await UserModel.findById(userId);
  if (!owner || owner.status !== "active") throw new AuthServiceError(401, "ACCOUNT_UNAVAILABLE", "Your account is unavailable.");
  if (!config.NERLOQ_OWNER_EMAIL || owner.email.toLowerCase() !== config.NERLOQ_OWNER_EMAIL.toLowerCase() || owner.isManagedAccount || owner.managedByUserId) {
    throw new AuthServiceError(403, "OWNER_ACCESS_REQUIRED", "This private creator-account control is not available to this account.");
  }
  return owner;
}

const starterCreatorAccounts = [
  { username: "nerloqdrama", displayName: "Nerloq Drama", category: "Movies, series, drama and entertainment clips" },
  { username: "nerloqcartoons", displayName: "Nerloq Cartoons", category: "Animation, cartoons and animated stories" },
  { username: "nerloqofficial", displayName: "Nerloq Official", category: "Official NERLOQ news, updates and original content" },
  { username: "nerloqsciencefacts", displayName: "Nerloq Science Facts", category: "Science, technology, discoveries and fascinating facts" },
  { username: "nerloqpulse", displayName: "Nerloq Pulse", category: "Trending topics, sports, music, culture and viral moments" },
] as const;

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post("/register", { config: { rateLimit: { max: 5, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      if (!config.ENABLE_REGISTRATION) throw new AuthServiceError(403, "REGISTRATION_DISABLED", "New account registration is currently unavailable.");
      const input = parseBody(registerSchema, request.body);
      const session = await authService.register(input);
      await issueCookies(reply, session.user._id.toString(), session.sessionId, session.refreshToken);
      return reply.code(201).send(success({ user: toPublicUser(session.user), expiresAt: session.expiresAt.toISOString() }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/login", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      const input = parseBody(loginSchema, request.body);
      const session = await authService.login(input.identifier, input.password);
      await issueCookies(reply, session.user._id.toString(), session.sessionId, session.refreshToken);
      return reply.send(success({ user: toPublicUser(session.user), expiresAt: session.expiresAt.toISOString() }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/password/forgot", { config: { rateLimit: { max: 5, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      const input = parseBody(forgotPasswordSchema, request.body);
      try { await authService.requestPasswordReset(input.email); }
      catch (error) { request.log.error({ err: error }, "Password recovery delivery failed"); }
      return reply.send(success({ accepted: true, message: "If an account exists for that address, a reset link has been sent." }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/password/reset", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      const input = parseBody(resetPasswordSchema, request.body);
      const userId = await authService.resetPassword(input.token, input.password);
      disconnectRealtimeUser(userId);
      return reply.send(success({ reset: true }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/refresh", async (request, reply) => {
    try {
      const token = request.cookies[REFRESH_COOKIE];
      if (!token) throw new AuthServiceError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
      const session = await authService.refresh(token);
      await issueCookies(reply, session.user._id.toString(), session.sessionId, session.refreshToken);
      return reply.send(success({ user: toPublicUser(session.user), expiresAt: session.expiresAt.toISOString() }, request.id));
    } catch (error) { clearSessionCookies(reply); return sendFailure(reply, request, error); }
  });

  app.post("/logout", async (request, reply) => {
    const sessionId = await authService.logout(request.cookies[REFRESH_COOKIE]);
    if (sessionId) disconnectRealtimeSession(sessionId);
    clearSessionCookies(reply);
    return reply.send(success({ signedOut: true }, request.id));
  });

  app.get("/me", async (request, reply) => {
    try {
      await request.jwtVerify();
      const userId = request.user.sub;
      const session = await SessionModel.findOne({ _id: request.user.sid, userId, expiresAt: { $gt: new Date() } });
      if (!session) throw new AuthServiceError(401, "SESSION_EXPIRED", "Your session is no longer valid.");
      const user = await UserModel.findById(userId);
      if (!user || user.status !== "active") throw new AuthServiceError(401, "SESSION_EXPIRED", "Your session is no longer valid.");
      return reply.send(success({ user: toPublicUser(user) }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.patch("/me", async (request, reply) => {
    try {
      await request.jwtVerify();
      const session = await SessionModel.findOne({ _id: request.user.sid, userId: request.user.sub, expiresAt: { $gt: new Date() } });
      if (!session) throw new AuthServiceError(401, "SESSION_EXPIRED", "Your session is no longer valid.");
      const input = parseBody(updateProfileSchema, request.body);
      for (const key of ["websiteUrl", "avatarUrl"] as const) {
        const value = input[key];
        if (value !== undefined && value !== null) {
          let url: URL;
          try { url = new URL(value); } catch { throw new AuthServiceError(400, "INVALID_PROFILE_URL", "Profile URLs must be valid HTTP or HTTPS URLs."); }
          if (url.protocol !== "http:" && url.protocol !== "https:") throw new AuthServiceError(400, "INVALID_PROFILE_URL", "Profile URLs must use HTTP or HTTPS.");
        }
      }
      const user = await authService.updateProfile(request.user.sub, input as Record<string, unknown>);
      return reply.send(success({ user: toPublicUser(user) }, request.id));
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        return reply.code(409).send({ code: "PROFILE_CONFLICT", message: "That username is already in use.", requestId: request.id, timestamp: new Date().toISOString() });
      }
      return sendFailure(reply, request, error);
    }
  });

  app.get("/me/managed-accounts", async (request, reply) => {
    try {
      const owner = await authenticatedOwner(request);
      const accounts = await UserModel.find({ managedByUserId: owner._id, isManagedAccount: true, status: "active" })
        .select("username displayName avatarUrl verified bio managedCategory followerCount followingCount videoCount createdAt")
        .sort({ createdAt: 1 }).lean();
      return reply.send(success({ accounts: accounts.map(account => ({ id: account._id.toString(), username: account.username, displayName: account.displayName, avatarUrl: account.avatarUrl, verified: account.verified, bio: account.bio, category: account.managedCategory ?? "", followerCount: account.followerCount ?? 0, followingCount: account.followingCount ?? 0, videoCount: account.videoCount ?? 0 })) }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/me/managed-accounts/seed", { config: { rateLimit: { max: 3, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      const owner = await authenticatedOwner(request);
      const existing = await UserModel.find({ managedByUserId: owner._id, isManagedAccount: true }).select("username").lean();
      const existingNames = new Set(existing.map(account => account.username));
      const created: string[] = [];
      for (const account of starterCreatorAccounts) {
        if (existingNames.has(account.username) || await UserModel.exists({ username: account.username })) continue;
        const passwordHash = await hashPassword(randomUUID() + randomUUID());
        await UserModel.create({
          email: `${account.username}@managed.nerloq.invalid`,
          username: account.username,
          displayName: account.displayName,
          passwordHash,
          role: "creator",
          isManagedAccount: true,
          managedByUserId: owner._id,
          managedCategory: account.category,
          bio: account.category,
        });
        created.push(account.username);
      }
      const accounts = await UserModel.find({ managedByUserId: owner._id, isManagedAccount: true, status: "active" })
        .select("username displayName avatarUrl verified bio managedCategory followerCount followingCount videoCount")
        .sort({ createdAt: 1 }).lean();
      return reply.code(201).send(success({ created, skipped: starterCreatorAccounts.filter(account => !created.includes(account.username)).map(account => account.username), accounts: accounts.map(account => ({ id: account._id.toString(), username: account.username, displayName: account.displayName, avatarUrl: account.avatarUrl, verified: account.verified, bio: account.bio, category: account.managedCategory ?? "", followerCount: account.followerCount ?? 0, followingCount: account.followingCount ?? 0, videoCount: account.videoCount ?? 0 })) }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

  app.post("/me/managed-accounts", { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }, async (request, reply) => {
    try {
      const owner = await authenticatedOwner(request);
      const body = request.body as { username?: unknown; displayName?: unknown; category?: unknown };
      const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
      const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
      const category = typeof body.category === "string" ? body.category.trim() : "";
      if (!/^[a-z0-9._]{3,30}$/.test(username) || displayName.length < 2 || displayName.length > 80 || category.length < 2 || category.length > 80) {
        throw new AuthServiceError(400, "INVALID_MANAGED_ACCOUNT", "Enter a valid username, display name and content category.");
      }
      const count = await UserModel.countDocuments({ managedByUserId: owner._id, isManagedAccount: true, status: { $ne: "deleted" } });
      if (count >= 50) throw new AuthServiceError(409, "MANAGED_ACCOUNT_LIMIT", "Your private owner workspace can manage up to 50 creator accounts.");
      const passwordHash = await hashPassword(randomUUID() + randomUUID());
      const account = await UserModel.create({ email: `${username}@managed.nerloq.invalid`, username, displayName, passwordHash, role: "creator", isManagedAccount: true, managedByUserId: owner._id, managedCategory: category, bio: category });
      return reply.code(201).send(success({ account: { id: account._id.toString(), username: account.username, displayName: account.displayName, category } }, request.id));
    } catch (error) { return sendFailure(reply, request, error); }
  });

};
