import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
import { getQuoteWithLineItems, setQuoteStatus } from "./quotesService.js";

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
