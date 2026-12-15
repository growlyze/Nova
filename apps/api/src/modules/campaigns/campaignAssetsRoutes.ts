import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { CAMPAIGN_ASSET_KINDS, getCampaignAssets, listAssetsOfKind, setAssetCampaign } from "./campaignAssetsService.js";

const AssetTypeParam = z.enum(CAMPAIGN_ASSET_KINDS);
const AttachBody = z.object({ assetType: AssetTypeParam, assetId: z.string().min(1) });

export async function campaignAssetsRoutes(app: FastifyInstance) {
  // Same nesting/auth shape as slaRoutes.ts's GET /records/:objectTypeName/:id/sla-status -
  // object-level "view" permission plus the record's own visibility rules.
  app.get("/records/:objectTypeName/:id/campaign-assets", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });

    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      return getCampaignAssets(db, session.tenantId, id);
    });
  });

  app.post("/records/:objectTypeName/:id/campaign-assets", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const { assetType, assetId } = AttachBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer);
      await setAssetCampaign(db, session.tenantId, assetType, assetId, id);
    });
    return reply.code(204).send();
  });

  app.delete("/records/:objectTypeName/:id/campaign-assets/:assetType/:assetId", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id, assetType, assetId } = req.params as {
      objectTypeName: string;
      id: string;
      assetType: string;
      assetId: string;
    };
    const parsedType = AssetTypeParam.parse(assetType);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer);
      await setAssetCampaign(db, session.tenantId, parsedType, assetId, null);
    });
    return reply.code(204).send();
  });

  // Backs the "attach an existing asset" picker - not nested under a specific
  // campaign, since the same per-kind list is reused across every campaign's
  // picker (same plain requireSession-only auth as pagesRoutes.ts/
  // blogRoutes.ts/leadFormsRoutes.ts/socialRoutes.ts/emailBlastsRoutes.ts,
  // which these asset kinds already use for every other read).
  app.get("/campaign-assets/available", async (req) => {
    const session = requireSession(req);
    const { assetType } = z.object({ assetType: AssetTypeParam }).parse(req.query);
    return withTenant(session.tenantId, (db) => listAssetsOfKind(db, session.tenantId, assetType));
  });
}
