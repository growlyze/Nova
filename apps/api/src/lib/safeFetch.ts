import dns from "node:dns";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici";
import { isPrivateAddress, UnsafeUrlError } from "./urlSafety.js";

/**
 * A `dns.lookup`-compatible function that validates every resolved
 * address is public BEFORE handing it back to the caller, and is called
 * by undici's Agent at the exact moment it opens the TCP connection -
 * not earlier. That timing is the whole point: resolving DNS separately
 * ahead of the fetch (then handing the fetch a hostname to re-resolve
 * itself) reopens exactly the gap a DNS-rebinding attack needs - an
 * attacker's DNS record can serve a public IP for an initial check and a
 * private one moments later for the real request. Validating inside the
 * same lookup the connection itself uses closes that gap: there is no
 * second, separate resolution for an attacker to time against.
 */
const safeLookup: typeof dns.lookup = ((hostname: string, options: unknown, callback?: unknown) => {
  const cb = (typeof options === "function" ? options : callback) as (
    err: NodeJS.ErrnoException | null,
    address: unknown,
    family?: number,
  ) => void;
  const opts = (typeof options === "function" ? {} : (options as dns.LookupOptions | undefined)) ?? {};

  dns.lookup(hostname, { ...opts, all: true }, (err, result) => {
    if (err) return cb(err, undefined, undefined);
    const addresses = result as dns.LookupAddress[];
    const unsafe = addresses.find((a) => isPrivateAddress(a.address));
    if (unsafe) {
      return cb(
        new UnsafeUrlError(`"${hostname}" resolved to a private/internal address (${unsafe.address}) - request blocked`),
        undefined,
        undefined,
      );
    }
    if (opts.all) return cb(null, addresses, undefined);
    return cb(null, addresses[0]?.address, addresses[0]?.family);
  });
}) as typeof dns.lookup;

// One shared Agent, not one per call - undici recommends reusing Agents
// for connection pooling, and the lookup function above is stateless.
const safeAgent = new Agent({ connect: { lookup: safeLookup } });

/**
 * Drop-in for `fetch()` when the URL is tenant-supplied and will be
 * dispatched to directly (outgoing webhooks) - re-validates at the exact
 * moment of connecting via `safeAgent` above, closing the gap
 * `assertPublicHttpUrl`'s own doc comment names. Always call
 * `assertPublicHttpUrl` first too (cheap, synchronous, catches an
 * obviously bad URL before this ever reaches the network) - this
 * function is the dispatch-time backstop, not a replacement for it.
 */
export async function safeFetch(
  url: string,
  init: UndiciRequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 3000, ...rest } = init;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // undiciFetch returns undici's own Response, structurally compatible
    // with the global one for every property this app's callers use
    // (status, text(), headers, ok); cast at the boundary so callers can
    // keep treating this exactly like the global fetch() it replaces.
    return (await undiciFetch(url, {
      ...rest,
      dispatcher: safeAgent,
      signal: controller.signal as UndiciRequestInit["signal"],
    })) as unknown as Response;
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err;
    // undici's fetch wraps a connection-time failure (including our own
    // safeLookup throwing UnsafeUrlError) in a generic "fetch failed"
    // TypeError with the real error as `.cause` - unwrap it so a blocked
    // DNS-rebinding attempt surfaces its actual, specific message instead
    // of a useless one, same "don't let error-handling plumbing swallow
    // the real cause" lesson as the sandboxed-code-runner disposal bug.
    if (err instanceof Error && err.cause instanceof UnsafeUrlError) throw err.cause;
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Request to ${url} timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
