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

describe("renderQuotePageHtml - customer-selectable optional line items (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Customer-selectable optional line items\")", () => {
  it("shows a checkbox for an optional item, associated with the accept form, on a sent quote", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "sent" } },
      lineItems: [
        { id: "li-optional", properties: { product_name: "Add-on", is_optional: true, line_total: 20 } },
        { id: "li-required", properties: { product_name: "Core", line_total: 100 } },
      ],
    });
    expect(html).toContain('name="keepItem_li-optional"');
    expect(html).toContain('form="accept-form"');
    expect(html).not.toContain('name="keepItem_li-required"');
    expect(html).toContain("<th>Include</th>");
  });

  it("omits the selection column entirely when no line item is optional", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "sent" } },
      lineItems: [{ id: "li-required", properties: { product_name: "Core", line_total: 100 } }],
    });
    expect(html).not.toContain("<th>Include</th>");
    expect(html).not.toContain("keepItem_");
  });

  it("never shows selectable checkboxes once a quote is no longer open to a response (accepted)", () => {
    const html = renderQuotePageHtml({
      ...BASE,
      quote: { primaryLabel: "Q", properties: { status: "accepted", signed_by_name: "Jane Doe" } },
      lineItems: [{ id: "li-optional", properties: { product_name: "Add-on", is_optional: true, line_total: 20 } }],
    });
    expect(html).not.toContain("<th>Include</th>");
    expect(html).not.toContain("keepItem_");
  });
});
