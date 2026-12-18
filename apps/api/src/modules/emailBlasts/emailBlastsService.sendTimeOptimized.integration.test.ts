import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createList } from "../lists/listsService.js";
import { processAllDueEmailBlastQueuedSends } from "./emailBlastQueuedSendProcessor.js";
import { createEmailBlast, sendEmailBlast } from "./emailBlastsService.js";

const dbAvailable = await isDbAvailable();

/** Same "a DYNAMIC list of every contact with a non-empty email" pattern as
 * emailBlastsService.integration.test.ts's own helper. */
async function createListOfContacts(db: TenantDb, tenantId: string, count: number) {
  const contactType = await getObjectTypeByName(db, tenantId, "contact");
  for (let i = 1; i <= count; i++) {
    await createRecord(db, {
      tenantId,
      objectTypeId: contactType.id,
      properties: { email: `contact${i}@test.com`, first_name: `Contact ${i}` },
      actorType: "USER",
      actorId: "test",
    });
  }
  const list = await createList(db, {
    tenantId,
    objectTypeName: "contact",
    name: "All contacts",
    type: "DYNAMIC",
    filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
    actorId: "test",
  });
  return list.id;
}

describe.skipIf(!dbAvailable)("per-contact send-time personalization (added 2026-12-18)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "queues each recipient for their own historical best-open-hour, and immediately for a recipient with no open history",
    async () => {
      tenantId = await createTestTenant();

      const { blastId } = await withTenant(tenantId, async (db) => {
        const listId = await createListOfContacts(db, tenantId, 2);

        // contact1@test.com has consistently opened mail at 14:00 UTC;
        // contact2@test.com has never opened anything.
        for (const hour of [14, 14, 14, 9]) {
          await db.emailSendLog.create({
            data: {
              tenantId,
              toAddress: "contact1@test.com",
              subject: "past send",
              status: "sent",
              openedAt: new Date(Date.UTC(2026, 0, 1, hour, 0, 0)),
            },
          });
        }

        const blast = await createEmailBlast(db, {
          tenantId,
          listId,
          name: "Optimized blast",
          subject: "Subject",
          body: "Body {{first_name}}",
          sendTimeOptimized: true,
        });
        return { blastId: blast.id };
      });

      const sentBlast = await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));
      expect(sentBlast.status).toBe("sending");
      expect(sentBlast.recipientCount).toBe(2);

      await withTenant(tenantId, async (db) => {
        const queued = await db.emailBlastQueuedSend.findMany({ where: { tenantId, blastId }, orderBy: { toAddress: "asc" } });
        expect(queued).toHaveLength(2);

        const withHistory = queued.find((q) => q.toAddress === "contact1@test.com")!;
        const withoutHistory = queued.find((q) => q.toAddress === "contact2@test.com")!;

        // 14:00 UTC shows up 3x vs 9:00's 1x, so this contact's best hour is
        // 14 - scheduled for the NEXT occurrence of hour 14 (today or
        // tomorrow), not "right now".
        expect(withHistory.scheduledFor.getUTCHours()).toBe(14);
        expect(withHistory.scheduledFor.getTime()).toBeGreaterThan(Date.now());

        // No open history at all -> scheduled immediately, same as an
        // ordinary non-optimized send, not held back waiting for data that
        // doesn't exist.
        expect(Math.abs(withoutHistory.scheduledFor.getTime() - Date.now())).toBeLessThan(5000);

        expect(withHistory.subject).toBe("Subject");
        expect(withHistory.body).toBe("Body Contact 1");
      });
    },
    20000,
  );

  it(
    "the queued-send processor sends due rows and flips the blast to 'sent' once the queue fully drains",
    async () => {
      tenantId = await createTestTenant();

      const { blastId } = await withTenant(tenantId, async (db) => {
        const listId = await createListOfContacts(db, tenantId, 2);
        const blast = await createEmailBlast(db, {
          tenantId,
          listId,
          name: "Optimized blast",
          subject: "Subject",
          body: "Body",
          sendTimeOptimized: true,
        });
        return { blastId: blast.id };
      });

      await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));

      // Both recipients had no open history, so both were already queued
      // for "now" - but back-date them further to remove any flakiness
      // against the processor's own `now`.
      await withTenant(tenantId, (db) =>
        db.emailBlastQueuedSend.updateMany({ where: { tenantId, blastId }, data: { scheduledFor: new Date(Date.now() - 60_000) } }),
      );

      await processAllDueEmailBlastQueuedSends();

      await withTenant(tenantId, async (db) => {
        const queued = await db.emailBlastQueuedSend.findMany({ where: { tenantId, blastId } });
        expect(queued).toHaveLength(2);
        // SMTP isn't configured in this test environment, so every real
        // send attempt fails - same "the point here is only that it got
        // PAST the queue, not that delivery succeeded" reasoning as every
        // other email-sending integration test in this app.
        expect(queued.every((q) => q.status === "failed")).toBe(true);

        const logs = await db.emailSendLog.findMany({ where: { tenantId, subject: "Subject" } });
        expect(logs).toHaveLength(2);
        expect(logs.every((l) => l.status === "failed")).toBe(true);

        const blast = await db.emailBlast.findFirstOrThrow({ where: { id: blastId, tenantId } });
        expect(blast.status).toBe("sent");
        expect(blast.sentAt).not.toBeNull();
      });
    },
    20000,
  );
});
