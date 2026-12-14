import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { addLineItem, getDealLineItems, removeLineItem } from "../quotes/quotesService.js";

const AddLineItemBody = z.object({
  productName: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  productId: z.string().optional(),
  discountType: z.enum(["percent", "amount"]).optional(),
  discountValue: z.number().nonnegative().optional(),
  taxRate: z.number().nonnegative().optional(),
});

/**
 * Line items directly on Deals (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Line items directly on Deals") - same
 * `quote_line_item` object type and the same `addLineItem`/`removeLineItem`
 * in quotesService.ts, just pointed at a deal instead of a quote.
 */
export async function dealLineItemsRoutes(app: FastifyInstance) {
  app.get("/deals/:dealId/line-items", async (req) => {
    const session = requireSession(req);
    const { dealId } = req.params as { dealId: string };
    return withTenant(session.tenantId, (db) => getDealLineItems(db, session.tenantId, dealId));
  });

  app.post("/deals/:dealId/line-items", async (req, reply) => {
    const session = requireSession(req);
    const { dealId } = req.params as { dealId: string };
    const body = AddLineItemBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addLineItem(db, {
        tenantId: session.tenantId,
        dealId,
        productName: body.productName,
        quantity: body.quantity,
        unitPrice: body.unitPrice,
        productId: body.productId,
        discountType: body.discountType,
        discountValue: body.discountValue,
        taxRate: body.taxRate,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/deals/:dealId/line-items/:lineItemId", async (req, reply) => {
    const session = requireSession(req);
    const { dealId, lineItemId } = req.params as { dealId: string; lineItemId: string };
    await withTenant(session.tenantId, (db) =>
      removeLineItem(db, { tenantId: session.tenantId, dealId, lineItemId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });
}
