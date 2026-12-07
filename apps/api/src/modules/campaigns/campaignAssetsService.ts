import type { TenantDb } from "@nova/db";

export const CAMPAIGN_ASSET_KINDS = ["email_blast", "landing_page", "blog_post", "lead_form", "social_post"] as const;
export type CampaignAssetType = (typeof CAMPAIGN_ASSET_KINDS)[number];

export interface CampaignAsset {
  assetType: CampaignAssetType;
  id: string;
  label: string;
  status: string;
  createdAt: string;
}

/**
 * Unified "assets on this campaign" aggregation (added 2026-12-07, see
 * docs/ARCHITECTURE.md -> "Campaign lifecycle + unified assets view") -
 * mirrors HubSpot's own Campaigns tool, which natively associates known
 * marketing asset kinds (emails, pages, blog posts, forms, social posts).
 * None of those asset types are CrmRecord-backed in this app (see
 * schema.prisma's EmailBlast/LandingPage/BlogPost/LeadForm/SocialPost
 * models), so they can't use the generic Association model the way
 * Contact/Company/Deal/Ticket records do - each instead carries its own
 * plain `campaignId` string column. This function is the one place that
 * knows about all five kinds, the same shape as trackingService.ts's
 * getRecordTimeline aggregating known activity kinds - not per-object-type
 * branching in any generic CRUD/rendering path.
 */
export async function getCampaignAssets(db: TenantDb, tenantId: string, campaignId: string): Promise<CampaignAsset[]> {
  const [blasts, pages, posts, forms, socialPosts] = await Promise.all([
    db.emailBlast.findMany({ where: { tenantId, campaignId } }),
    db.landingPage.findMany({ where: { tenantId, campaignId } }),
    db.blogPost.findMany({ where: { tenantId, campaignId } }),
    db.leadForm.findMany({ where: { tenantId, campaignId } }),
    db.socialPost.findMany({ where: { tenantId, campaignId } }),
  ]);

  const assets: CampaignAsset[] = [
    ...blasts.map((b) => ({ assetType: "email_blast" as const, id: b.id, label: b.name, status: b.status, createdAt: b.createdAt.toISOString() })),
    ...pages.map((p) => ({ assetType: "landing_page" as const, id: p.id, label: p.title, status: p.status, createdAt: p.createdAt.toISOString() })),
    ...posts.map((p) => ({ assetType: "blog_post" as const, id: p.id, label: p.title, status: p.status, createdAt: p.createdAt.toISOString() })),
    ...forms.map((f) => ({ assetType: "lead_form" as const, id: f.id, label: f.name, status: "active", createdAt: f.createdAt.toISOString() })),
    ...socialPosts.map((s) => ({
      assetType: "social_post" as const,
      id: s.id,
      label: s.content.length > 60 ? `${s.content.slice(0, 60)}...` : s.content,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
    })),
  ];

  return assets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface AttachableAsset {
  id: string;
  label: string;
  campaignId: string | null;
}

/** Backs the "attach an existing asset" picker on a campaign's own page -
 * every asset of one kind, tenant-scoped, so the frontend can show which
 * ones are already attached (to this or another campaign) vs free. */
export async function listAssetsOfKind(db: TenantDb, tenantId: string, assetType: CampaignAssetType): Promise<AttachableAsset[]> {
  switch (assetType) {
    case "email_blast":
      return (await db.emailBlast.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((b) => ({
        id: b.id,
        label: b.name,
        campaignId: b.campaignId,
      }));
    case "landing_page":
      return (await db.landingPage.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((p) => ({
        id: p.id,
        label: p.title,
        campaignId: p.campaignId,
      }));
    case "blog_post":
      return (await db.blogPost.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((p) => ({
        id: p.id,
        label: p.title,
        campaignId: p.campaignId,
      }));
    case "lead_form":
      return (await db.leadForm.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((f) => ({
        id: f.id,
        label: f.name,
        campaignId: f.campaignId,
      }));
    case "social_post":
      return (await db.socialPost.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })).map((s) => ({
        id: s.id,
        label: s.content.length > 60 ? `${s.content.slice(0, 60)}...` : s.content,
        campaignId: s.campaignId,
      }));
  }
}

/** Attaches (campaignId set) or detaches (campaignId null) one asset.
 * Tenant-scoped via the updateMany where clause, same guard every other
 * mutation in this app uses instead of trusting a bare id from the client. */
export async function setAssetCampaign(
  db: TenantDb,
  tenantId: string,
  assetType: CampaignAssetType,
  assetId: string,
  campaignId: string | null,
): Promise<void> {
  switch (assetType) {
    case "email_blast":
      await db.emailBlast.updateMany({ where: { id: assetId, tenantId }, data: { campaignId } });
      return;
    case "landing_page":
      await db.landingPage.updateMany({ where: { id: assetId, tenantId }, data: { campaignId } });
      return;
    case "blog_post":
      await db.blogPost.updateMany({ where: { id: assetId, tenantId }, data: { campaignId } });
      return;
    case "lead_form":
      await db.leadForm.updateMany({ where: { id: assetId, tenantId }, data: { campaignId } });
      return;
    case "social_post":
      await db.socialPost.updateMany({ where: { id: assetId, tenantId }, data: { campaignId } });
      return;
  }
}
