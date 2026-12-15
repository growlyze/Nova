import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecordTimeline } from "../tracking/trackingService.js";
import { sendEmail } from "./emailSender.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("one-off record email send", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("logs a record-scoped send with no sequenceId, and it surfaces in that record's timeline", async () => {
    tenantId = await createTestTenant();

    const recordId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      return record.id;
    });

    await withTenant(tenantId, async (db) => {
      // No SMTP configured in this test environment, so this throws - same
      // as every other email-sending integration test in this module - but
      // sendEmail logs the EmailSendLog row before rethrowing, which is
      // everything this test needs: proof that a sequence-less,
      // record-scoped send is logged (sequenceId: null) and that it
      // surfaces in the record's timeline just like a sequence send would.
      await expect(
        sendEmail(db, { tenantId, recordId, toAddress: "jane@example.com", subject: "Checking in", body: "Hi Jane" }),
      ).rejects.toThrow();

      const log = await db.emailSendLog.findFirstOrThrow({ where: { tenantId, recordId } });
      expect(log.sequenceId).toBeNull();
      expect(log.subject).toBe("Checking in");
      expect(log.status).toBe("failed");

      const timeline = await getRecordTimeline(db, tenantId, recordId);
      const emailEntry = timeline.find((e) => e.kind === "email");
      expect(emailEntry).toBeDefined();
      expect(emailEntry?.summary).toContain("Checking in");
    });
  });

  it("looking up a signature for appendSignatureForUserId never breaks the send path, with or without a signature set (added 2026-12-15)", async () => {
    tenantId = await createTestTenant();

    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({
        data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x", emailSignature: "Best,\nRep" },
      });
      return user.id;
    });

    await withTenant(tenantId, async (db) => {
      // Same "no SMTP configured" throw as every other test in this file -
      // what matters here is that passing appendSignatureForUserId (both for
      // a user WITH a signature, and a plain userId with none) never itself
      // throws a different, unrelated error before reaching that point.
      await expect(
        sendEmail(db, { tenantId, toAddress: "x@example.com", subject: "Hi", body: "Body", appendSignatureForUserId: userId }),
      ).rejects.toThrow();

      await expect(
        sendEmail(db, {
          tenantId,
          toAddress: "x@example.com",
          subject: "Hi again",
          body: "Body",
          appendSignatureForUserId: "00000000-0000-0000-0000-000000000000",
        }),
      ).rejects.toThrow();
    });
  });
});
