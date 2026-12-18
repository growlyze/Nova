import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createList } from "../lists/listsService.js";
import { createEmailBlast, sendEmailBlast } from "../emailBlasts/emailBlastsService.js";
import { suppressEmail } from "../email/suppressionService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getEmailHealthReport } from "./reportsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("bounce/complaint-rate health dashboard (added 2026-12-18)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("returns empty for a tenant with no sent blasts yet", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const result = await getEmailHealthReport(db, tenantId);
      expect(result).toEqual({ blasts: [], byList: [] });
    });
  });

  it(
    "computes bounce/complaint rate per blast and rolls it up per list, from EmailSendLog + EmailSuppression state",
    async () => {
      tenantId = await createTestTenant();

      const { blastId } = await withTenant(tenantId, async (db) => {
        const list = await createList(db, { tenantId, objectTypeName: "contact", name: "Newsletter", type: "STATIC", actorId: "test" });
        const blast = await createEmailBlast(db, { tenantId, listId: list.id, name: "Welcome blast", subject: "Hi", body: "Body" });
        // getEmailHealthReport only looks at blasts that have actually
        // gone out (sent/sending/testing) - this test constructs the send
        // history directly rather than going through sendEmailBlast, so
        // the status needs flipping by hand too.
        await db.emailBlast.update({ where: { id: blast.id }, data: { status: "sent" } });

        // 4 successful sends for this blast - a@ bounced, b@ complained,
        // c@/d@ are clean. Directly constructed, same "known rows, not a
        // real send" pattern as getCommunicationsAnalytics's own test -
        // SMTP isn't configured in this test environment.
        for (const toAddress of ["a@example.com", "b@example.com", "c@example.com", "d@example.com"]) {
          await db.emailSendLog.create({ data: { tenantId, blastId: blast.id, toAddress, subject: "Hi", status: "sent" } });
        }
        await suppressEmail(db, { tenantId, email: "a@example.com", reason: "bounced" });
        await suppressEmail(db, { tenantId, email: "b@example.com", reason: "complained" });
        // An ordinary unsubscribe shouldn't count toward either rate.
        await suppressEmail(db, { tenantId, email: "c@example.com", reason: "unsubscribed" });

        return { blastId: blast.id };
      });

      await withTenant(tenantId, async (db) => {
        const result = await getEmailHealthReport(db, tenantId);
        expect(result.blasts).toHaveLength(1);
        const blastRow = result.blasts[0];
        expect(blastRow.blastId).toBe(blastId);
        expect(blastRow.recipientCount).toBe(4);
        expect(blastRow.bouncedCount).toBe(1);
        expect(blastRow.complainedCount).toBe(1);
        expect(blastRow.bounceRatePct).toBe(25);
        expect(blastRow.complaintRatePct).toBe(25);

        expect(result.byList).toHaveLength(1);
        expect(result.byList[0]).toMatchObject({
          listName: "Newsletter",
          recipientCount: 4,
          bouncedCount: 1,
          complainedCount: 1,
          bounceRatePct: 25,
          complaintRatePct: 25,
        });
      });
    },
    20000,
  );

  it(
    "sendEmailBlast's immediate-send path attributes its EmailSendLog rows to the blast (prerequisite for the dashboard)",
    async () => {
      tenantId = await createTestTenant();

      const { blastId } = await withTenant(tenantId, async (db) => {
        const contactType = await getObjectTypeByName(db, tenantId, "contact");
        await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { email: "contact@test.com" },
          actorType: "USER",
          actorId: "test",
        });
        const list = await createList(db, {
          tenantId,
          objectTypeName: "contact",
          name: "List",
          type: "DYNAMIC",
          filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
          actorId: "test",
        });
        const blast = await createEmailBlast(db, { tenantId, listId: list.id, name: "Blast", subject: "Hi", body: "Body" });
        return { blastId: blast.id };
      });

      // SMTP isn't configured in this test environment, so the real send
      // attempt fails - the point here is only that the resulting
      // EmailSendLog row is attributed to the blast either way (this used
      // to NOT be the case for the immediate-send path - see
      // emailBlastsService.ts's sendEmailBlast doc comment).
      await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));

      await withTenant(tenantId, async (db) => {
        const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
        expect(logs).toHaveLength(1);
        expect(logs[0].toAddress).toBe("contact@test.com");
        expect(logs[0].status).toBe("failed");
      });
    },
    20000,
  );
});
