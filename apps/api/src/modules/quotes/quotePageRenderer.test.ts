import { describe, expect, it } from "vitest";
import { renderQuotePageHtml } from "./quotePageRenderer.js";

const BASE = { tenantSlug: "acme", quoteId: "q1", lineItems: [] };

describe("renderQuotePageHtml - auto-expiring quotes (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Auto-expiring quotes\")", () => {
  it("shows the accept/decline form for a sent quote whose expiration date hasn't passed yet", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "sent", expiration_date: "2099-01-01" } },
    });
    expect(html).toContain("accept-form");
    expect(html).not.toContain("can no longer be accepted");
  });

  it("hides the accept/decline form and shows an expired message once the expiration date has passed, even though the stored status is still 'sent'", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "sent", expiration_date: "2020-01-01" } },
    });
    expect(html).not.toContain("accept-form");
    expect(html).toContain("can no longer be accepted");
    expect(html).toContain("expired");
  });

  it("shows the expired message for a quote already stored as expired", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "expired" } },
    });
    expect(html).not.toContain("accept-form");
    expect(html).toContain("can no longer be accepted");
  });

  it("never treats a draft quote as expired, even with a past expiration date - it was never sent", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "draft", expiration_date: "2020-01-01" } },
    });
    expect(html).not.toContain("can no longer be accepted");
  });

  it("never overrides an already-terminal status (accepted) with expired", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "accepted", signed_by_name: "Jane Doe", expiration_date: "2020-01-01" } },
    });
    expect(html).toContain("Signed by");
    expect(html).not.toContain("can no longer be accepted");
  });
});
