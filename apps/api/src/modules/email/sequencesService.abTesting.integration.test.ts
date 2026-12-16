import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  InvalidSequenceStepError,
  addSequenceStep,
  createSequence,
  enrollRecord,
  getSequenceAnalytics,
  processAllDueEmailSequences,
  setSequenceActive,
  setSequenceStepVariant,
} from "./sequencesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("lightweight sequence step A/B testing", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function setUpSequence() {
    tenantId = await createTestTenant();
    return withTenant(tenantId, async (db) => {
      const sequence = await createSequence(db, { tenantId, name: "A/B test", objectType: "contact", actorType: "USER", actorId: "test" });
      const step = await addSequenceStep(db, { tenantId, sequenceId: sequence.id, stepType: "EMAIL", subject: "Variant A subject", body: "Variant A body", delayHours: 0 });
      return { sequenceId: sequence.id, step };
    });
  }

  it("sets variant B subject/body on an EMAIL step", async () => {
    const { sequenceId, step } = await setUpSequence();
    const updated = await withTenant(tenantId, (db) =>
      setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: { subject: "Variant B subject", body: "Variant B body" } }),
    );
    expect(updated.variantBSubject).toBe("Variant B subject");
    expect(updated.variantBBody).toBe("Variant B body");
  });

  it("clears variant B when passed null", async () => {
    const { sequenceId, step } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: { subject: "Variant B subject", body: "Variant B body" } }),
    );
    const cleared = await withTenant(tenantId, (db) => setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: null }));
    expect(cleared.variantBSubject).toBeNull();
    expect(cleared.variantBBody).toBeNull();
  });

  it("rejects a variant B missing either subject or body", async () => {
    const { sequenceId, step } = await setUpSequence();
    await expect(
      withTenant(tenantId, (db) =>
        setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: { subject: "Only subject", body: "" } }),
      ),
    ).rejects.toThrow(InvalidSequenceStepError);
  });

  it("rejects setting a variant B on a TASK step", async () => {
    const { sequenceId } = await setUpSequence();
    const taskStep = await withTenant(tenantId, (db) =>
      addSequenceStep(db, { tenantId, sequenceId, stepType: "TASK", taskType: "call", taskSubject: "Call them", delayHours: 0 }),
    );
    await expect(
      withTenant(tenantId, (db) =>
        setSequenceStepVariant(db, { tenantId, sequenceId, stepId: taskStep.id, variantB: { subject: "B", body: "B" } }),
      ),
    ).rejects.toThrow(InvalidSequenceStepError);
  });

  it("reports no variant breakdown for a step with no test configured", async () => {
    const { sequenceId } = await setUpSequence();
    const analytics = await withTenant(tenantId, (db) => getSequenceAnalytics(db, { tenantId, sequenceId }));
    expect(analytics.steps).toHaveLength(1);
    expect(analytics.steps[0]?.variantTest).toBeNull();
  });

  it("rolls up sent/open/click rate per variant once a test is configured", async () => {
    const { sequenceId, step } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: { subject: "Variant B subject", body: "Variant B body" } }),
    );

    await withTenant(tenantId, async (db) => {
      // Two A sends (one opened), one B send (opened + clicked) - directly
      // inserted rather than driven through a real send, since this test
      // environment has no SMTP configured (see sequencesService.branching
      // .integration.test.ts for the same workaround).
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "a1@example.com", subject: "Variant A subject", status: "sent", sequenceId, sequenceStepId: step.id, variant: "A", openedAt: new Date() },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "a2@example.com", subject: "Variant A subject", status: "sent", sequenceId, sequenceStepId: step.id, variant: "A", openedAt: null },
      });
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "b1@example.com", subject: "Variant B subject", status: "sent", sequenceId, sequenceStepId: step.id, variant: "B", openedAt: new Date(), clickCount: 1 },
      });
    });

    const analytics = await withTenant(tenantId, (db) => getSequenceAnalytics(db, { tenantId, sequenceId }));
    const variantTest = analytics.steps[0]?.variantTest;
    expect(variantTest).not.toBeNull();
    expect(variantTest?.variantBSubject).toBe("Variant B subject");
    expect(variantTest?.a.sent).toBe(2);
    expect(variantTest?.a.opened).toBe(1);
    expect(variantTest?.a.openRatePct).toBe(50);
    expect(variantTest?.b.sent).toBe(1);
    expect(variantTest?.b.opened).toBe(1);
    expect(variantTest?.b.clicked).toBe(1);
    expect(variantTest?.b.openRatePct).toBe(100);
  });

  it("assigns each enrollment a variant when sending a step with a test configured", async () => {
    const { sequenceId, step } = await setUpSequence();
    await withTenant(tenantId, (db) =>
      setSequenceStepVariant(db, { tenantId, sequenceId, stepId: step.id, variantB: { subject: "Variant B subject", body: "Variant B body" } }),
    );

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await setSequenceActive(db, { tenantId, sequenceId, isActive: true, actorType: "USER", actorId: "test" });
      // Enough enrollments that, with a true 50/50 coin flip, both variants
      // are vanishingly unlikely (< 2^-19) to never show up.
      for (let i = 0; i < 20; i++) {
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { email: `ab-${i}@example.com` },
          actorType: "USER",
          actorId: "test",
        });
        await enrollRecord(db, { tenantId, sequenceId, recordId: record.id, actorType: "USER", actorId: "test" });
      }
    });

    // No SMTP configured in this test environment - sendEmail throws before
    // actually sending, but still writes a "failed" EmailSendLog row with
    // the subject/variant it attempted, which is exactly what this test
    // needs to observe.
    await processAllDueEmailSequences(new Date());

    await withTenant(tenantId, async (db) => {
      const rows = await db.emailSendLog.findMany({ where: { tenantId, sequenceId, sequenceStepId: step.id } });
      expect(rows).toHaveLength(20);
      for (const row of rows) {
        expect(["A", "B"]).toContain(row.variant);
        if (row.variant === "A") expect(row.subject).toBe("Variant A subject");
        else expect(row.subject).toBe("Variant B subject");
      }
      const variants = new Set(rows.map((r) => r.variant));
      expect(variants.has("A")).toBe(true);
      expect(variants.has("B")).toBe(true);
    });
  });
});
