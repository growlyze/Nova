import { Prisma, prisma, withTenant, type TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord, updateRecord, ValidationError } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { resolveEffectivePriceBookId, resolveEffectiveUnitPrice } from "../priceBooks/priceBooksService.js";
import { ForbiddenError } from "../../lib/roles.js";

const LINE_ITEM_LABEL = "line_item_of";

/**
 * Quotes/CPQ built entirely on the generic object model - `quote` and
 * `quote_line_item` are ordinary seeded object types (seedDefaults.ts), no
 * new tables. A line item is its own object type, not a list-valued field
 * on Quote, because the generic model has no list-valued property - only
 * associations to other records (see docs/ARCHITECTURE.md -> "Core data
 * model"). `quote.total_amount` is maintained HERE, not user-edited
 * directly - there's no "computed property" concept in the generic model,
 * so keeping it in sync is this service's job, same way SavedReport's
 * result or Conversation.lastMessageAt are kept current by their own
 * services rather than the generic write path. A catalog pick's price
 * resolves through priceBooksService.ts (the quote's own price_book_id, or
 * the tenant's default book, or the product's base price) - see
 * addLineItem below.
 *
 * Line items directly on Deals (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Line items directly on Deals") - the same
 * `quote_line_item` object type and `line_item_of` association label,
 * just pointed at a `deal` record instead of a `quote` one (a distinct
 * AssociationDefinition, since those are keyed by (fromObjectType,
 * toObjectType, label) - no schema change needed). `addLineItem` /
 * `removeLineItem` take either `quoteId` or `dealId` (never both); a
 * deal's recalculated total writes `amount` instead of `total_amount` -
 * matching real HubSpot, where a deal's amount becomes driven by its line
 * items once any exist, same as a quote's total always has been.
 */

type LineItemOwner = { id: string; objectTypeName: "quote" | "deal" };

async function getLineItems(db: TenantDb, tenantId: string, ownerId: string) {
  const associations = await db.association.findMany({
    where: { tenantId, label: LINE_ITEM_LABEL, OR: [{ fromRecordId: ownerId }, { toRecordId: ownerId }] },
    include: { fromRecord: true, toRecord: true },
  });
  // Pre-existing bug fixed 2026-12-14 (surfaced by a new deal line-item
  // removal test): a soft-deleted line item (recycle bin, see
  // recordsService.ts's deleteRecord) still has its Association row, so
  // without this filter it kept counting toward the owner's recalculated
  // total/amount after "removal".
  return associations
    .map((a) => (a.fromRecordId === ownerId ? a.toRecord : a.fromRecord))
    .filter((record) => record.deletedAt === null);
}

async function recalculateTotal(db: TenantDb, tenantId: string, owner: LineItemOwner) {
  const lineItems = await getLineItems(db, tenantId, owner.id);
  const total = lineItems.reduce((sum, item) => {
    const lineTotal = Number((item.properties as Record<string, unknown>).line_total);
    return sum + (Number.isFinite(lineTotal) ? lineTotal : 0);
  }, 0);

  const propertyName = owner.objectTypeName === "deal" ? "amount" : "total_amount";
  await updateRecord(db, {
    tenantId,
    recordId: owner.id,
    properties: { [propertyName]: total },
    actorType: "SYSTEM",
    actorId: `${owner.objectTypeName}:${owner.id}`,
  });
}

export async function getQuoteWithLineItems(db: TenantDb, tenantId: string, quoteId: string) {
  const quoteType = await getObjectTypeByName(db, tenantId, "quote");
  const quote = await db.crmRecord.findFirstOrThrow({ where: { id: quoteId, tenantId, objectTypeId: quoteType.id } });
  const lineItems = await getLineItems(db, tenantId, quoteId);
  return { quote, lineItems };
}

export async function getDealLineItems(db: TenantDb, tenantId: string, dealId: string) {
  const dealType = await getObjectTypeByName(db, tenantId, "deal");
  await db.crmRecord.findFirstOrThrow({ where: { id: dealId, tenantId, objectTypeId: dealType.id } });
  return getLineItems(db, tenantId, dealId);
}

/**
 * Discount & tax (added 2026-12-12, see docs/ARCHITECTURE.md -> "Quote
 * line-item discounts & tax") - tax is applied AFTER the discount, same
 * order real CPQ tools use. An unset discountType/discountValue/taxRate
 * behaves exactly as before this feature (quantity * unitPrice).
 */
function computeLineTotal(params: {
  quantity: number;
  unitPrice: number;
  discountType?: "percent" | "amount" | null;
  discountValue?: number | null;
  taxRate?: number | null;
}): number {
  const subtotal = params.quantity * params.unitPrice;
  const discountValue = params.discountValue ?? 0;
  const discount = params.discountType === "amount" ? discountValue : subtotal * (discountValue / 100);
  const discounted = Math.max(0, subtotal - discount);
  const taxRate = params.taxRate ?? 0;
  return discounted + discounted * (taxRate / 100);
}

export async function addLineItem(
  db: TenantDb,
  params: {
    tenantId: string;
    /** Exactly one of quoteId/dealId must be set - see this file's doc
     * comment above. */
    quoteId?: string;
    dealId?: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    /** When set, the price actually charged is resolved server-side from
     * the owner's effective price book (never the client-supplied
     * unitPrice above) - a catalog pick can't be used to sneak in an
     * arbitrary price. A manual, non-catalog line item (no productId) still
     * uses unitPrice exactly as typed, unchanged behavior. Only a quote has
     * its own price_book_id override; a deal-owned line item always
     * resolves against the tenant's default book. */
    productId?: string;
    /** "percent" (of the subtotal) or "amount" (flat) - ignored (no
     * discount applied) unless discountValue is also set. */
    discountType?: "percent" | "amount";
    discountValue?: number;
    /** A percent, applied after the discount above. */
    taxRate?: number;
    /** Customer-selectable optional line items (added 2026-12-17, see
     * docs/ARCHITECTURE.md -> "Customer-selectable optional line items") -
     * when true, the public quote page lets the visitor uncheck this item
     * before accepting; unset/false (the default) behaves exactly as
     * before this feature - a required item the customer can't remove. */
    isOptional?: boolean;
    actorId: string;
  },
) {
  if (!params.quoteId && !params.dealId) throw new ValidationError("A line item must be attached to a quote or a deal.");
  if (params.quoteId && params.dealId) throw new ValidationError("A line item can't be attached to both a quote and a deal.");
  const ownerObjectTypeName: "quote" | "deal" = params.quoteId ? "quote" : "deal";
  const ownerId = (params.quoteId ?? params.dealId)!;

  const [ownerType, lineItemType] = await Promise.all([
    getObjectTypeByName(db, params.tenantId, ownerObjectTypeName),
    getObjectTypeByName(db, params.tenantId, "quote_line_item"),
  ]);
  const owner = await db.crmRecord.findFirstOrThrow({ where: { id: ownerId, tenantId: params.tenantId, objectTypeId: ownerType.id } });

  let unitPrice = params.unitPrice;
  if (params.productId) {
    const priceBookId = await resolveEffectivePriceBookId(
      db,
      params.tenantId,
      ownerObjectTypeName === "quote" ? ((owner.properties as Record<string, unknown>).price_book_id as string | null | undefined) : undefined,
    );
    unitPrice = await resolveEffectiveUnitPrice(db, params.tenantId, { productId: params.productId, priceBookId });
  }

  const discountType = params.discountValue ? (params.discountType ?? "percent") : undefined;

  // Built conditionally, not with always-present-but-possibly-undefined
  // keys - same convention setQuoteStatus below uses, since Prisma's Json
  // field rejects an object containing an explicit `undefined` value.
  const properties: Record<string, unknown> = {
    product_name: params.productName,
    quantity: params.quantity,
    unit_price: unitPrice,
  };
  if (discountType) {
    properties.discount_type = discountType;
    properties.discount_value = params.discountValue;
  }
  if (params.taxRate) properties.tax_rate = params.taxRate;
  if (params.isOptional) properties.is_optional = true;
  properties.line_total = computeLineTotal({
    quantity: params.quantity,
    unitPrice,
    discountType,
    discountValue: params.discountValue,
    taxRate: params.taxRate,
  });

  const lineItem = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: lineItemType.id,
    properties,
    actorType: "USER",
    actorId: params.actorId,
  });

  await createAssociation(db, {
    tenantId: params.tenantId,
    fromRecordId: lineItem.id,
    toRecordId: ownerId,
    fromObjectType: "quote_line_item",
    toObjectType: ownerObjectTypeName,
    label: LINE_ITEM_LABEL,
    actorType: "USER",
    actorId: params.actorId,
  });

  await recalculateTotal(db, params.tenantId, { id: ownerId, objectTypeName: ownerObjectTypeName });
  return lineItem;
}

export async function removeLineItem(
  db: TenantDb,
  params: { tenantId: string; quoteId?: string; dealId?: string; lineItemId: string; actorId: string },
) {
  if (!params.quoteId && !params.dealId) throw new ValidationError("A line item must be attached to a quote or a deal.");
  const ownerObjectTypeName: "quote" | "deal" = params.quoteId ? "quote" : "deal";
  const ownerId = (params.quoteId ?? params.dealId)!;

  await deleteRecord(db, { tenantId: params.tenantId, recordId: params.lineItemId, actorType: "USER", actorId: params.actorId });
  await recalculateTotal(db, params.tenantId, { id: ownerId, objectTypeName: ownerObjectTypeName });
}

/**
 * Shareable, unauthenticated quote view - same tenant-by-slug pattern as
 * every other /public/ route, but no visitor-token ownership check: the
 * quote id itself is the secret (same trust model as a shared document
 * link), there's no per-visitor identity to check it against.
 */
export async function getPublicQuote(tenantSlug: string, quoteId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;
  return withTenant(tenant.id, async (db) => {
    try {
      const result = await getQuoteWithLineItems(db, tenant.id, quoteId);
      return { ...result, tenantId: tenant.id };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return null;
      throw err;
    }
  });
}

/**
 * `signedByName`/`signatureDataUrl` are REQUIRED when `status === "accepted"`
 * - the point of capturing a signature is that acceptance can't happen
 * without one. Only the public accept flow (publicQuoteRoutes.ts) goes
 * through this check; the internal app lets a rep set `status` directly via
 * the generic property-update path (Quotes.tsx -> api.updateRecord) for
 * recording a verbal/offline agreement, which is a deliberately different,
 * lower-stakes action than a customer's own signed acceptance.
 */
export async function setQuoteStatus(
  db: TenantDb,
  params: {
    tenantId: string;
    quoteId: string;
    status: "draft" | "sent" | "accepted" | "declined";
    signedByName?: string;
    signatureDataUrl?: string;
    /** Customer-selectable optional line items (added 2026-12-17, see
     * docs/ARCHITECTURE.md -> "Customer-selectable optional line items") -
     * ids of this quote's OPTIONAL line items the visitor chose to keep.
     * Any optional item not in this list is removed as part of accepting
     * (and the total recalculated); a required, non-optional item is
     * never touched regardless of what's passed here. Ignored unless
     * `status === "accepted"`. Undefined (the internal app's generic
     * status-update path never passes this) means "don't touch any line
     * item" - unchanged behavior from before this feature existed. */
    keptOptionalLineItemIds?: string[];
    actorType: ActorType;
    actorId: string;
  },
) {
  // Auto-expiring quotes (added 2026-12-17, see docs/ARCHITECTURE.md ->
  // "Auto-expiring quotes") - checked by date here too, not just stored
  // `status`, so a visitor can't slip in an accept/decline during the gap
  // before the daily processAllDueQuoteExpirations tick flips the stored
  // status (same "self-healing render + eventually-consistent status"
  // belt-and-suspenders as the public page's own live check).
  if (params.status === "accepted" || params.status === "declined") {
    const quote = await getQuoteRecord(db, params.tenantId, params.quoteId);
    const quoteProps = quote.properties as Record<string, unknown>;
    if (String(quoteProps.status ?? "") === "expired" || isPastExpiration(quoteProps, new Date())) {
      throw new ValidationError("This quote has expired and can no longer be accepted or declined.");
    }
  }

  if (params.status === "accepted" && (!params.signedByName?.trim() || !params.signatureDataUrl?.trim())) {
    throw new ValidationError("Accepting a quote requires a typed name and a drawn signature.");
  }
  // signatureDataUrl is visitor-submitted (the public accept form's POST
  // body) and gets rendered back into an <img src> - escapeHtml at render
  // time stops it breaking out of the attribute, but doesn't stop a
  // non-image scheme (javascript:, an external tracking URL, ...) being
  // stored and later loaded as a "signature". Reject anything that isn't
  // actually an image data URL at the source, same trust boundary
  // reasoning as lib/html.ts's safeUrl (which this intentionally doesn't
  // reuse - safeUrl exists specifically to REJECT data: URLs for ordinary
  // tenant-authored links/images, the opposite of what's needed here).
  if (params.status === "accepted" && !params.signatureDataUrl!.startsWith("data:image/")) {
    throw new ValidationError("Signature must be a drawn image, not a link.");
  }

  const properties: Record<string, unknown> = { status: params.status };
  if (params.status === "accepted") {
    properties.signed_by_name = params.signedByName;
    properties.signature_image = params.signatureDataUrl;
    properties.signed_at = new Date().toISOString(); // server time, not client-supplied
  }

  const updated = await updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.quoteId,
    properties,
    actorType: params.actorType,
    actorId: params.actorId,
  });

  if (params.status === "accepted" && params.keptOptionalLineItemIds) {
    const lineItems = await getLineItems(db, params.tenantId, params.quoteId);
    const keptSet = new Set(params.keptOptionalLineItemIds);
    const toRemove = lineItems.filter(
      (item) => (item.properties as Record<string, unknown>).is_optional === true && !keptSet.has(item.id),
    );
    for (const item of toRemove) {
      await removeLineItem(db, { tenantId: params.tenantId, quoteId: params.quoteId, lineItemId: item.id, actorId: params.actorId });
    }
    // The line item removals above already recalculated total_amount, but
    // `updated` above is now stale (it reflects the pre-removal total) -
    // re-fetch so the caller sees the real final state.
    if (toRemove.length > 0) return getQuoteRecord(db, params.tenantId, params.quoteId);
  }

  return updated;
}

async function getQuoteRecord(db: TenantDb, tenantId: string, quoteId: string) {
  const quoteType = await getObjectTypeByName(db, tenantId, "quote");
  return db.crmRecord.findFirstOrThrow({ where: { id: quoteId, tenantId, objectTypeId: quoteType.id } });
}

/** Only this quote's assigned approver, or an owner/admin, may approve or
 * reject it - same owner/admin bypass tier used by every other capability
 * check in this app (lib/roles.ts), reused here rather than invented fresh
 * since there's no permission-set capability granular enough for "approve
 * this one quote" and HubSpot's own approval feature works the same way
 * (the named approver, or an account admin, can act on it). */
async function assertCanActOnApproval(db: TenantDb, params: { tenantId: string; quote: { properties: unknown }; actorUserId: string }) {
  const approverId = (params.quote.properties as Record<string, unknown>).approver_id;
  if (approverId && approverId === params.actorUserId) return;
  const actor = await db.user.findUniqueOrThrow({ where: { id: params.actorUserId } });
  if (actor.role === "owner" || actor.role === "admin") return;
  throw new ForbiddenError("Only this quote's assigned approver, or an owner/admin, can approve or reject it.");
}

/**
 * Quote/CPQ approval process (added 2026-12-14, see docs/ARCHITECTURE.md ->
 * "Quote/CPQ approval process") - HubSpot's real "quote approvals": before
 * a quote is sent, a rep can route it to a manager for sign-off instead of
 * sending it straight away. Only `draft` or a previously `rejected` quote
 * can (re)enter the approval queue - a quote already `pending_approval`,
 * `approved`, or further along shouldn't silently restart the process.
 */
export async function requestQuoteApproval(
  db: TenantDb,
  params: { tenantId: string; quoteId: string; approverUserId: string; actorType: ActorType; actorId: string },
) {
  const quote = await getQuoteRecord(db, params.tenantId, params.quoteId);
  const status = (quote.properties as Record<string, unknown>).status ?? "draft";
  if (status !== "draft" && status !== "rejected") {
    throw new ValidationError(`Can't request approval for a quote that's already "${status}".`);
  }

  const approverExists = await db.user.count({ where: { tenantId: params.tenantId, id: params.approverUserId } });
  if (!approverExists) throw new ValidationError("Approver must be a user in this tenant.");

  // Clears any previous rejection note on resubmission - nothing stale left
  // over from a prior round.
  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.quoteId,
    properties: { status: "pending_approval", approver_id: params.approverUserId, approval_note: null },
    actorType: params.actorType,
    actorId: params.actorId,
  });
}

export async function approveQuote(
  db: TenantDb,
  params: { tenantId: string; quoteId: string; actorUserId: string; actorType: ActorType; actorId: string },
) {
  const quote = await getQuoteRecord(db, params.tenantId, params.quoteId);
  if ((quote.properties as Record<string, unknown>).status !== "pending_approval") {
    throw new ValidationError("Only a quote pending approval can be approved.");
  }
  await assertCanActOnApproval(db, { tenantId: params.tenantId, quote, actorUserId: params.actorUserId });

  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.quoteId,
    properties: { status: "approved" },
    actorType: params.actorType,
    actorId: params.actorId,
  });
}

/**
 * Clone a quote (added 2026-12-17, see docs/ARCHITECTURE.md -> "Clone a
 * quote") - HubSpot's community ideas forum has a long-running request for
 * this ("Clone Quotes"); real HubSpot still requires picking a new
 * contact/company by hand even then. The clone starts fresh: `draft`
 * status, no approver/approval note, no signature/acceptance state - only
 * the reusable setup (name, price book, currency) and line items carry
 * over. Each line item is re-added via addLineItem with no `productId`, the
 * same "manual, non-catalog line item" path that keeps unitPrice exactly as
 * typed - a clone preserves the quoted price as-is even if the catalog
 * price has since changed, rather than silently re-pricing it.
 */
export async function cloneQuote(db: TenantDb, params: { tenantId: string; quoteId: string; actorId: string }) {
  const quoteType = await getObjectTypeByName(db, params.tenantId, "quote");
  const { quote, lineItems } = await getQuoteWithLineItems(db, params.tenantId, params.quoteId);
  const props = quote.properties as Record<string, unknown>;

  const clonedProperties: Record<string, unknown> = {
    name: `${String(props.name ?? quote.primaryLabel ?? "Quote")} (copy)`,
    status: "draft",
  };
  if (props.price_book_id) clonedProperties.price_book_id = props.price_book_id;
  if (props.currency) clonedProperties.currency = props.currency;

  const clone = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: quoteType.id,
    properties: clonedProperties,
    actorType: "USER",
    actorId: params.actorId,
  });

  for (const item of lineItems) {
    const p = item.properties as Record<string, unknown>;
    await addLineItem(db, {
      tenantId: params.tenantId,
      quoteId: clone.id,
      productName: String(p.product_name ?? ""),
      quantity: Number(p.quantity ?? 0),
      unitPrice: Number(p.unit_price ?? 0),
      discountType: p.discount_type as "percent" | "amount" | undefined,
      discountValue: p.discount_value !== undefined && p.discount_value !== null ? Number(p.discount_value) : undefined,
      taxRate: p.tax_rate !== undefined && p.tax_rate !== null ? Number(p.tax_rate) : undefined,
      isOptional: p.is_optional === true,
      actorId: params.actorId,
    });
  }

  return getQuoteWithLineItems(db, params.tenantId, clone.id);
}

export async function rejectQuote(
  db: TenantDb,
  params: { tenantId: string; quoteId: string; note?: string; actorUserId: string; actorType: ActorType; actorId: string },
) {
  const quote = await getQuoteRecord(db, params.tenantId, params.quoteId);
  if ((quote.properties as Record<string, unknown>).status !== "pending_approval") {
    throw new ValidationError("Only a quote pending approval can be rejected.");
  }
  await assertCanActOnApproval(db, { tenantId: params.tenantId, quote, actorUserId: params.actorUserId });

  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.quoteId,
    properties: { status: "rejected", approval_note: params.note?.trim() || null },
    actorType: params.actorType,
    actorId: params.actorId,
  });
}

/**
 * Auto-expiring quotes (added 2026-12-17, see docs/ARCHITECTURE.md ->
 * "Auto-expiring quotes") - closes the gap found in Quotes/CPQ's own
 * parity check: `expiration_date` was cosmetic only, shown on the public
 * quote page but never acted on (real HubSpot auto-flips an un-acted-on
 * quote to "expired" once its expiration date passes). Only a quote still
 * "in flight" - `sent`, `approved`, or `pending_approval` - ever expires;
 * a `draft` was never shown to a customer, and `accepted`/`declined`/
 * `rejected`/`expired` are already terminal, so there's nothing to flip.
 */
const EXPIRABLE_QUOTE_STATUSES = new Set(["sent", "approved", "pending_approval"]);

function isPastExpiration(properties: Record<string, unknown>, now: Date): boolean {
  const raw = properties.expiration_date;
  if (typeof raw !== "string" && typeof raw !== "number") return false;
  const parsed = new Date(raw);
  return !Number.isNaN(parsed.getTime()) && parsed.getTime() < now.getTime();
}

async function expireQuotesForTenant(db: TenantDb, tenantId: string, now: Date) {
  const quoteType = await getObjectTypeByName(db, tenantId, "quote");
  const quotes = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: quoteType.id } });

  for (const quote of quotes) {
    const props = quote.properties as Record<string, unknown>;
    if (!EXPIRABLE_QUOTE_STATUSES.has(String(props.status ?? ""))) continue;
    if (!isPastExpiration(props, now)) continue;

    await updateRecord(db, {
      tenantId,
      recordId: quote.id,
      properties: { status: "expired" },
      actorType: "SYSTEM",
      actorId: "quote-expiration-processor",
    });
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueDateTriggers/
 * purgeAllExpiredRecycleBinRecords (no job queue yet, see
 * docs/ROADMAP.md). Day-granularity on purpose, same reasoning as those -
 * `expiration_date` is a calendar date, not a timestamp, so there's no
 * "due at this exact minute" state a daily tick could miss.
 */
export async function processAllDueQuoteExpirations(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => expireQuotesForTenant(db, tenant.id, now));
  }
}
