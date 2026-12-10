import type { TenantDb } from "@nova/db";
import { RecordNotVisibleError, type RecordViewer } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { matchesFilter } from "../../lib/conditionMatching.js";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

/**
 * Target Accounts / ABM (added 2026-12-04) - a HubSpot-parity gap closed
 * without any new object type: a "target account" is just a `company`
 * record with `is_target_account: true` (see seedDefaults.ts). The buying
 * committee is the ordinary free-text-labeled Association between that
 * company and `contact` records - the association's `label` (e.g.
 * "Decision Maker") IS the buying-committee role, same "label is
 * whatever the tenant typed" convention as every other association in
 * this app (see associationsService.ts). No new association concept.
 *
 * "Open deal" rollups are computed live from associations, same
 * philosophy as rollupsService.ts's computeRollupsForRecord, but without
 * requiring a tenant to have configured a RollupDefinition - this reads
 * ALL associations from the company to `deal` records regardless of
 * association label, since there's no fixed "this deal belongs to this
 * company" label convention in the app today.
 *
 * lastActivityAt is a pragmatic proxy: the company record's own
 * `updatedAt`, not a real activity-log aggregation across its contacts/
 * deals/tickets - see docs/ARCHITECTURE.md -> "Target accounts (ABM)" for
 * why building real cross-object activity rollups was out of scope here.
 */

function isVisible(record: { visibleTeamId: string | null }, viewer: RecordViewer): boolean {
  if (viewer.isAdminOrOwner) return true;
  if (record.visibleTeamId === null) return true;
  return viewer.teamIds.includes(record.visibleTeamId);
}

async function getClosedStageIds(db: TenantDb, tenantId: string): Promise<Set<string>> {
  const stages = await db.pipelineStage.findMany({
    where: { pipeline: { tenantId } },
    select: { id: true, isClosedWon: true, isClosedLost: true },
  });
  return new Set(stages.filter((s) => s.isClosedWon || s.isClosedLost).map((s) => s.id));
}

async function getAssociatedRecordsByType(
  db: TenantDb,
  params: { tenantId: string; companyRecordId: string; targetObjectTypeId: string; viewer: RecordViewer },
) {
  const associations = await db.association.findMany({
    where: {
      tenantId: params.tenantId,
      OR: [{ fromRecordId: params.companyRecordId }, { toRecordId: params.companyRecordId }],
    },
  });

  // Prisma handles an empty `in: []` fine (returns no rows, no error), so
  // there's no need for a separate early-return branch with its own
  // hand-written type annotation just to skip an empty associations list.
  const otherIds = associations.map((a) => (a.fromRecordId === params.companyRecordId ? a.toRecordId : a.fromRecordId));
  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, id: { in: otherIds }, objectTypeId: params.targetObjectTypeId },
  });
  const byId = new Map(records.map((r) => [r.id, r]));

  const out: { record: (typeof records)[number]; label: string }[] = [];
  for (const assoc of associations) {
    const otherId = assoc.fromRecordId === params.companyRecordId ? assoc.toRecordId : assoc.fromRecordId;
    const record = byId.get(otherId);
    if (!record) continue;
    if (!isVisible(record, params.viewer)) continue;
    out.push({ record, label: assoc.label });
  }
  return out;
}

export interface TargetAccountSummary {
  companyId: string;
  name: string;
  tier: string | null;
  openDealCount: number;
  openDealValue: number;
  buyingCommitteeSize: number;
  lastActivityAt: string;
}

export async function listTargetAccounts(
  db: TenantDb,
  params: { tenantId: string; viewer: RecordViewer },
): Promise<TargetAccountSummary[]> {
  const companyType = await getObjectTypeByName(db, params.tenantId, "company");
  const dealType = await getObjectTypeByName(db, params.tenantId, "deal");
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact");
  const closedStageIds = await getClosedStageIds(db, params.tenantId);
  const currencies = await listCurrencies(db, params.tenantId);

  const companies = await db.crmRecord.findMany({
    where: {
      tenantId: params.tenantId,
      objectTypeId: companyType.id,
      ...(params.viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: params.viewer.teamIds } }] }),
    },
    orderBy: { createdAt: "desc" },
  });
  const targetAccounts = companies.filter((c) =>
    matchesFilter(c.properties as Record<string, unknown>, { match: "all", conditions: [{ property: "is_target_account", operator: "equals", value: "true" }] }),
  );

  const summaries: TargetAccountSummary[] = [];
  for (const company of targetAccounts) {
    const deals = await getAssociatedRecordsByType(db, {
      tenantId: params.tenantId,
      companyRecordId: company.id,
      targetObjectTypeId: dealType.id,
      viewer: params.viewer,
    });
    const contacts = await getAssociatedRecordsByType(db, {
      tenantId: params.tenantId,
      companyRecordId: company.id,
      targetObjectTypeId: contactType.id,
      viewer: params.viewer,
    });

    const openDeals = deals.filter(({ record }) => {
      const stageId = (record.properties as Record<string, unknown>).stage_id;
      return typeof stageId !== "string" || !closedStageIds.has(stageId);
    });
    const openDealValue = openDeals.reduce((sum, { record }) => {
      const props = record.properties as Record<string, unknown>;
      const raw = props.amount;
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num)) return sum;
      return sum + convertToBase(currencies, num, props.currency as string | undefined);
    }, 0);

    const props = company.properties as Record<string, unknown>;
    summaries.push({
      companyId: company.id,
      name: typeof props.name === "string" ? props.name : company.primaryLabel ?? "Untitled company",
      tier: typeof props.target_account_tier === "string" ? props.target_account_tier : null,
      openDealCount: openDeals.length,
      openDealValue,
      buyingCommitteeSize: contacts.length,
      lastActivityAt: company.updatedAt.toISOString(),
    });
  }

  return summaries;
}

export interface TargetAccountDetail {
  companyId: string;
  name: string;
  tier: string | null;
  buyingCommittee: { recordId: string; name: string; role: string }[];
  deals: { recordId: string; name: string; amount: number | null; stageId: string | null; isClosed: boolean }[];
}

export async function getTargetAccountDetail(
  db: TenantDb,
  params: { tenantId: string; companyId: string; viewer: RecordViewer },
): Promise<TargetAccountDetail> {
  const companyType = await getObjectTypeByName(db, params.tenantId, "company");
  const dealType = await getObjectTypeByName(db, params.tenantId, "deal");
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact");
  const closedStageIds = await getClosedStageIds(db, params.tenantId);

  // findFirstOrThrow with is_target_account baked into the where clause
  // means "doesn't exist" and "not actually a target account" both throw
  // Prisma's P2025 the same way - server.ts's global error handler already
  // maps that to a clean 404, same convention as every other *OrThrow call
  // in this app (see pipelinesService.ts's `properties: { path: [...] }`
  // JSON-field matching for the same query shape).
  const company = await db.crmRecord.findFirstOrThrow({
    where: {
      id: params.companyId,
      tenantId: params.tenantId,
      objectTypeId: companyType.id,
      properties: { path: ["is_target_account"], equals: true },
    },
  });
  // Visibility is checked separately (not foldable into the Prisma `where`
  // above) so a team-restricted record 404s via the same RecordNotVisibleError
  // path every other record read uses - see recordsService.ts's getRecord.
  if (!isVisible(company, params.viewer)) {
    throw new RecordNotVisibleError(`Record "${params.companyId}" is not visible to this viewer`);
  }
  const props = company.properties as Record<string, unknown>;

  const contacts = await getAssociatedRecordsByType(db, {
    tenantId: params.tenantId,
    companyRecordId: company.id,
    targetObjectTypeId: contactType.id,
    viewer: params.viewer,
  });
  const deals = await getAssociatedRecordsByType(db, {
    tenantId: params.tenantId,
    companyRecordId: company.id,
    targetObjectTypeId: dealType.id,
    viewer: params.viewer,
  });

  return {
    companyId: company.id,
    name: typeof props.name === "string" ? props.name : company.primaryLabel ?? "Untitled company",
    tier: typeof props.target_account_tier === "string" ? props.target_account_tier : null,
    buyingCommittee: contacts.map(({ record, label }) => {
      const cp = record.properties as Record<string, unknown>;
      const name = [cp.first_name, cp.last_name].filter(Boolean).join(" ").trim();
      return { recordId: record.id, name: name || record.primaryLabel || "Unnamed contact", role: label };
    }),
    deals: deals.map(({ record }) => {
      const dp = record.properties as Record<string, unknown>;
      const stageId = typeof dp.stage_id === "string" ? dp.stage_id : null;
      const rawAmount = dp.amount;
      const amount = typeof rawAmount === "number" ? rawAmount : Number(rawAmount);
      return {
        recordId: record.id,
        name: typeof dp.name === "string" ? dp.name : record.primaryLabel || "Untitled deal",
        amount: Number.isFinite(amount) ? amount : null,
        currency: typeof dp.currency === "string" ? dp.currency : null,
        stageId,
        isClosed: stageId !== null && closedStageIds.has(stageId),
      };
    }),
  };
}
