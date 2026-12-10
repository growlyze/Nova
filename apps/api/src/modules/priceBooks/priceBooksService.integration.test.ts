import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addLineItem } from "../quotes/quotesService.js";
import {
  resolveEffectivePriceBookId,
  resolveEffectiveUnitPrice,
  setDefaultPriceBook,
  upsertPriceBookEntry,
} from "./priceBooksService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("price books", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeProduct(unitPrice: number) {
    return withTenant(tenantId, async (db) => {
      const productType = await getObjectTypeByName(db, tenantId, "product");
      return createRecord(db, {
        tenantId,
        objectTypeId: productType.id,
        properties: { name: "Widget", unit_price: unitPrice },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  async function makePriceBook(isDefault: boolean) {
    return withTenant(tenantId, async (db) => {
      const bookType = await getObjectTypeByName(db, tenantId, "price_book");
      return createRecord(db, {
        tenantId,
        objectTypeId: bookType.id,
        properties: { name: "Partner pricing", currency: "USD", is_default: isDefault },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  async function makeQuote(priceBookId?: string) {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      return createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Test quote", status: "draft", ...(priceBookId ? { price_book_id: priceBookId } : {}) },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("falls back to the product's base price when no price book applies", async () => {
    tenantId = await createTestTenant();
    const product = await makeProduct(100);

    await withTenant(tenantId, async (db) => {
      const price = await resolveEffectiveUnitPrice(db, tenantId, { productId: product.id, priceBookId: null });
      expect(price).toBe(100);
    });
  });

  it("uses a price book's override entry over the product's base price", async () => {
    tenantId = await createTestTenant();
    const product = await makeProduct(100);
    const book = await makePriceBook(false);

    await withTenant(tenantId, async (db) => {
      await upsertPriceBookEntry(db, { tenantId, priceBookId: book.id, productId: product.id, unitPrice: 75, actorId: "test" });
      const price = await resolveEffectiveUnitPrice(db, tenantId, { productId: product.id, priceBookId: book.id });
      expect(price).toBe(75);
    });
  });

  it("upserting an entry again updates it in place rather than duplicating", async () => {
    tenantId = await createTestTenant();
    const product = await makeProduct(100);
    const book = await makePriceBook(false);

    await withTenant(tenantId, async (db) => {
      await upsertPriceBookEntry(db, { tenantId, priceBookId: book.id, productId: product.id, unitPrice: 75, actorId: "test" });
      await upsertPriceBookEntry(db, { tenantId, priceBookId: book.id, productId: product.id, unitPrice: 60, actorId: "test" });
      const entryType = await getObjectTypeByName(db, tenantId, "price_book_entry");
      const all = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: entryType.id } });
      expect(all).toHaveLength(1);
      expect(Number((all[0].properties as Record<string, unknown>).unit_price)).toBe(60);
    });
  });

  it("resolves to the tenant's default book when the quote has none chosen", async () => {
    tenantId = await createTestTenant();
    const book = await makePriceBook(true);

    await withTenant(tenantId, async (db) => {
      const resolved = await resolveEffectivePriceBookId(db, tenantId, undefined);
      expect(resolved).toBe(book.id);
    });
  });

  it("prefers the quote's own price book over the tenant default", async () => {
    tenantId = await createTestTenant();
    await makePriceBook(true);
    const explicitBook = await makePriceBook(false);

    await withTenant(tenantId, async (db) => {
      const resolved = await resolveEffectivePriceBookId(db, tenantId, explicitBook.id);
      expect(resolved).toBe(explicitBook.id);
    });
  });

  it("setDefaultPriceBook unsets every other book's default flag", async () => {
    tenantId = await createTestTenant();
    const bookA = await makePriceBook(true);
    const bookB = await makePriceBook(false);

    await withTenant(tenantId, async (db) => {
      await setDefaultPriceBook(db, tenantId, { priceBookId: bookB.id, actorId: "test" });
      const bookType = await getObjectTypeByName(db, tenantId, "price_book");
      const all = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: bookType.id } });
      const a = all.find((r) => r.id === bookA.id)!;
      const b = all.find((r) => r.id === bookB.id)!;
      expect((a.properties as Record<string, unknown>).is_default).toBe(false);
      expect((b.properties as Record<string, unknown>).is_default).toBe(true);
    });
  });

  it("addLineItem resolves the real price server-side from the quote's price book, ignoring a tampered client unitPrice", async () => {
    tenantId = await createTestTenant();
    const product = await makeProduct(100);
    const book = await makePriceBook(false);

    await withTenant(tenantId, async (db) => {
      await upsertPriceBookEntry(db, { tenantId, priceBookId: book.id, productId: product.id, unitPrice: 42, actorId: "test" });
    });
    const quote = await makeQuote(book.id);

    const lineItem = await withTenant(tenantId, (db) =>
      addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Widget",
        quantity: 2,
        unitPrice: 999, // a malicious/stale client value - must be ignored since productId is set
        productId: product.id,
        actorId: "test",
      }),
    );

    const props = lineItem.properties as Record<string, unknown>;
    expect(props.unit_price).toBe(42);
    expect(props.line_total).toBe(84);
  });

  it("a manual (non-catalog) line item still uses the client-supplied price as-is", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote();

    const lineItem = await withTenant(tenantId, (db) =>
      addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Ad hoc consulting hour",
        quantity: 3,
        unitPrice: 150,
        actorId: "test",
      }),
    );

    const props = lineItem.properties as Record<string, unknown>;
    expect(props.unit_price).toBe(150);
    expect(props.line_total).toBe(450);
  });
});
