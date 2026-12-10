import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord, updateRecord } from "../records/recordsService.js";

/**
 * Price books (HubSpot's term) are plain `price_book`/`price_book_entry`
 * object types (seedDefaults.ts) - no new tables. An entry overrides one
 * product's price within one book via plain string id properties, not
 * Associations (see seedDefaults.ts's price_book_entry comment); this
 * module fetches-and-filters in application code, the same convention
 * recordsService.ts's listRecords uses for any properties-JSON lookup.
 */

/** A quote's own price_book_id wins if set; otherwise the tenant's one
 * `is_default` book (if any); otherwise null, meaning "just use each
 * product's base unit_price". */
export async function resolveEffectivePriceBookId(
  db: TenantDb,
  tenantId: string,
  quotePriceBookId: string | null | undefined,
): Promise<string | null> {
  if (quotePriceBookId) return quotePriceBookId;

  const priceBookType = await getObjectTypeByName(db, tenantId, "price_book");
  const books = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: priceBookType.id } });
  const defaultBook = books.find((b) => (b.properties as Record<string, unknown>).is_default === true);
  return defaultBook?.id ?? null;
}

/** The price a product resolves to under a given (possibly null) price
 * book - the book's override entry for that product if one exists, else
 * the product's own base unit_price. */
export async function resolveEffectiveUnitPrice(
  db: TenantDb,
  tenantId: string,
  params: { productId: string; priceBookId: string | null },
): Promise<number> {
  const product = await db.crmRecord.findFirstOrThrow({ where: { id: params.productId, tenantId } });
  const baseline = Number((product.properties as Record<string, unknown>).unit_price ?? 0);

  if (!params.priceBookId) return baseline;

  const entryType = await getObjectTypeByName(db, tenantId, "price_book_entry");
  const entries = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: entryType.id } });
  const match = entries.find((e) => {
    const p = e.properties as Record<string, unknown>;
    return p.price_book_id === params.priceBookId && p.product_id === params.productId;
  });
  if (!match) return baseline;

  const overridden = Number((match.properties as Record<string, unknown>).unit_price);
  return Number.isFinite(overridden) ? overridden : baseline;
}

/** Entries for one book, enriched with the product's name/SKU so the
 * price-book UI doesn't need a separate round trip per row. */
export async function listPriceBookEntries(db: TenantDb, tenantId: string, priceBookId: string) {
  const entryType = await getObjectTypeByName(db, tenantId, "price_book_entry");
  const allEntries = await db.crmRecord.findMany({
    where: { tenantId, objectTypeId: entryType.id },
    orderBy: { createdAt: "desc" },
  });
  const entries = allEntries.filter((e) => (e.properties as Record<string, unknown>).price_book_id === priceBookId);

  const productIds = entries.map((e) => String((e.properties as Record<string, unknown>).product_id));
  const products = productIds.length ? await db.crmRecord.findMany({ where: { tenantId, id: { in: productIds } } }) : [];
  const productsById = new Map(products.map((p) => [p.id, p]));

  return entries.map((entry) => {
    const productId = String((entry.properties as Record<string, unknown>).product_id);
    const product = productsById.get(productId);
    return {
      ...entry,
      productName: product ? (product.primaryLabel ?? String((product.properties as Record<string, unknown>).name ?? "")) : "(deleted product)",
    };
  });
}

/** One entry per (price_book, product) - updates the existing row for that
 * pair instead of creating a duplicate override. */
export async function upsertPriceBookEntry(
  db: TenantDb,
  params: { tenantId: string; priceBookId: string; productId: string; unitPrice: number; actorId: string },
) {
  const entryType = await getObjectTypeByName(db, params.tenantId, "price_book_entry");
  const existingEntries = await db.crmRecord.findMany({ where: { tenantId: params.tenantId, objectTypeId: entryType.id } });
  const existing = existingEntries.find((e) => {
    const p = e.properties as Record<string, unknown>;
    return p.price_book_id === params.priceBookId && p.product_id === params.productId;
  });

  if (existing) {
    return updateRecord(db, {
      tenantId: params.tenantId,
      recordId: existing.id,
      properties: { unit_price: params.unitPrice },
      actorType: "USER",
      actorId: params.actorId,
    });
  }

  return createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: entryType.id,
    properties: { price_book_id: params.priceBookId, product_id: params.productId, unit_price: params.unitPrice },
    actorType: "USER",
    actorId: params.actorId,
  });
}

export async function removePriceBookEntry(db: TenantDb, params: { tenantId: string; entryId: string; actorId: string }) {
  await deleteRecord(db, { tenantId: params.tenantId, recordId: params.entryId, actorType: "USER", actorId: params.actorId });
}

/** Exactly one `price_book` can have is_default true at a time - enforced
 * here, not left to the client to toggle two records in two separate
 * requests (which a race or a forgotten second call could leave
 * inconsistent). */
export async function setDefaultPriceBook(db: TenantDb, tenantId: string, params: { priceBookId: string; actorId: string }) {
  const priceBookType = await getObjectTypeByName(db, tenantId, "price_book");
  const books = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: priceBookType.id } });
  await db.crmRecord.findFirstOrThrow({ where: { id: params.priceBookId, tenantId, objectTypeId: priceBookType.id } });

  for (const book of books) {
    const isTarget = book.id === params.priceBookId;
    const currentlyDefault = (book.properties as Record<string, unknown>).is_default === true;
    if (isTarget === currentlyDefault) continue;
    await updateRecord(db, {
      tenantId,
      recordId: book.id,
      properties: { is_default: isTarget },
      actorType: "USER",
      actorId: params.actorId,
    });
  }
}
