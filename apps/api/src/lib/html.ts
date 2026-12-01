/**
 * Shared by every renderer that turns tenant-authored content into HTML
 * served to anonymous members of the public (pages, lead-capture forms) -
 * the actual trust boundary, since a tenant could otherwise plant script/
 * javascript: content a visitor's browser would execute.
 */

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "\"":
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

/** Only allow http(s) URLs - rejects javascript:, data:, etc. Returns "#" for anything else. */
export function safeUrl(value: unknown): string {
  const str = String(value ?? "");
  try {
    const url = new URL(str);
    if (url.protocol === "http:" || url.protocol === "https:") return url.toString();
  } catch {
    // not an absolute URL - fall through
  }
  return "#";
}
