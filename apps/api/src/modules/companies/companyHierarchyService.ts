import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";

export class InvalidParentCompanyError extends Error {}

/**
 * Company parent/child hierarchy (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Company parent/child hierarchy") - built on
 * the EXISTING generic Association model with a fixed, reserved label
 * ("company_parent"), not a new schema column and not the generic
 * AssociationDefinition.cardinality mechanism (its ONE_TO_MANY semantics
 * restrict whichever side is `toRecordId`, which reads confusingly for a
 * "one parent, many children" relationship - this module enforces "one
 * parent per company" and "no cycles" explicitly instead, which is
 * clearer to read and to test). Direction convention: `fromRecordId` is
 * the CHILD, `toRecordId` is the PARENT - "this association, read
 * forward, says the fromRecord's parent company is the toRecord."
 *
 * This is a dedicated, explicitly-scoped module for one specific object
 * type's business rule, same precedent as campaignAssetsService.ts's
 * getCampaignAssets - not the forbidden kind of per-object-type
 * branching, which specifically means scattering `if (objectType ===
 * "x")` through ObjectWorkspace.tsx/recordsService.ts's generic
 * CRUD/rendering paths.
 */
const PARENT_LABEL = "company_parent";

export interface CompanyHierarchyNode {
  id: string;
  primaryLabel: string | null;
}

export interface CompanyHierarchy {
  /** Root-first order; the immediate parent is the last entry. Empty if
   * this company has no parent. */
  ancestors: CompanyHierarchyNode[];
  /** Direct children only (one level) - a company can have many, but
   * only ever one parent. */
  children: CompanyHierarchyNode[];
}

async function getParentAssociation(db: TenantDb, tenantId: string, companyId: string) {
  return db.association.findFirst({
    where: { tenantId, label: PARENT_LABEL, fromRecordId: companyId },
    include: { toRecord: true },
  });
}

export async function getCompanyHierarchy(db: TenantDb, tenantId: string, companyId: string): Promise<CompanyHierarchy> {
  const ancestors: CompanyHierarchyNode[] = [];
  let current = companyId;
  // Bounded by a company count no real tenant will ever approach -
  // purely a defensive backstop against a cycle that somehow got past
  // setCompanyParent's own check (e.g. direct DB manipulation).
  for (let i = 0; i < 1000; i++) {
    const parentAssoc = await getParentAssociation(db, tenantId, current);
    if (!parentAssoc) break;
    ancestors.unshift({ id: parentAssoc.toRecord.id, primaryLabel: parentAssoc.toRecord.primaryLabel });
    current = parentAssoc.toRecordId;
  }

  const childAssocs = await db.association.findMany({
    where: { tenantId, label: PARENT_LABEL, toRecordId: companyId },
    include: { fromRecord: true },
  });
  const children = childAssocs.map((a) => ({ id: a.fromRecord.id, primaryLabel: a.fromRecord.primaryLabel }));

  return { ancestors, children };
}

/**
 * Sets (or, with `parentCompanyId: null`, clears) a company's parent.
 * Replaces any existing parent association - a company only ever has one
 * parent at a time, so this is an upsert, not an add. Rejects a parent
 * that IS the company itself, or that would make the company its own
 * ancestor (walking up from the proposed parent, same traversal as
 * getCompanyHierarchy's ancestor walk).
 */
export async function setCompanyParent(
  db: TenantDb,
  params: { tenantId: string; companyId: string; parentCompanyId: string | null; actorType: ActorType; actorId: string },
) {
  if (params.parentCompanyId === params.companyId) {
    throw new InvalidParentCompanyError("A company cannot be its own parent");
  }

  if (params.parentCompanyId) {
    let current: string | null = params.parentCompanyId;
    for (let i = 0; i < 1000 && current; i++) {
      if (current === params.companyId) {
        throw new InvalidParentCompanyError("That would make this company its own ancestor");
      }
      const parentAssoc = await getParentAssociation(db, params.tenantId, current);
      current = parentAssoc?.toRecordId ?? null;
    }
  }

  await db.association.deleteMany({ where: { tenantId: params.tenantId, label: PARENT_LABEL, fromRecordId: params.companyId } });

  if (params.parentCompanyId) {
    await db.association.create({
      data: {
        tenantId: params.tenantId,
        label: PARENT_LABEL,
        fromRecordId: params.companyId,
        toRecordId: params.parentCompanyId,
        createdBy: params.actorId,
      },
    });
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.parentCompanyId ? "company.set_parent" : "company.clear_parent",
    recordId: params.companyId,
    after: { parentCompanyId: params.parentCompanyId },
  });
}
