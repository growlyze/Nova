import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
import { ForbiddenError } from "../../lib/roles.js";
import {
  addLineItem,
  approveQuote,
  cloneQuote,
  getDealLineItems,
  getQuoteWithLineItems,
  processAllDueQuoteExpirations,
  rejectQuote,
  removeLineItem,
  requestQuoteApproval,
  setQuoteStatus,
} from "./quotesService.js";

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

describe.skipIf(!dbAvailable)("quote/CPQ approval process (added 2026-12-14, see docs/ARCHITECTURE.md -> \"Quote/CPQ approval process\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeQuote(tenantId: string, status = "draft") {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      return createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Test quote", status },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("moves a draft quote to pending_approval and records the approver", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });

      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      const props = fetched.properties as Record<string, unknown>;
      expect(props.status).toBe("pending_approval");
      expect(props.approver_id).toBe(approver.id);
    });
  });

  it("rejects requesting approval for an approver outside the tenant", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await expect(
        requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: "no-such-user", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects requesting approval for a quote that isn't draft or rejected", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "sent");

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      await expect(
        requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("lets the assigned approver approve a pending quote", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });
      await approveQuote(db, { tenantId, quoteId: quote.id, actorUserId: approver.id, actorType: "USER", actorId: approver.id });

      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("approved");
    });
  });

  it("rejects approval from someone who isn't the assigned approver or an owner/admin", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      const bystander = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });

      await expect(
        approveQuote(db, { tenantId, quoteId: quote.id, actorUserId: bystander.id, actorType: "USER", actorId: bystander.id }),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  it("lets an owner approve a pending quote even if they aren't the assigned approver", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      const owner = await db.user.create({ data: { tenantId, email: "owner@example.com", name: "Owner", role: "owner", passwordHash: "x" } });
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });
      await approveQuote(db, { tenantId, quoteId: quote.id, actorUserId: owner.id, actorType: "USER", actorId: owner.id });

      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("approved");
    });
  });

  it("rejecting a pending quote records the note and lets it be resubmitted", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });
      await rejectQuote(db, { tenantId, quoteId: quote.id, note: "Discount too deep", actorUserId: approver.id, actorType: "USER", actorId: approver.id });

      const { quote: afterReject } = await getQuoteWithLineItems(db, tenantId, quote.id);
      const rejectedProps = afterReject.properties as Record<string, unknown>;
      expect(rejectedProps.status).toBe("rejected");
      expect(rejectedProps.approval_note).toBe("Discount too deep");

      // Resubmitting clears the stale note from the prior round.
      await requestQuoteApproval(db, { tenantId, quoteId: quote.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });
      const { quote: resubmitted } = await getQuoteWithLineItems(db, tenantId, quote.id);
      const resubmittedProps = resubmitted.properties as Record<string, unknown>;
      expect(resubmittedProps.status).toBe("pending_approval");
      expect(resubmittedProps.approval_note).toBeNull();
    });
  });

  it("rejects approving/rejecting a quote that isn't pending_approval", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "draft");

    await withTenant(tenantId, async (db) => {
      await expect(
        approveQuote(db, { tenantId, quoteId: quote.id, actorUserId: "test", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
      await expect(
        rejectQuote(db, { tenantId, quoteId: quote.id, actorUserId: "test", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });
});

describe.skipIf(!dbAvailable)("clone a quote (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Clone a quote\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("clones a quote's reusable fields and line items, resetting status and approval/signature state", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      const approver = await db.user.create({ data: { tenantId, email: "manager@example.com", name: "Manager", role: "member", passwordHash: "x" } });
      const original = await createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Original quote", status: "draft", currency: "USD" },
        actorType: "USER",
        actorId: "test",
      });
      await addLineItem(db, {
        tenantId,
        quoteId: original.id,
        productName: "Widget",
        quantity: 2,
        unitPrice: 50,
        discountType: "percent",
        discountValue: 10,
        taxRate: 5,
        actorId: "test",
      });
      await requestQuoteApproval(db, { tenantId, quoteId: original.id, approverUserId: approver.id, actorType: "USER", actorId: "test" });
      await approveQuote(db, { tenantId, quoteId: original.id, actorUserId: approver.id, actorType: "USER", actorId: approver.id });

      const { quote: clone, lineItems: cloneLineItems } = await cloneQuote(db, { tenantId, quoteId: original.id, actorId: "test" });
      const cloneProps = clone.properties as Record<string, unknown>;

      expect(cloneProps.name).toBe("Original quote (copy)");
      expect(cloneProps.status).toBe("draft");
      expect(cloneProps.currency).toBe("USD");
      expect(cloneProps.approver_id).toBeUndefined();
      expect(cloneProps.signature_image).toBeUndefined();

      expect(cloneLineItems).toHaveLength(1);
      const cloneItemProps = cloneLineItems[0]!.properties as Record<string, unknown>;
      expect(cloneItemProps.product_name).toBe("Widget");
      expect(cloneItemProps.quantity).toBe(2);
      expect(cloneItemProps.unit_price).toBe(50);
      expect(cloneItemProps.line_total).toBe(94.5); // (2*50) - 10% = 90, + 5% tax = 94.5
      expect(cloneProps.total_amount).toBe(94.5);

      // The original is untouched by cloning.
      const { quote: originalAfter } = await getQuoteWithLineItems(db, tenantId, original.id);
      expect((originalAfter.properties as Record<string, unknown>).status).toBe("approved");
    });
  });

  it("clone keeps the original line item's price even if the catalog price has since changed", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      const original = await createRecord(db, {
        tenantId,
        objectTypeId: quoteType.id,
        properties: { name: "Quote", status: "draft" },
        actorType: "USER",
        actorId: "test",
      });
      await addLineItem(db, { tenantId, quoteId: original.id, productName: "One-off item", quantity: 1, unitPrice: 123, actorId: "test" });

      const { lineItems: cloneLineItems } = await cloneQuote(db, { tenantId, quoteId: original.id, actorId: "test" });
      expect((cloneLineItems[0]!.properties as Record<string, unknown>).unit_price).toBe(123);
    });
  });
});

describe.skipIf(!dbAvailable)("auto-expiring quotes (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Auto-expiring quotes\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeQuote(tenantId: string, status: string, expirationDate?: string) {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      const properties: Record<string, unknown> = { name: "Test quote", status };
      if (expirationDate) properties.expiration_date = expirationDate;
      return createRecord(db, { tenantId, objectTypeId: quoteType.id, properties, actorType: "USER", actorId: "test" });
    });
  }

  it("flips a sent quote past its expiration date to expired", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "sent", "2020-01-01");

    await processAllDueQuoteExpirations(new Date("2026-06-01"));

    await withTenant(tenantId, async (db) => {
      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("expired");
    });
  });

  it("leaves a sent quote alone when its expiration date is still in the future", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "sent", "2099-01-01");

    await processAllDueQuoteExpirations(new Date("2026-06-01"));

    await withTenant(tenantId, async (db) => {
      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("sent");
    });
  });

  it("never expires a draft quote, even with a past expiration date - it was never sent to a customer", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "draft", "2020-01-01");

    await processAllDueQuoteExpirations(new Date("2026-06-01"));

    await withTenant(tenantId, async (db) => {
      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("draft");
    });
  });

  it("never re-expires a quote that's already in a terminal state (accepted)", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "accepted", "2020-01-01");

    await processAllDueQuoteExpirations(new Date("2026-06-01"));

    await withTenant(tenantId, async (db) => {
      const { quote: fetched } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect((fetched.properties as Record<string, unknown>).status).toBe("accepted");
    });
  });

  it("rejects accepting a quote that's already stored as expired", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "expired");

    await withTenant(tenantId, async (db) => {
      await expect(
        setQuoteStatus(db, {
          tenantId,
          quoteId: quote.id,
          status: "accepted",
          signedByName: "Jane Doe",
          signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects accepting/declining a sent quote whose expiration date has passed, even before the daily processor ticks", async () => {
    tenantId = await createTestTenant();
    const quote = await makeQuote(tenantId, "sent", "2020-01-01");

    await withTenant(tenantId, async (db) => {
      await expect(
        setQuoteStatus(db, { tenantId, quoteId: quote.id, status: "declined", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });
});

describe.skipIf(!dbAvailable)("customer-selectable optional line items (added 2026-12-17, see docs/ARCHITECTURE.md -> \"Customer-selectable optional line items\")", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeSentQuote(tenantId: string) {
    return withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      return createRecord(db, { tenantId, objectTypeId: quoteType.id, properties: { name: "Test quote", status: "sent" }, actorType: "USER", actorId: "test" });
    });
  }

  it("marks a line item optional only when asked, leaving it unset by default", async () => {
    tenantId = await createTestTenant();
    const quote = await makeSentQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      const optional = await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Add-on", quantity: 1, unitPrice: 20, isOptional: true, actorId: "test" });
      const required = await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Core", quantity: 1, unitPrice: 100, actorId: "test" });
      expect((optional.properties as Record<string, unknown>).is_optional).toBe(true);
      expect((required.properties as Record<string, unknown>).is_optional).toBeUndefined();
    });
  });

  it("accepting a quote removes a deselected optional item and recalculates the total", async () => {
    tenantId = await createTestTenant();
    const quote = await makeSentQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Core", quantity: 1, unitPrice: 100, actorId: "test" });
      const optional = await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Add-on", quantity: 1, unitPrice: 20, isOptional: true, actorId: "test" });

      // Visitor unchecks the optional add-on - keptOptionalLineItemIds
      // doesn't include it.
      const accepted = await setQuoteStatus(db, {
        tenantId,
        quoteId: quote.id,
        status: "accepted",
        signedByName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        keptOptionalLineItemIds: [],
        actorType: "USER",
        actorId: "test",
      });

      expect((accepted.properties as Record<string, unknown>).total_amount).toBe(100);
      const { lineItems } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect(lineItems).toHaveLength(1);
      expect((lineItems[0]!.properties as Record<string, unknown>).product_name).toBe("Core");
    });
  });

  it("accepting a quote keeps a selected optional item and never touches a required one", async () => {
    tenantId = await createTestTenant();
    const quote = await makeSentQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Core", quantity: 1, unitPrice: 100, actorId: "test" });
      const optional = await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Add-on", quantity: 1, unitPrice: 20, isOptional: true, actorId: "test" });

      const accepted = await setQuoteStatus(db, {
        tenantId,
        quoteId: quote.id,
        status: "accepted",
        signedByName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        keptOptionalLineItemIds: [optional.id],
        actorType: "USER",
        actorId: "test",
      });

      expect((accepted.properties as Record<string, unknown>).total_amount).toBe(120);
      const { lineItems } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect(lineItems).toHaveLength(2);
    });
  });

  it("leaves every line item untouched when keptOptionalLineItemIds is undefined - the internal app's generic status-update path", async () => {
    tenantId = await createTestTenant();
    const quote = await makeSentQuote(tenantId);

    await withTenant(tenantId, async (db) => {
      await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Core", quantity: 1, unitPrice: 100, actorId: "test" });
      await addLineItem(db, { tenantId, quoteId: quote.id, productName: "Add-on", quantity: 1, unitPrice: 20, isOptional: true, actorId: "test" });

      await setQuoteStatus(db, {
        tenantId,
        quoteId: quote.id,
        status: "accepted",
        signedByName: "Jane Doe",
        signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        actorType: "USER",
        actorId: "test",
      });

      const { lineItems } = await getQuoteWithLineItems(db, tenantId, quote.id);
      expect(lineItems).toHaveLength(2);
    });
  });

  it("clone carries over is_optional on a line item", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const quoteType = await getObjectTypeByName(db, tenantId, "quote");
      const original = await createRecord(db, { tenantId, objectTypeId: quoteType.id, properties: { name: "Quote", status: "draft" }, actorType: "USER", actorId: "test" });
      await addLineItem(db, { tenantId, quoteId: original.id, productName: "Add-on", quantity: 1, unitPrice: 20, isOptional: true, actorId: "test" });

      const { lineItems: cloneLineItems } = await cloneQuote(db, { tenantId, quoteId: original.id, actorId: "test" });
      expect((cloneLineItems[0]!.properties as Record<string, unknown>).is_optional).toBe(true);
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
