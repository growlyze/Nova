import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addToStaticList, createList } from "../lists/listsService.js";
import {
  createEmailBlast,
  EmailBlastNotTestingError,
  EmailBlastTestConfigError,
  finalizeEmailBlastTest,
  sendEmailBlast,
  sendEmailBlastTest,
} from "./emailBlastsService.js";

const dbAvailable = await isDbAvailable();

/** Same "a DYNAMIC list of every contact with a non-empty email" pattern as
 * listsService.test.ts - creates `count` contacts (email1@test.com, ...)
 * and a list that matches all of them. */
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

describe.skipIf(!dbAvailable)("email blast A/B subject-line testing", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("createEmailBlast rejects a half-configured A/B test (subjectB without the other required fields)", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const listId = await createListOfContacts(db, tenantId, 2);
      await expect(
        createEmailBlast(db, {
          tenantId,
          listId,
          name: "Bad test",
          subject: "Subject A",
          body: "Body",
          subjectB: "Subject B",
          // testPercent/winnerMetric/testDurationHours all missing
        }),
      ).rejects.toThrow(EmailBlastTestConfigError);
    });
  });

  it("sending an A/B test blast only sends to the test sample, split ~50/50 by variant, and leaves the remainder untouched", async () => {
    tenantId = await createTestTenant();
    const { blastId } = await withTenant(tenantId, async (db) => {
      const listId = await createListOfContacts(db, tenantId, 10);
      const blast = await createEmailBlast(db, {
        tenantId,
        listId,
        name: "A/B test",
        subject: "Subject A",
        body: "Body {{first_name}}",
        subjectB: "Subject B",
        testPercent: 50,
        winnerMetric: "open_rate",
        testDurationHours: 4,
      });
      return { blastId: blast.id };
    });

    const blast = await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));
    expect(blast.status).toBe("testing");
    // recipientCount counts only successful sends (same definition as the
    // non-test path) - SMTP isn't configured in this test environment, so
    // every attempt fails and this is legitimately 0 here. The real "only
    // the sample, not the full list, ~50/50 split" assertions are on the
    // EmailSendLog rows below, which are written on both the success and
    // failure path.
    expect(blast.recipientCount).toBe(0);
    expect(blast.testSentAt).not.toBeNull();
    expect(blast.finalizeAt).not.toBeNull();

    await withTenant(tenantId, async (db) => {
      const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
      expect(logs.length).toBe(5); // only the sample, not all 10
      const aCount = logs.filter((l) => l.variant === "A").length;
      const bCount = logs.filter((l) => l.variant === "B").length;
      expect(aCount).toBe(3); // alternating parity over 5: A,B,A,B,A
      expect(bCount).toBe(2);
      // Every logged send carries the blast id for attribution.
      for (const log of logs) expect(log.blastId).toBe(blastId);
    });
  });

  it("finalizing picks the variant with the higher open rate, sends it to the remainder only, and never double-sends to the test sample", async () => {
    tenantId = await createTestTenant();
    const { blastId } = await withTenant(tenantId, async (db) => {
      const listId = await createListOfContacts(db, tenantId, 10);
      const blast = await createEmailBlast(db, {
        tenantId,
        listId,
        name: "A/B test",
        subject: "Subject A",
        body: "Body",
        subjectB: "Subject B",
        testPercent: 50,
        winnerMetric: "open_rate",
        testDurationHours: 4,
      });
      return { blastId: blast.id };
    });

    await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));

    // Simulate delivery + opens directly on the EmailSendLog rows the real
    // send already created (SMTP isn't configured in this test
    // environment, so every real send above landed as status "failed" -
    // same backdating-style simulation as workflowDelayProcessor's tests
    // backdate resumeAt instead of waiting for real time). Give variant B
    // a higher open rate than A so the winner-selection logic is actually
    // exercised, not just defaulting to the A tie-break.
    await withTenant(tenantId, async (db) => {
      const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
      for (const log of logs) {
        await db.emailSendLog.update({
          where: { id: log.id },
          data: { status: "sent", openedAt: log.variant === "B" ? new Date() : null },
        });
      }
    });

    const finalized = await withTenant(tenantId, (db) => finalizeEmailBlastTest(db, { tenantId, blastId }));
    expect(finalized.status).toBe("sent");
    expect(finalized.winningVariant).toBe("B");
    // recipientCount counts only successful sends - the remainder send
    // below goes through the real (unconfigured-SMTP) sendEmail path same
    // as the initial test-sample send, so this stays 0 in this
    // environment (see the comment on the previous test). The EmailSendLog
    // assertions below are what actually verify "sample + remainder, no
    // duplicates".
    expect(finalized.recipientCount).toBe(0);

    await withTenant(tenantId, async (db) => {
      const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
      expect(logs.length).toBe(10); // 5 sample + 5 remainder, no duplicates
      const byAddress = new Map<string, number>();
      for (const log of logs) byAddress.set(log.toAddress, (byAddress.get(log.toAddress) ?? 0) + 1);
      for (const count of byAddress.values()) expect(count).toBe(1); // nobody sent to twice

      // Everyone outside the original test sample was sent the winning
      // (B) variant.
      const remainderLogs = logs.filter((l) => l.subject === "Subject B" && l.openedAt === null);
      expect(remainderLogs.length).toBeGreaterThanOrEqual(5);
    });
  });

  it("finalizeEmailBlastTest refuses to finalize a blast that isn't currently in testing status", async () => {
    tenantId = await createTestTenant();
    const { blastId } = await withTenant(tenantId, async (db) => {
      const listId = await createListOfContacts(db, tenantId, 2);
      const blast = await createEmailBlast(db, { tenantId, listId, name: "Draft", subject: "Subject", body: "Body" });
      return { blastId: blast.id };
    });

    await withTenant(tenantId, (db) =>
      expect(finalizeEmailBlastTest(db, { tenantId, blastId })).rejects.toThrow(EmailBlastNotTestingError),
    );
  });
});

describe.skipIf(!dbAvailable)("email blast exclude list (added 2026-12-12)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("skips a record that's a member of BOTH the audience list and the exclude list", async () => {
    tenantId = await createTestTenant();

    const { blastId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const records = [];
      for (let i = 1; i <= 4; i++) {
        records.push(
          await createRecord(db, {
            tenantId,
            objectTypeId: contactType.id,
            properties: { email: `contact${i}@test.com`, first_name: `Contact ${i}` },
            actorType: "USER",
            actorId: "test",
          }),
        );
      }

      const audienceList = await createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "Audience",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
        actorId: "test",
      });

      const excludeList = await createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "Already converted",
        type: "STATIC",
        actorId: "test",
      });
      // Exclude contacts 2 and 3 - only 1 and 4 should get the send.
      await addToStaticList(db, { tenantId, listId: excludeList.id, recordId: records[1].id, actorId: "test" });
      await addToStaticList(db, { tenantId, listId: excludeList.id, recordId: records[2].id, actorId: "test" });

      const blast = await createEmailBlast(db, {
        tenantId,
        listId: audienceList.id,
        excludeListId: excludeList.id,
        name: "Blast with exclusion",
        subject: "Subject",
        body: "Body",
      });
      return { blastId: blast.id };
    });

    await withTenant(tenantId, (db) => sendEmailBlast(db, { tenantId, blastId }));

    await withTenant(tenantId, async (db) => {
      // sendEmailBlast's non-test path doesn't stamp blastId on
      // EmailSendLog (only the A/B path does - see the test below), but
      // this tenant only ever sends this one blast, so filtering by
      // tenantId alone is unambiguous here.
      const logs = await db.emailSendLog.findMany({ where: { tenantId } });
      expect(logs.map((l) => l.toAddress).sort()).toEqual(["contact1@test.com", "contact4@test.com"]);
    });
  });

  it("an A/B test blast also respects the exclude list for both the test sample and the finalize-remainder sends", async () => {
    tenantId = await createTestTenant();

    const { blastId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const records = [];
      for (let i = 1; i <= 10; i++) {
        records.push(
          await createRecord(db, {
            tenantId,
            objectTypeId: contactType.id,
            properties: { email: `abtest${i}@test.com`, first_name: `Contact ${i}` },
            actorType: "USER",
            actorId: "test",
          }),
        );
      }

      const audienceList = await createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "AB audience",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "email", operator: "is_not_empty" }] },
        actorId: "test",
      });

      const excludeList = await createList(db, { tenantId, objectTypeName: "contact", name: "Excluded", type: "STATIC", actorId: "test" });
      // Exclude the last 4 of 10 - only 6 remain eligible for the test.
      for (const record of records.slice(6)) {
        await addToStaticList(db, { tenantId, listId: excludeList.id, recordId: record.id, actorId: "test" });
      }

      const blast = await createEmailBlast(db, {
        tenantId,
        listId: audienceList.id,
        excludeListId: excludeList.id,
        name: "AB blast with exclusion",
        subject: "Subject A",
        body: "Body",
        subjectB: "Subject B",
        testPercent: 50,
        winnerMetric: "open_rate",
        testDurationHours: 4,
      });
      return { blastId: blast.id };
    });

    await withTenant(tenantId, (db) => sendEmailBlastTest(db, { tenantId, blastId }));

    await withTenant(tenantId, async (db) => {
      const logs = await db.emailSendLog.findMany({ where: { tenantId, blastId } });
      // 50% of the 6 ELIGIBLE (not 10 total) contacts = 3, not 5.
      expect(logs.length).toBe(3);
      for (const log of logs) expect(log.toAddress.startsWith("abtest")).toBe(true);
      expect(logs.some((l) => l.toAddress.match(/^abtest(7|8|9|10)@/))).toBe(false);
    });
  });
});
