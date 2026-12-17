import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  addLineItem,
  approveQuote,
  cloneQuote,
  getQuoteWithLineItems,
  rejectQuote,
  removeLineItem,
  requestQuoteApproval,
} from "./quotesService.js";
import { generateQuotePdf } from "./quotePdf.js";

const RequestApprovalBody = z.object({
  approverUserId: z.string().min(1),
});

const RejectQuoteBody = z.object({
  note: z.string().optional(),
});

const AddLineItemBody = z.object({
  productName: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  // When picked from the catalog, the server re-resolves the real price
  // from the quote's effective price book rather than trusting unitPrice -
  // see quotesService.ts's addLineItem.
  productId: z.string().optional(),
  // Discount & tax (added 2026-12-12) - see "Quote line-item discounts &
  // tax" in docs/ARCHITECTURE.md.
  discountType: z.enum(["percent", "amount"]).optional(),
  discountValue: z.number().nonnegative().optional(),
  taxRate: z.number().nonnegative().optional(),
  // Customer-selectable optional line items (added 2026-12-17) - see
  // "Customer-selectable optional line items" in docs/ARCHITECTURE.md.
  isOptional: z.boolean().optional(),
});

export async function quotesRoutes(app: FastifyInstance) {
  app.get("/quotes/:quoteId", async (req) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    return withTenant(session.tenantId, (db) => getQuoteWithLineItems(db, session.tenantId, quoteId));
  });

  // Quote PDF export (added 2026-12-17, see docs/ARCHITECTURE.md -> "Quote
  // PDF export").
  app.get("/quotes/:quoteId/pdf", async (req, reply) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    const { quote, lineItems } = await withTenant(session.tenantId, (db) => getQuoteWithLineItems(db, session.tenantId, quoteId));
    const pdf = await generateQuotePdf({ quote, lineItems });
    return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="quote.pdf"`).send(pdf);
  });

  app.post("/quotes/:quoteId/line-items", async (req, reply) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    const body = AddLineItemBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addLineItem(db, {
        tenantId: session.tenantId,
        quoteId,
        productName: body.productName,
        quantity: body.quantity,
        unitPrice: body.unitPrice,
        productId: body.productId,
        discountType: body.discountType,
        discountValue: body.discountValue,
        taxRate: body.taxRate,
        isOptional: body.isOptional,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  // Clone a quote (added 2026-12-17, see docs/ARCHITECTURE.md -> "Clone a
  // quote").
  app.post("/quotes/:quoteId/clone", async (req, reply) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    const created = await withTenant(session.tenantId, (db) => cloneQuote(db, { tenantId: session.tenantId, quoteId, actorId: session.userId }));
    return reply.code(201).send(created);
  });

  app.delete("/quotes/:quoteId/line-items/:lineItemId", async (req, reply) => {
    const session = requireSession(req);
    const { quoteId, lineItemId } = req.params as { quoteId: string; lineItemId: string };
    await withTenant(session.tenantId, (db) =>
      removeLineItem(db, { tenantId: session.tenantId, quoteId, lineItemId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  // Quote/CPQ approval process (added 2026-12-14, see docs/ARCHITECTURE.md
  // -> "Quote/CPQ approval process").
  app.post("/quotes/:quoteId/request-approval", async (req) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    const body = RequestApprovalBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      requestQuoteApproval(db, {
        tenantId: session.tenantId,
        quoteId,
        approverUserId: body.approverUserId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });

  app.post("/quotes/:quoteId/approve", async (req) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    return withTenant(session.tenantId, (db) =>
      approveQuote(db, { tenantId: session.tenantId, quoteId, actorUserId: session.userId, actorType: "USER", actorId: session.userId }),
    );
  });

  app.post("/quotes/:quoteId/reject", async (req) => {
    const session = requireSession(req);
    const { quoteId } = req.params as { quoteId: string };
    const body = RejectQuoteBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      rejectQuote(db, {
        tenantId: session.tenantId,
        quoteId,
        note: body.note,
        actorUserId: session.userId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });
}
