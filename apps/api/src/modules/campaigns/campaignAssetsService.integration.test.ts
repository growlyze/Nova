import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getCampaignAssets, listAssetsOfKind, setAssetCampaign } from "./campaignAssetsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("campaign assets aggregation", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("aggregates every marketing asset kind attached to a campaign, and excludes unattached ones", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const campaignType = await getObjectTypeByName(db, tenantId, "campaign");
      const contactType = await getObjectTypeByName(db, tenantId, "contact");

      const campaign = await createRecord(db, {
        tenantId,
        objectTypeId: campaignType.id,
        properties: { name: "Q4 launch", status: "active" },
        actorType: "USER",
        actorId: "test",
      });
      const otherCampaign = await createRecord(db, {
        tenantId,
        objectTypeId: campaignType.id,
        properties: { name: "Unrelated campaign" },
        actorType: "USER",
        actorId: "test",
      });

      const page = await db.landingPage.create({
        data: { tenantId, slug: `q4-launch-${Date.now()}`, title: "Q4 launch page", campaignId: campaign.id },
      });
      const post = await db.blogPost.create({
        data: { tenantId, slug: `q4-post-${Date.now()}`, title: "Announcing Q4", campaignId: campaign.id },
      });
      const social = await db.socialPost.create({
        data: {
          tenantId,
          platform: "LINKEDIN",
          content: "We're launching something big this quarter",
          scheduledAt: new Date(),
          createdBy: "test",
          campaignId: campaign.id,
        },
      });
      // Attached to a DIFFERENT campaign - must not show up for `campaign`.
      await db.blogPost.create({
        data: { tenantId, slug: `unrelated-${Date.now()}`, title: "Unrelated post", campaignId: otherCampaign.id },
      });
      // Not attached to any campaign at all.
      await db.landingPage.create({ data: { tenantId, slug: `orphan-${Date.now()}`, title: "Orphan page" } });

      const assets = await getCampaignAssets(db, tenantId, campaign.id);
      expect(assets).toHaveLength(3);
      const byId = new Map(assets.map((a) => [a.id, a]));
      expect(byId.get(page.id)).toMatchObject({ assetType: "landing_page", label: "Q4 launch page" });
      expect(byId.get(post.id)).toMatchObject({ assetType: "blog_post", label: "Announcing Q4" });
      expect(byId.get(social.id)).toMatchObject({ assetType: "social_post" });

      // The lead form object type reference just needs to be valid - its
      // fieldNames aren't exercised by this aggregation.
      const form = await db.leadForm.create({
        data: {
          tenantId,
          objectTypeId: contactType.id,
          name: "Q4 signup form",
          fieldNames: ["email"],
          createdBy: "test",
          campaignId: campaign.id,
        },
      });
      const assetsAfterForm = await getCampaignAssets(db, tenantId, campaign.id);
      expect(assetsAfterForm.find((a) => a.id === form.id)).toMatchObject({ assetType: "lead_form", label: "Q4 signup form" });
    });
  });

  it("attaching an asset via setAssetCampaign moves it between campaigns, and detaching clears it", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const campaignType = await getObjectTypeByName(db, tenantId, "campaign");
      const campaignA = await createRecord(db, {
        tenantId,
        objectTypeId: campaignType.id,
        properties: { name: "Campaign A" },
        actorType: "USER",
        actorId: "test",
      });
      const campaignB = await createRecord(db, {
        tenantId,
        objectTypeId: campaignType.id,
        properties: { name: "Campaign B" },
        actorType: "USER",
        actorId: "test",
      });

      const page = await db.landingPage.create({
        data: { tenantId, slug: `move-me-${Date.now()}`, title: "Movable page", campaignId: campaignA.id },
      });

      await setAssetCampaign(db, tenantId, "landing_page", page.id, campaignB.id);
      expect(await getCampaignAssets(db, tenantId, campaignA.id)).toHaveLength(0);
      expect(await getCampaignAssets(db, tenantId, campaignB.id)).toHaveLength(1);

      await setAssetCampaign(db, tenantId, "landing_page", page.id, null);
      expect(await getCampaignAssets(db, tenantId, campaignB.id)).toHaveLength(0);

      const options = await listAssetsOfKind(db, tenantId, "landing_page");
      expect(options.find((o) => o.id === page.id)).toMatchObject({ campaignId: null });
    });
  });

  it("returns an empty list for a campaign with nothing attached", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const campaignType = await getObjectTypeByName(db, tenantId, "campaign");
      const campaign = await createRecord(db, {
        tenantId,
        objectTypeId: campaignType.id,
        properties: { name: "Empty campaign" },
        actorType: "USER",
        actorId: "test",
      });
      expect(await getCampaignAssets(db, tenantId, campaign.id)).toEqual([]);
    });
  });
});
