import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createDashboard, setDashboardDigest } from "./dashboardsService.js";
import { processAllDueDashboardDigests } from "./dashboardDigestProcessor.js";
import { ValidationError } from "../records/recordsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)(
  'scheduled report/dashboard email digest (added 2026-12-14, see docs/ARCHITECTURE.md -> "Scheduled report/dashboard email digest")',
  () => {
    let tenantId: string;

    afterEach(async () => {
      if (tenantId) await cleanupTestTenant(tenantId);
    });

    it("rejects setting a frequency with no recipients", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
        await expect(
          setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [] }),
        ).rejects.toThrow(ValidationError);
      });
    });

    it("rejects a recipient that doesn't belong to this tenant", async () => {
      tenantId = await createTestTenant();
      const otherTenantId = await createTestTenant();
      try {
        await withTenant(tenantId, async (db) => {
          const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
          const outsider = await withTenant(otherTenantId, (otherDb) =>
            otherDb.user.create({ data: { tenantId: otherTenantId, email: "outsider@example.com", name: "Outsider", role: "member", passwordHash: "x" } }),
          );
          await expect(
            setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [outsider.id] }),
          ).rejects.toThrow(ValidationError);
        });
      } finally {
        await cleanupTestTenant(otherTenantId);
      }
    });

    it("turning the digest off clears recipients too", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        const user = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
        const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
        await setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [user.id] });
        const turnedOff = await setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: null, recipientUserIds: [] });
        expect(turnedOff).toMatchObject({ digestFrequency: null, digestRecipientUserIds: [] });
      });
    });

    it("sends a digest for a dashboard that's never been sent before, and stamps lastDigestSentAt", async () => {
      tenantId = await createTestTenant();
      const { dashboardId } = await withTenant(tenantId, async (db) => {
        const user = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
        const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
        await setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [user.id] });
        return { dashboardId: dashboard.id };
      });

      await processAllDueDashboardDigests(new Date());

      await withTenant(tenantId, async (db) => {
        const dashboard = await db.dashboard.findUniqueOrThrow({ where: { id: dashboardId } });
        expect(dashboard.lastDigestSentAt).not.toBeNull();
        const logs = await db.emailSendLog.findMany({ where: { tenantId } });
        expect(logs).toHaveLength(1);
        expect(logs[0].toAddress).toBe("rep@example.com");
      });
    });

    it("does not re-send a daily digest before a full day has passed", async () => {
      tenantId = await createTestTenant();
      const { dashboardId } = await withTenant(tenantId, async (db) => {
        const user = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
        const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
        await setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [user.id] });
        return { dashboardId: dashboard.id };
      });

      const firstRun = new Date();
      await processAllDueDashboardDigests(firstRun);
      const oneHourLater = new Date(firstRun.getTime() + 60 * 60 * 1000);
      await processAllDueDashboardDigests(oneHourLater);

      await withTenant(tenantId, async (db) => {
        const logs = await db.emailSendLog.findMany({ where: { tenantId } });
        expect(logs).toHaveLength(1); // not 2 - the second run wasn't due yet
        const dashboard = await db.dashboard.findUniqueOrThrow({ where: { id: dashboardId } });
        expect(dashboard.lastDigestSentAt?.getTime()).toBe(firstRun.getTime());
      });
    });

    it("sends again once a full day has passed", async () => {
      tenantId = await createTestTenant();
      const { dashboardId } = await withTenant(tenantId, async (db) => {
        const user = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
        const dashboard = await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
        await setDashboardDigest(db, { tenantId, dashboardId: dashboard.id, frequency: "daily", recipientUserIds: [user.id] });
        return { dashboardId: dashboard.id };
      });

      const firstRun = new Date();
      await processAllDueDashboardDigests(firstRun);
      const nextDay = new Date(firstRun.getTime() + 25 * 60 * 60 * 1000);
      await processAllDueDashboardDigests(nextDay);

      await withTenant(tenantId, async (db) => {
        const logs = await db.emailSendLog.findMany({ where: { tenantId } });
        expect(logs).toHaveLength(2);
        const dashboard = await db.dashboard.findUniqueOrThrow({ where: { id: dashboardId } });
        expect(dashboard.lastDigestSentAt?.getTime()).toBe(nextDay.getTime());
      });
    });

    it("never sends for a dashboard with no digest configured", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await createDashboard(db, { tenantId, name: "Sales overview", actorId: "u1" });
      });

      await processAllDueDashboardDigests(new Date());

      await withTenant(tenantId, async (db) => {
        const logs = await db.emailSendLog.findMany({ where: { tenantId } });
        expect(logs).toHaveLength(0);
      });
    });
  },
);
