import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { sendEmail } from "./emailSender.js";
import { suppressEmail } from "./suppressionService.js";
import {
  applyPreferenceCenterSubmission,
  createSubscriptionType,
  getPreferenceCenterState,
  isOptedOutOfSubscriptionType,
  optOutOfSubscriptionType,
} from "./subscriptionTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("granular email subscription types / preference center (added 2026-12-12)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "lets a contact opt out of one subscription type while remaining subscribed to another",
    async () => {
      tenantId = await createTestTenant();

      const { productUpdates, promotions } = await withTenant(tenantId, async (db) => {
        const productUpdates = await createSubscriptionType(db, { tenantId, name: "Product updates", key: "product-updates" });
        const promotions = await createSubscriptionType(db, { tenantId, name: "Promotions", key: "promotions" });
        await optOutOfSubscriptionType(db, { tenantId, subscriptionTypeId: promotions.id, email: "jane@example.com" });
        return { productUpdates, promotions };
      });

      await withTenant(tenantId, async (db) => {
        expect(await isOptedOutOfSubscriptionType(db, { tenantId, subscriptionTypeId: promotions.id, email: "jane@example.com" })).toBe(true);
        expect(await isOptedOutOfSubscriptionType(db, { tenantId, subscriptionTypeId: productUpdates.id, email: "jane@example.com" })).toBe(
          false,
        );

        // Opted out of "promotions" - sendEmail skips the send entirely and
        // logs "suppressed", exactly like the global EmailSuppression case,
        // but WITHOUT ever touching EmailSuppression itself.
        await sendEmail(db, {
          tenantId,
          toAddress: "jane@example.com",
          subject: "50% off everything",
          body: "Sale!",
          subscriptionTypeId: promotions.id,
        });
        const promoLog = await db.emailSendLog.findFirstOrThrow({
          where: { tenantId, toAddress: "jane@example.com", subject: "50% off everything" },
        });
        expect(promoLog.status).toBe("suppressed");

        // Still subscribed to "product updates" - sendEmail proceeds past
        // the per-type check (no SMTP configured in this test environment,
        // so the attempt itself still fails further down, same as every
        // other email-sending integration test in this module - the point
        // here is only that it got PAST the subscription-type suppression
        // check).
        await expect(
          sendEmail(db, {
            tenantId,
            toAddress: "jane@example.com",
            subject: "New feature shipped",
            body: "Check it out",
            subscriptionTypeId: productUpdates.id,
          }),
        ).rejects.toThrow();
        const updateLog = await db.emailSendLog.findFirstOrThrow({
          where: { tenantId, toAddress: "jane@example.com", subject: "New feature shipped" },
        });
        expect(updateLog.status).toBe("failed");
      });
    },
    20000,
  );

  it(
    "a global unsubscribe still suppresses every category regardless of per-type state",
    async () => {
      tenantId = await createTestTenant();

      const type = await withTenant(tenantId, async (db) => {
        const type = await createSubscriptionType(db, { tenantId, name: "Newsletter", key: "newsletter" });
        // Explicitly NOT opted out of this specific type...
        await suppressEmail(db, { tenantId, email: "bob@example.com" }); // ...but globally unsubscribed.
        return type;
      });

      await withTenant(tenantId, async (db) => {
        expect(await isOptedOutOfSubscriptionType(db, { tenantId, subscriptionTypeId: type.id, email: "bob@example.com" })).toBe(false);

        await sendEmail(db, {
          tenantId,
          toAddress: "bob@example.com",
          subject: "This week's newsletter",
          body: "Hello",
          subscriptionTypeId: type.id,
        });
        const log = await db.emailSendLog.findFirstOrThrow({ where: { tenantId, toAddress: "bob@example.com" } });
        expect(log.status).toBe("suppressed");
      });
    },
    20000,
  );

  it(
    "preference-center GET/POST round-trip: saving a submission opts out of unchecked types and opts back into checked ones",
    async () => {
      tenantId = await createTestTenant();
      const email = "ann@example.com";

      const { typeA, typeB } = await withTenant(tenantId, async (db) => {
        const typeA = await createSubscriptionType(db, { tenantId, name: "Type A", key: "type-a" });
        const typeB = await createSubscriptionType(db, { tenantId, name: "Type B", key: "type-b" });
        await optOutOfSubscriptionType(db, { tenantId, subscriptionTypeId: typeB.id, email });
        return { typeA, typeB };
      });

      const before = await withTenant(tenantId, (db) => getPreferenceCenterState(db, { tenantId, email }));
      expect(before.find((t) => t.id === typeA.id)?.subscribed).toBe(true);
      expect(before.find((t) => t.id === typeB.id)?.subscribed).toBe(false);

      // Submission flips it: unchecks A, checks B.
      await applyPreferenceCenterSubmission({ tenantId, email, subscribedKeys: new Set(["type-b"]) });

      const after = await withTenant(tenantId, (db) => getPreferenceCenterState(db, { tenantId, email }));
      expect(after.find((t) => t.id === typeA.id)?.subscribed).toBe(false);
      expect(after.find((t) => t.id === typeB.id)?.subscribed).toBe(true);
    },
    20000,
  );
});
