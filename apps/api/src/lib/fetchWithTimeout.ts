/**
 * Found live (2026-12-01) via a real bug: the workflow engine's
 * `call_webhook` action ran its outbound `fetch()` inside the SAME db
 * transaction as the record mutation that triggered it (`withTenant`
 * wraps every call - see packages/db/src/client.ts), which has its own
 * ~5s default timeout. A slow/unresponsive external endpoint blew that
 * timeout and failed the ENTIRE transaction, not just the one action -
 * including the record creation that triggered it. Every external
 * fetch() this app makes from inside a withTenant transaction (OAuth
 * token exchange, Twilio calls, Google Calendar API calls, this new
 * webhook action) shares the same exposure. A short client-side timeout,
 * well under Prisma's default, turns "the external service is slow" back
 * into an ordinary caught failure for that one call, instead of taking
 * the whole write down with it.
 */
export async function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 3000, ...rest } = init;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...rest, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Request to ${url} timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
