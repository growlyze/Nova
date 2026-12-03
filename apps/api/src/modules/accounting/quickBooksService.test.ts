import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  disconnectQuickBooks,
  getQuickBooksConnectionStatus,
  pushQuoteToQuickBooks,
  QuickBooksNotConnectedError,
} from "./quickBooksService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("quickBooksService", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("reports not connected when no connection exists", async () => {
    tenantId = await createTestTenant();
    const status = await withTenant(tenantId, (db) => getQuickBooksConnectionStatus(db, tenantId));
    expect(status).toEqual({ connected: false });
  });

  it("reports connected with the stored realmId once a connection row exists", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      db.quickBooksConnection.create({
        data: { tenantId, userId: "u1", realmId: "123456789", accessTokenEnc: "enc-token" },
      }),
    );

    const status = await withTenant(tenantId, (db) => getQuickBooksConnectionStatus(db, tenantId));
    expect(status).toEqual({ connected: true, realmId: "123456789" });
    expect(JSON.stringify(status)).not.toContain("enc-token");
  });

  it("disconnectQuickBooks clears the stored connection", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      db.quickBooksConnection.create({
        data: { tenantId, userId: "u1", realmId: "123456789", accessTokenEnc: "enc-token" },
      }),
    );
    await withTenant(tenantId, (db) => disconnectQuickBooks(db, { tenantId, actorId: "u1" }));

    const status = await withTenant(tenantId, (db) => getQuickBooksConnectionStatus(db, tenantId));
    expect(status).toEqual({ connected: false });
  });

  it("disconnectQuickBooks is a no-op when nothing is connected", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, (db) => disconnectQuickBooks(db, { tenantId, actorId: "u1" }));
    expect(result).toEqual({ ok: true });
  });

  it("pushQuoteToQuickBooks throws QuickBooksNotConnectedError when not connected", async () => {
    tenantId = await createTestTenant();
    await expect(
      withTenant(tenantId, (db) => pushQuoteToQuickBooks(db, { tenantId, quoteId: "q1" })),
    ).rejects.toThrow(QuickBooksNotConnectedError);
  });

  it("pushQuoteToQuickBooks throws the honest not-yet-built error once connected", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      db.quickBooksConnection.create({
        data: { tenantId, userId: "u1", realmId: "123456789", accessTokenEnc: "enc-token" },
      }),
    );
    await expect(
      withTenant(tenantId, (db) => pushQuoteToQuickBooks(db, { tenantId, quoteId: "q1" })),
    ).rejects.toThrow(/requires a live QuickBooks sandbox company/);
  });
});
