import net from "node:net";

export class UnsafeUrlError extends Error {}

function isPrivateIpv4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const isUnspecified = a === 0;
  const isLoopback = a === 127;
  const isLinkLocal = a === 169 && b === 254; // includes cloud metadata (169.254.169.254)
  const isPrivate10 = a === 10;
  const isPrivate172 = a === 172 && b >= 16 && b <= 31;
  const isPrivate192 = a === 192 && b === 168;
  return isUnspecified || isLoopback || isLinkLocal || isPrivate10 || isPrivate172 || isPrivate192;
}

/** Same private/internal/link-local judgment as isPrivateIpv4, extended to
 * IPv6 - used both by assertPublicHttpUrl's literal-IP check below and by
 * lib/safeFetch.ts's dispatch-time DNS-resolution check, since a resolved
 * address can come back as either family. */
export function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (net.isIPv4(normalized)) return isPrivateIpv4(normalized);
  if (net.isIPv6(normalized)) {
    if (normalized === "::1" || normalized === "::") return true;
    const mapped = normalized.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (mapped) return isPrivateIpv4(mapped[1]);
    if (normalized.startsWith("fe80:")) return true; // link-local
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local, fc00::/7
    return false;
  }
  // Not a parseable IP literal at all - treat as unsafe rather than letting
  // an unrecognized shape through unchecked.
  return true;
}

/**
 * Blocks the obvious SSRF targets for a tenant-supplied URL this server
 * will later `fetch()` on its own (outgoing webhook delivery -
 * webhookDelivery.ts). Without this, a tenant could register a webhook
 * pointing at a cloud metadata endpoint or an internal service and this
 * server would dutifully fetch it from inside its own network.
 *
 * Deliberately a creation-time check, not a dispatch-time one: it doesn't
 * re-resolve DNS right before every delivery, so on its own it doesn't
 * defend against a DNS-rebinding attack (a hostname that resolves to a
 * public IP now and a private one later). That gap is closed at the
 * actual fetch call by lib/safeFetch.ts's `safeFetch`, which re-resolves
 * and re-validates at the exact moment of connecting - every real
 * dispatch site (webhookDelivery.ts, workflowEngine.ts's call_webhook)
 * uses that, not a bare `fetch()`. This function stays a fast,
 * synchronous, no-DNS check suitable for validating at registration time
 * (immediate feedback on an obviously bad URL, no network round-trip).
 */
export function assertPublicHttpUrl(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError(`Unsupported URL scheme "${url.protocol}" - only http/https are allowed`);
  }

  const hostname = url.hostname.toLowerCase();

  if (hostname === "localhost") {
    throw new UnsafeUrlError("URLs pointing at localhost/loopback addresses are not allowed");
  }

  if ((net.isIPv4(hostname) || net.isIPv6(hostname)) && isPrivateAddress(hostname)) {
    throw new UnsafeUrlError("URLs pointing at private/internal/link-local IP addresses are not allowed");
  }
}
