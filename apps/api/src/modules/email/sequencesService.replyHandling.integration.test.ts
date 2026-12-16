import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { addSequenceStep, createSequence, enrollRecord, isLikelyAutoReply, handleInboundReplyForSequences, setSequenceActive } from "./sequencesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

describe("isLikelyAutoReply", () => {
  it("matches common out-of-office / automatic-reply phrasing", () => {
    expect(isLikelyAutoReply("Out of Office", "I'm out of the office until Monday.")).toBe(true);
    expect(isLikelyAutoReply("Automatic reply: Re: Checking in", "")).toBe(true);
    expect(isLikelyAutoReply("Re: Checking in", "Thanks for reaching out, I am currently away from my desk, back next week.")).toBe(true);
    expect(isLikelyAutoReply("Vacation responder", "")).toBe(true);
  });

  it("does not flag an ordinary reply", () => {
    expect(isLikelyAutoReply("Re: Checking in", "Thanks for reaching out, I'd love to set up a call.")).toBe(false);
    expect(isLikelyAutoReply("Re: pricing question", "Can you send over the pricing sheet?")).toBe(false);
  });

  it("only looks at the start of the body, not a quoted auto-reply further down", () => {
    const longReply = "Sure, let's talk Tuesday.\n\n" + "x".repeat(600) + "\nOn Mon, wrote: I am out of the office";
    expect(isLikelyAutoReply("Re: Checking in", longReply)).toBe(false);
  });
});

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("smart reply detection for sequences (handleInboundReplyForSequences)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("is a no-op when the sender isn't a known contact", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, (db) =>
      handleInboundReplyForSequences(db, { tenantId, fromAddress: "nobody@example.com", subject: "Hi", text: "Hi" }),
    );
    expect(result).toEqual({ handled: false });
  });

  it("is a no-op when the contact exists but has no ACTIVE enrollment", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "notenrolled@example.com" },
        actorType: "USER",
        actorId: "test",
      });
    });
    const result = await withTenant(tenantId, (db) =>
      handleInboundReplyForSequences(db, { tenantId, fromAddress: "notenrolled@example.com", subject: "Hi", text: "Hi" }),
    );
    expect(result).toEqual({ handled: false });
  });

  it("keeps the enrollment ACTIVE on a likely auto-reply/out-of-office", async () => {
    tenantId = await createTestTenant();
    const { enrollmentId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "ooo@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      const sequence = await createSequence(db, { tenantId, name: "OOO test", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Hi", body: "Hi", delayHours: 0 });
      await setSequenceActive(db, { tenantId, sequenceId: sequence.id, isActive: true, actorType: "USER", actorId: "test" });
      const enrollment = await enrollRecord(db, { tenantId, sequenceId: sequence.id, recordId: record.id, actorType: "USER", actorId: "test" });
      return { enrollmentId: enrollment.id };
    });

    const result = await withTenant(tenantId, (db) =>
      handleInboundReplyForSequences(db, {
        tenantId,
        fromAddress: "ooo@example.com",
        subject: "Automatic reply: Re: Hi",
        text: "I am out of the office until next week.",
      }),
    );
    expect(result).toEqual({ handled: true, outcome: "ignored_auto_reply", enrollments: 1 });

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentId } });
      expect(enrollment.status).toBe("ACTIVE");
    });
  });

  it("moves every ACTIVE enrollment for the contact to REPLIED on a genuine reply, across multiple sequences", async () => {
    tenantId = await createTestTenant();
    const { enrollmentIdA, enrollmentIdB } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "replier@example.com" },
        actorType: "USER",
        actorId: "test",
      });

      const sequenceA = await createSequence(db, { tenantId, name: "Seq A", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequenceA.id, stepType: "EMAIL", subject: "Hi", body: "Hi", delayHours: 0 });
      await setSequenceActive(db, { tenantId, sequenceId: sequenceA.id, isActive: true, actorType: "USER", actorId: "test" });
      const enrollmentA = await enrollRecord(db, { tenantId, sequenceId: sequenceA.id, recordId: record.id, actorType: "USER", actorId: "test" });

      const sequenceB = await createSequence(db, { tenantId, name: "Seq B", objectType: "contact", actorType: "USER", actorId: "test" });
      await addSequenceStep(db, { tenantId, sequenceId: sequenceB.id, stepType: "EMAIL", subject: "Hi", body: "Hi", delayHours: 0 });
      await setSequenceActive(db, { tenantId, sequenceId: sequenceB.id, isActive: true, actorType: "USER", actorId: "test" });
      const enrollmentB = await enrollRecord(db, { tenantId, sequenceId: sequenceB.id, recordId: record.id, actorType: "USER", actorId: "test" });

      return { enrollmentIdA: enrollmentA.id, enrollmentIdB: enrollmentB.id };
    });

    const result = await withTenant(tenantId, (db) =>
      handleInboundReplyForSequences(db, {
        tenantId,
        fromAddress: "replier@example.com",
        subject: "Re: Hi",
        text: "Thanks for reaching out, I'd love to set up a call.",
      }),
    );
    expect(result).toEqual({ handled: true, outcome: "unenrolled_on_reply", enrollments: 2 });

    await withTenant(tenantId, async (db) => {
      const enrollmentA = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentIdA } });
      const enrollmentB = await db.emailSequenceEnrollment.findUniqueOrThrow({ where: { id: enrollmentIdB } });
      expect(enrollmentA.status).toBe("REPLIED");
      expect(enrollmentB.status).toBe("REPLIED");
    });
  });
});
