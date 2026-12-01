import { env, brand } from "@nova/config";
import { fetchWithTimeout } from "../../lib/fetchWithTimeout.js";

export class GoogleCalendarApiError extends Error {}

/** Same path in dev and prod: Vite's dev proxy and nginx's prod config both
 * forward "/api/*" to this Fastify server's root, so this one redirect URI
 * works unchanged in both - no separate dev/prod value to keep in sync. This
 * is also the exact string that must be pasted into the Google Cloud
 * project's Authorized redirect URIs. */
export function getRedirectUri(): string {
  return `${brand.url}/api/integrations/google-calendar/callback`;
}

const SCOPE = "https://www.googleapis.com/auth/calendar.events";

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.googleCalendar.clientId,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    // Forces Google to return a refresh_token on every consent, not just the
    // very first one - needed since a user can disconnect and reconnect.
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
  token_type: string;
}

async function postForm(url: string, body: Record<string, string>): Promise<unknown> {
  // See lib/fetchWithTimeout.ts - these calls run inside the calendar
  // OAuth callback / calendar-action routes' withTenant transaction.
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleCalendarApiError(
      `Google OAuth request failed (${res.status}): ${JSON.stringify(json)}`,
    );
  }
  return json;
}

export async function exchangeCodeForTokens(code: string): Promise<TokenResponse> {
  return postForm("https://oauth2.googleapis.com/token", {
    code,
    client_id: env.googleCalendar.clientId,
    client_secret: env.googleCalendar.clientSecret,
    redirect_uri: getRedirectUri(),
    grant_type: "authorization_code",
  }) as Promise<TokenResponse>;
}

export async function refreshAccessToken(
  refreshToken: string,
): Promise<{ access_token: string; expires_in: number; scope: string }> {
  return postForm("https://oauth2.googleapis.com/token", {
    refresh_token: refreshToken,
    client_id: env.googleCalendar.clientId,
    client_secret: env.googleCalendar.clientSecret,
    grant_type: "refresh_token",
  }) as Promise<{ access_token: string; expires_in: number; scope: string }>;
}

/** Best-effort - called on disconnect. Never let a revoke failure block
 * deleting our own stored connection row. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await fetchWithTimeout(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: "POST",
    });
  } catch {
    // ignored - best-effort only
  }
}

async function calendarGet(accessToken: string, path: string): Promise<unknown> {
  const res = await fetchWithTimeout(`https://www.googleapis.com/calendar/v3/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleCalendarApiError(`Google Calendar API request failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

async function calendarPost(accessToken: string, path: string, body: unknown): Promise<unknown> {
  const res = await fetchWithTimeout(`https://www.googleapis.com/calendar/v3/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleCalendarApiError(`Google Calendar API request failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

/** Fetches the connected Google account's address - the "primary" calendar's
 * id IS that address. Avoids needing a separate userinfo scope just to show
 * the user which Google account is connected. */
export async function getPrimaryCalendarEmail(accessToken: string): Promise<string> {
  const calendar = (await calendarGet(accessToken, "calendars/primary")) as { id: string };
  return calendar.id;
}

export interface BusyInterval {
  start: string;
  end: string;
}

export async function freeBusyQuery(accessToken: string, timeMinISO: string, timeMaxISO: string): Promise<BusyInterval[]> {
  const result = (await (async () => {
    const res = await fetchWithTimeout("https://www.googleapis.com/calendar/v3/freeBusy", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ timeMin: timeMinISO, timeMax: timeMaxISO, items: [{ id: "primary" }] }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new GoogleCalendarApiError(`Google Calendar freeBusy request failed (${res.status}): ${JSON.stringify(json)}`);
    }
    return json;
  })()) as { calendars: { primary: { busy: BusyInterval[] } } };
  return result.calendars.primary.busy;
}

export interface GoogleEvent {
  id: string;
  summary?: string;
  description?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  htmlLink: string;
}

export async function listUpcomingEvents(accessToken: string, timeMinISO: string, timeMaxISO: string): Promise<GoogleEvent[]> {
  const params = new URLSearchParams({
    timeMin: timeMinISO,
    timeMax: timeMaxISO,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "20",
  });
  const result = (await calendarGet(accessToken, `calendars/primary/events?${params.toString()}`)) as {
    items: GoogleEvent[];
  };
  return result.items;
}

export async function insertEvent(
  accessToken: string,
  params: { summary: string; description?: string; startISO: string; endISO: string; attendeeEmails?: string[] },
): Promise<GoogleEvent> {
  const path = `calendars/primary/events${params.attendeeEmails?.length ? "?sendUpdates=all" : ""}`;
  return calendarPost(accessToken, path, {
    summary: params.summary,
    description: params.description,
    start: { dateTime: params.startISO },
    end: { dateTime: params.endISO },
    attendees: params.attendeeEmails?.map((email) => ({ email })),
  }) as Promise<GoogleEvent>;
}
