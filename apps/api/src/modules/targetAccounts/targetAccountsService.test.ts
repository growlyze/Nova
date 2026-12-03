import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { createPipeline, addStage, moveRecordToStage } from "../pipelines/pipelinesService.js";
import { getTargetAccountDetail, listTargetAccounts } from "./targetAccountsService.js";

const dbAvailable = await isDbAvailable();
const VIEWER_ADMIN = { isAdminOrOwner: true, teamIds: [] as string[] };

describe.skipIf(!dbAvailable)("target accounts (ABM)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("listTargetAccounts only returns companies with is_target_account set", async () => {
    tenantId = await createTestTenant();
    const companyType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "company"));

    await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Not targeted" }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp", is_target_account: true, target_account_tier: "Tier 1" },
        actorType: "USER",
        actorId: "u1",
      }),
    );

    const accounts = await withTenant(tenantId, (db) => listTargetAccounts(db, { tenantId, viewer: VIEWER_ADMIN }));
    expect(accounts).toHaveLength(1);
    expect(accounts[0].name).toBe("Acme Corp");
    expect(accounts[0].tier).toBe("Tier 1");
    expect(accounts[0].openDealCount).toBe(0);
    expect(accounts[0].buyingCommitteeSize).toBe(0);
  });

  it("rolls up open deal count/value and buying committee size from associations, excluding closed-won/lost deals", async () => {
    tenantId = await createTestTenant();
    const companyType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "company"));
    const dealType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "deal"));
    const contactType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "contact"));

    const company = await withTenant(tenantId, (db) =>
      createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp", is_target_account: true, target_account_tier: "Tier 2" },
        actorType: "USER",
        actorId: "u1",
      }),
    );

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Sales pipeline", actorType: "USER", actorId: "u1" }),
    );
    const openStage = await withTenant(tenantId, (db) => addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0 }));
    const wonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 1, isClosedWon: true }),
    );

    const openDeal = await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "Open deal", amount: 1000 }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: openDeal.id, stageId: openStage.id, actorType: "USER", actorId: "u1" }),
    );
    const wonDeal = await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "Won deal", amount: 5000 }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: wonDeal.id, stageId: wonStage.id, actorType: "USER", actorId: "u1" }),
    );

    const contact = await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Jane", last_name: "Doe" }, actorType: "USER", actorId: "u1" }),
    );

    await withTenant(tenantId, (db) =>
      createAssociation(db, {
        tenantId,
        fromRecordId: company.id,
        toRecordId: openDeal.id,
        fromObjectType: "company",
        toObjectType: "deal",
        label: "deal_of_company",
        actorType: "USER",
        actorId: "u1",
      }),
    );
    await withTenant(tenantId, (db) =>
      createAssociation(db, {
        tenantId,
        fromRecordId: company.id,
        toRecordId: wonDeal.id,
        fromObjectType: "company",
        toObjectType: "deal",
        label: "deal_of_company",
        actorType: "USER",
        actorId: "u1",
      }),
    );
    await withTenant(tenantId, (db) =>
      createAssociation(db, {
        tenantId,
        fromRecordId: company.id,
        toRecordId: contact.id,
        fromObjectType: "company",
        toObjectType: "contact",
        label: "Decision Maker",
        actorType: "USER",
        actorId: "u1",
      }),
    );

    const accounts = await withTenant(tenantId, (db) => listTargetAccounts(db, { tenantId, viewer: VIEWER_ADMIN }));
    expect(accounts).toHaveLength(1);
    expect(accounts[0].openDealCount).toBe(1);
    expect(accounts[0].openDealValue).toBe(1000);
    expect(accounts[0].buyingCommitteeSize).toBe(1);

    const detail = await withTenant(tenantId, (db) => getTargetAccountDetail(db, { tenantId, companyId: company.id, viewer: VIEWER_ADMIN }));
    expect(detail.buyingCommittee).toEqual([{ recordId: contact.id, name: "Jane Doe", role: "Decision Maker" }]);
    expect(detail.deals).toHaveLength(2);
    const closedEntry = detail.deals.find((d) => d.recordId === wonDeal.id);
    expect(closedEntry?.isClosed).toBe(true);
    const openEntry = detail.deals.find((d) => d.recordId === openDeal.id);
    expect(openEntry?.isClosed).toBe(false);
  });

  it("getTargetAccountDetail 404s (throws) for a company that isn't a target account", async () => {
    tenantId = await createTestTenant();
    const companyType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "company"));
    const company = await withTenant(tenantId, (db) =>
      createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Not targeted" }, actorType: "USER", actorId: "u1" }),
    );

    await expect(
      withTenant(tenantId, (db) => getTargetAccountDetail(db, { tenantId, companyId: company.id, viewer: VIEWER_ADMIN })),
    ).rejects.toThrow();
  });
});
