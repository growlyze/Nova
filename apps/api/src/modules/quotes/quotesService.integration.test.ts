import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
import { addLineItem, getDealLineItems, getQuoteWithLineItems, removeLineItem, setQuoteStatus } from "./quotesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("quotes - e-signature capture", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeQuote(tenantId: string) {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      return createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Test quote", status: "sent" },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("rejects accepting a quote with no signature, as a clean validation error", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await expect(
        setQuoteStatus(db, { tenantId, quoteId: quote.id, status: "accepted", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects a signature value that isn't an image data URL", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await expect(
        setQuoteStatus(db, {
          tenantId,
          quoteId: quote.id,
          status: "accepted",
          signedByName: "Jane Doe",
          signatureDataUrl: "javascript:alert(1)",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("accepts a quote with a name and a real signature image, and it's readable back", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await setQuoteStatus(db, {
        tenantId,
        quoteId: quote.id,
        status: "accepted",
        signedByName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        actorType: "USER",
        actorId: "test",
      });

      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      const props = fetched.properties as Record<string, unknown>;
      expect(props.status).toBe("accepted");
      expect(props.signed_by_name).toBe("Jane Doe");
      expect(String(props.signature_image)).toMatch(/^data:image\/png/);
      expect(props.signed_at).toBeTruthy();
    });
  });
});

describe.skipIf(!dbAvailable)("quotes - line-item discounts & tax (added 2026-12-12, see docs/ARCHITECTURE.md -> \"Quote line-item discounts & tax\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeQuote(tenantId: string) {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      return createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Test quote", status: "draft" },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("applies no discount/tax when neither is given, same as before this feature", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const lineItem = await addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Widget",
        quantity: 2,
        unitPrice: 50,
        actorId: "test",
      });
      expect((lineItem.properties as Record<string, unknown>).line_total).toBe(100);

      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).total_amount).toBe(100);
    });
  });

  it("applies a percent discount before a percent tax", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      // subtotal 200, 10% discount -> 180, 10% tax -> 198
      const lineItem = await addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Widget",
        quantity: 2,
        unitPrice: 100,
        discountType: "percent",
        discountValue: 10,
        taxRate: 10,
        actorId: "test",
      });
      expect((lineItem.properties as Record<string, unknown>).line_total).toBe(198);
    });
  });

  it("applies a flat-amount discount, defaulting discount type to percent only when unset", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      // subtotal 100, flat $20 discount -> 80, no tax -> 80
      const lineItem = await addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Widget",
        quantity: 1,
        unitPrice: 100,
        discountType: "amount",
        discountValue: 20,
        actorId: "test",
      });
      const props = lineItem.properties as Record<string, unknown>;
      expect(props.line_total).toBe(80);
      expect(props.discount_type).toBe("amount");
    });
  });

  it("never lets a discount push a line total negative", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      // subtotal 50, flat $999 discount would go negative - clamped to 0
      const lineItem = await addLineItem(db, {
        tenantId,
        quoteId: quote.id,
        productName: "Widget",
        quantity: 1,
        unitPrice: 50,
        discountType: "amount",
        discountValue: 999,
        actorId: "test",
      });
      expect((lineItem.properties as Record<string, unknown>).line_total).toBe(0);
    });
  });
});

describe.skipIf(!dbAvailable)("line items directly on Deals (added 2026-12-14, see docs/ARCHITECTURE.md -> \"Line items directly on Deals\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeDeal(tenantId: string) {
    return withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "Test deal" }, actorType: "USER", actorId: "test" });
    });
  }

  it("rejects a line item given neither a quoteId nor a dealId", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await expect(
        addLineItem(db, { tenantId, productName: "Widget", quantity: 1, unitPrice: 10, actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects a line item given both a quoteId and a dealId", async () => {
    tenantId = await createTestTenant();
    const deal = await makeDeal(tenantId);
    await withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      const quote = await createRecord(db, { tenantId, objectTypeId: quoteType.id, properties: { name: "Test quote" }, actorType: "USER", actorId: "test" });
      await expect(
        addLineItem(db, { tenantId, quoteId: quote.id, dealId: deal.id, productName: "Widget", quantity: 1, unitPrice: 10, actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("adding a line item to a deal sets the deal's amount from the line item total, without a quote", async () => {
    tenantId = await createTestTenant();
    const deal = await makeDeal(tenantId);

    await withTenant(tenantId, async (db) => {
      const lineItem = await addLineItem(db, { tenantId, dealId: deal.id, productName: "Widget", quantity: 3, unitPrice: 50, actorId: "test" });
      expect((lineItem.properties as Record<string, unknown>).line_total).toBe(150);

      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const fetched = await db.crmRecord.findFirstOrThrow({ where: { id: deal.id, tenantId, objectTypeId: dealType.id } });
      expect((fetched.properties as Record<string, unknown>).amount).toBe(150);

      const lineItems = await getDealLineItems(db, tenantId, deal.id);
      expect(lineItems).toHaveLength(1);
    });
  });

  it("removing a deal's line item recalculates the deal's amount back down", async () => {
    tenantId = await createTestTenant();
    const deal = await makeDeal(tenantId);

    await withTenant(tenantId, async (db) => {
      const first = await addLineItem(db, { tenantId, dealId: deal.id, productName: "Widget", quantity: 1, unitPrice: 100, actorId: "test" });
      await addLineItem(db, { tenantId, dealId: deal.id, productName: "Gadget", quantity: 1, unitPrice: 25, actorId: "test" });

      await removeLineItem(db, { tenantId, dealId: deal.id, lineItemId: first.id, actorId: "test" });

      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const fetched = await db.crmRecord.findFirstOrThrow({ where: { id: deal.id, tenantId, objectTypeId: dealType.id } });
      expect((fetched.properties as Record<string, unknown>).amount).toBe(25);
    });
  });
});
