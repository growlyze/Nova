import { describe, expect, it } from "vitest";
import { generateQuotePdf } from "./quotePdf.js";

/**
 * No PDF text-extraction library is used here (the point is just "it
 * produces a real, well-formed PDF with no thrown error," not pixel-level
 * content assertions) - every PDF starts with the literal "%PDF-" header
 * and pdfkit's own `doc.on("end", ...)` only fires once the trailer has
 * been written, so a resolved, non-trivial-sized Buffer starting with
 * that header is a reasonable proxy for "this is a real PDF."
 */
describe("generateQuotePdf (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Quote PDF export\")", () => {
  it("generates a well-formed PDF for a quote with line items", async () => {
    const pdf = await generateQuotePdf({
      quote: { primaryLabel: "Acme deal", properties: { status: "sent", total_amount: 150, currency: "USD", expiration_date: "2099-01-01" } },
      lineItems: [{ properties: { product_name: "Widget", quantity: 2, unit_price: 50, discount_value: 10, discount_type: "percent", tax_rate: 5, line_total: 94.5 } }],
    });

    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(500);
  });

  it("generates a PDF with no line items at all", async () => {
    const pdf = await generateQuotePdf({ quote: { primaryLabel: "Empty quote", properties: { status: "draft" } }, lineItems: [] });
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("includes the signature image for an accepted quote without throwing", async () => {
    const pdf = await generateQuotePdf({
      quote: {
        primaryLabel: "Signed quote",
        properties: {
          status: "accepted",
          signed_by_name: "Jane Doe",
          signed_at: "2026-06-01T12:00:00.000Z",
          signature_image:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      },
      lineItems: [],
    });
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("never throws on a corrupt signature image - the rest of the PDF still generates", async () => {
    const pdf = await generateQuotePdf({
      quote: { primaryLabel: "Bad signature", properties: { status: "accepted", signed_by_name: "Jane Doe", signature_image: "data:image/png;base64,not-valid-base64!!" } },
      lineItems: [],
    });
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });
});
