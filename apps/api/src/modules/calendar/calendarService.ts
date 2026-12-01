import jwt from "jsonwebtoken";
import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { env } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import {
  buildAuthUrl,
  exchangeCodeForTokens,
  freeBusyQuery,
  getPrimaryCalendarEmail,
  insertEvent,
  listUpcomingEvents as googleListUpcomingEvents,
  refreshAccessToken,
  revokeToken,
} from "./googleCalendarClient.js";

export class CalendarNotConnectedError extends Error {}

const STATE_PURPOSE = "google_calendar_connect";
interface ConnectState {
  tenantId: string;
  userId: string;
  purpose: typeof STATE_PURPOSE;
}

/** Carries tenant/user identity through the Google OAuth redirect, since the
 * callback request is the user's raw browser navigating back with no bearer
 * token - this signed, short-lived, purpose-tagged JWT is both the identity
 * carrier and the CSRF protection (an attacker can't forge a valid one
 * without JWT_SECRET, and `purpose` keeps it from being confused with a
 * real session token even though both are HS256 JWTs signed by the same key). */
export function createConnectState(params: { tenantId: string; userId: string }): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: ConnectState = { ...params, purpose: STATE_PURPOSE };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "10m" });
}

export function verifyConnectState(state: string): { tenantId: string; userId: string } {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(state, env.jwtSecret) as ConnectState;
  if (claims.purpose !== STATE_PURPOSE) {
    throw new Error("invalid OAuth state");
  }
  return { tenantId: claims.tenantId, userId: claims.userId };
}

export function getAuthUrl(params: { tenantId: string; userId: string }): string {
  return buildAuthUrl(createConnectState(params));
}

export async function handleOAuthCallback(
  db: TenantDb,
  params: { tenantId: string; userId: string; code: string },
) {
  const tokens = await exchangeCodeForTokens(params.code);
  const existing = await db.calendarConnection.findUnique({
    where: { tenantId_userId_provider: { tenantId: params.tenantId, userId: params.userId, provider: "GOOGLE" } },
  });

  // prompt=consent on the auth URL means Google should always return a
  // refresh_token, but fall back to the existing one defensively rather than
  // overwriting it with nothing if Google ever omits it on a reconnect.
  const refreshToken = tokens.refresh_token ?? (existing ? decryptSecret(existing.refreshTokenEnc) : undefined);
  if (!refreshToken) {
    throw new Error("Google did not return a refresh token - try disconnecting and reconnecting");
  }

  const googleEmail = await getPrimaryCalendarEmail(tokens.access_token);

  const connection = await db.calendarConnection.upsert({
    where: { tenantId_userId_provider: { tenantId: params.tenantId, userId: params.userId, provider: "GOOGLE" } },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      provider: "GOOGLE",
      googleEmail,
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: encryptSecret(refreshToken),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      scope: tokens.scope,
    },
    update: {
      googleEmail,
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: encryptSecret(refreshToken),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      scope: tokens.scope,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.userId,
    action: "calendar.connect",
    after: { googleEmail },
  });

  return connection;
}

export async function getConnectionStatus(db: TenantDb, tenantId: string, userId: string) {
  const connection = await db.calendarConnection.findUnique({
    where: { tenantId_userId_provider: { tenantId, userId, provider: "GOOGLE" } },
  });
  if (!connection) return { connected: false as const };
  return { connected: true as const, googleEmail: connection.googleEmail, connectedAt: connection.createdAt };
}

export async function disconnect(
  db: TenantDb,
  params: { tenantId: string; userId: string; actorType: ActorType; actorId: string },
) {
  const connection = await db.calendarConnection.findUnique({
    where: { tenantId_userId_provider: { tenantId: params.tenantId, userId: params.userId, provider: "GOOGLE" } },
  });
  if (!connection) return { ok: true as const };

  await revokeToken(decryptSecret(connection.refreshTokenEnc));
  await db.calendarConnection.delete({ where: { id: connection.id } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "calendar.disconnect",
  });

  return { ok: true as const };
}

/** Returns a live access token, refreshing and persisting it first if the
 * stored one is expired or about to be (60s buffer for request latency). */
async function getValidAccessToken(db: TenantDb, tenantId: string, userId: string): Promise<string> {
  const connection = await db.calendarConnection.findUnique({
    where: { tenantId_userId_provider: { tenantId, userId, provider: "GOOGLE" } },
  });
  if (!connection) {
    throw new CalendarNotConnectedError(
      "Google Calendar is not connected for this user - connect it from the Calendar section first.",
    );
  }

  if (connection.expiresAt.getTime() > Date.now() + 60_000) {
    return decryptSecret(connection.accessTokenEnc);
  }

  const refreshed = await refreshAccessToken(decryptSecret(connection.refreshTokenEnc));
  await db.calendarConnection.update({
    where: { id: connection.id },
    data: {
      accessTokenEnc: encryptSecret(refreshed.access_token),
      expiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
    },
  });
  return refreshed.access_token;
}

export async function checkAvailability(
  db: TenantDb,
  params: { tenantId: string; userId: string; startISO: string; endISO: string },
) {
  const accessToken = await getValidAccessToken(db, params.tenantId, params.userId);
  const busy = await freeBusyQuery(accessToken, params.startISO, params.endISO);
  return { isFree: busy.length === 0, busy };
}

export async function listUpcomingEvents(
  db: TenantDb,
  params: { tenantId: string; userId: string; daysAhead?: number },
) {
  const accessToken = await getValidAccessToken(db, params.tenantId, params.userId);
  const now = new Date();
  const until = new Date(now.getTime() + (params.daysAhead ?? 14) * 24 * 60 * 60 * 1000);
  const events = await googleListUpcomingEvents(accessToken, now.toISOString(), until.toISOString());
  return events.map((e) => ({
    id: e.id,
    summary: e.summary ?? "(no title)",
    start: e.start.dateTime ?? e.start.date,
    end: e.end.dateTime ?? e.end.date,
    htmlLink: e.htmlLink,
  }));
}

export async function createEvent(
  db: TenantDb,
  params: {
    tenantId: string;
    userId: string;
    summary: string;
    description?: string;
    startISO: string;
    endISO: string;
    attendeeEmails?: string[];
    actorType: ActorType;
    actorId: string;
  },
) {
  const accessToken = await getValidAccessToken(db, params.tenantId, params.userId);
  const event = await insertEvent(accessToken, params);

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "calendar.event.create",
    after: { summary: params.summary, startISO: params.startISO, endISO: params.endISO },
  });

  return {
    id: event.id,
    summary: event.summary ?? params.summary,
    start: event.start.dateTime ?? event.start.date,
    end: event.end.dateTime ?? event.end.date,
    htmlLink: event.htmlLink,
  };
}
