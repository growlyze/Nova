import PDFDocument from "pdfkit";

interface QuoteLike {
  primaryLabel: string | null;
  properties: unknown;
}
interface LineItemLike {
  properties: unknown;
}

function propsOf(properties: unknown): Record<string, unknown> {
  return properties && typeof properties === "object" ? (properties as Record<string, unknown>) : {};
}

/**
 * Same "free-text property, never ISO-4217 validated" fallback as
 * apps/web/src/money.ts's formatMoney - a typo'd/missing currency code
 * must never fail PDF generation.
 */
function formatMoney(amount: number, currencyCode?: string): string {
  try {
    return amount.toLocaleString("en-US", { style: "currency", currency: currencyCode || "USD" });
  } catch {
    return `${amount.toLocaleString("en-US")} ${currencyCode ?? ""}`.trim();
  }
}

const COLUMNS = [
  { label: "Item", width: 170 },
  { label: "Qty", width: 45 },
  { label: "Unit price", width: 85 },
  { label: "Discount", width: 70 },
  { label: "Tax", width: 45 },
  { label: "Line total", width: 85 },
] as const;

/**
 * PDF export of a quote (added 2026-12-17, see docs/ARCHITECTURE.md ->
 * "Quote PDF export") - closes the parity gap found in Quotes/CPQ's own
 * audit (real HubSpot auto-generates a downloadable PDF alongside the
 * hosted web page; this app only ever had the web page). `pdfkit` is a
 * pure-JS PDF generator with no headless-browser/Chromium dependency - a
 * deliberately lighter choice than puppeteer/playwright for a one-page
 * document like this, same "no new heavy dependency when a light one will
 * do" instinct as the signature pad's dependency-free canvas script.
 * Renders to an in-memory Buffer rather than streaming straight to the
 * HTTP response, which keeps the route handlers simple (one Buffer in,
 * one `reply.send(buffer)` out) at the cost of holding one quote's PDF in
 * memory at a time - entirely fine at this document's size.
 */
export function generateQuotePdf(params: { quote: QuoteLike; lineItems: LineItemLike[] }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: "LETTER" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const props = propsOf(params.quote.properties);
    const currency = typeof props.currency === "string" ? props.currency : undefined;
    const title = params.quote.primaryLabel ?? String(props.name ?? "Quote");
    const status = String(props.status ?? "draft");

    doc.fontSize(20).font("Helvetica-Bold").text(title);
    doc.moveDown(0.3);
    doc.fontSize(10).font("Helvetica").fillColor("#555").text(`Status: ${status}`);
    if (props.expiration_date) doc.text(`Expires: ${String(props.expiration_date)}`);
    doc.fillColor("#000");
    doc.moveDown();

    const tableLeft = doc.x;
    let y = doc.y;

    function row(cells: string[], opts: { bold?: boolean; top?: boolean } = {}) {
      doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(9);
      let x = tableLeft;
      if (opts.top) {
        doc.moveTo(tableLeft, y).lineTo(tableLeft + COLUMNS.reduce((s, c) => s + c.width, 0), y).strokeColor("#ccc").stroke();
        y += 6;
      }
      for (let i = 0; i < COLUMNS.length; i++) {
        const align = i === 0 ? "left" : "right";
        doc.text(cells[i] ?? "", x, y, { width: COLUMNS[i]!.width, align });
        x += COLUMNS[i]!.width;
      }
      y += 18;
    }

    row(COLUMNS.map((c) => c.label), { bold: true });
    for (const item of params.lineItems) {
      const p = propsOf(item.properties);
      const discountValue = Number(p.discount_value ?? 0);
      const discountCell = discountValue > 0 ? (p.discount_type === "amount" ? formatMoney(discountValue, currency) : `${discountValue}%`) : "-";
      const taxRate = Number(p.tax_rate ?? 0);
      row([
        String(p.product_name ?? ""),
        String(p.quantity ?? ""),
        formatMoney(Number(p.unit_price ?? 0), currency),
        discountCell,
        taxRate > 0 ? `${taxRate}%` : "-",
        formatMoney(Number(p.line_total ?? 0), currency),
      ]);
    }
    row(["", "", "", "", "Total", formatMoney(Number(props.total_amount ?? 0), currency)], { bold: true, top: true });

    doc.y = y + 20;
    if (status === "accepted" && props.signed_by_name) {
      doc.fontSize(10).font("Helvetica").fillColor("#000");
      doc.text(`Signed by: ${String(props.signed_by_name)}${props.signed_at ? ` on ${new Date(String(props.signed_at)).toLocaleString()}` : ""}`);
      const signatureImage = typeof props.signature_image === "string" ? props.signature_image : null;
      if (signatureImage?.startsWith("data:image/")) {
        try {
          const base64 = signatureImage.split(",")[1];
          if (base64) doc.image(Buffer.from(base64, "base64"), { fit: [220, 80] });
        } catch {
          // A corrupt/unexpected signature image must never fail the whole
          // PDF - the text line above already records who signed and when.
        }
      }
    }

    doc.end();
  });
}
