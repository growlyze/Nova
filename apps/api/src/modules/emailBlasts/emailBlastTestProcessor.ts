import { prisma, withTenant, type TenantDb } from "@nova/db";
import { finalizeEmailBlastTest } from "./emailBlastsService.js";

/**
 * Background finalizer for A/B subject-line test blasts (added 2026-12-07,
 * see docs/ARCHITECTURE.md -> "A/B subject-line testing for Email Blasts").
 * Same `FOR UPDATE SKIP LOCKED` claim-then-process shape as
 * workflowDelayProcessor.ts's resumeDueWorkflowRunsForTenant - a second API
 * instance's concurrent poller tick simply skips any EmailBlast row this
 * instance already claimed, rather than double-finalizing it.
 */
export async function resumeDueEmailBlastTestsForTenant(db: TenantDb, tenantId: string, now: Date) {
  const claimed = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "EmailBlast"
    WHERE "tenantId" = ${tenantId} AND status = 'testing' AND "finalizeAt" <= ${now}
    ORDER BY "finalizeAt" ASC
    FOR UPDATE SKIP LOCKED
  `;
  if (claimed.length === 0) return;

  for (const row of claimed) {
    await finalizeEmailBlastTest(db, { tenantId, blastId: row.id });
  }
}

/**
 * Entry point for the background processor (see apps/api/src/index.ts) -
 * same per-tenant iteration shape as processAllDueWorkflowDelays/
 * processAllDueEmailSequences (no job queue yet, see docs/ROADMAP.md).
 */
export async function processAllDueEmailBlastTests(now: Date = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => resumeDueEmailBlastTestsForTenant(db, tenant.id, now));
  }
}
