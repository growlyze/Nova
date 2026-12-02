import { prisma, withTenant, type TenantDb } from "@nova/db";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { assertPublicHttpUrl } from "../../lib/urlSafety.js";

async function withPublicUrl<T extends { id: string }>(db: TenantDb, tenantId: string, video: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...video, publicUrl: `${brand.url}/public/videos/${tenant.slug}/${video.id}` };
}

export async function createVideo(
  db: TenantDb,
  params: { tenantId: string; title: string; description?: string; embedUrl: string; actorId: string },
) {
  assertPublicHttpUrl(params.embedUrl);

  const video = await db.video.create({
    data: { tenantId: params.tenantId, title: params.title, description: params.description, embedUrl: params.embedUrl, createdBy: params.actorId },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "video.create",
    recordId: video.id,
    after: { title: params.title },
  });

  return withPublicUrl(db, params.tenantId, video);
}

export async function listVideos(db: TenantDb, tenantId: string) {
  const videos = await db.video.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(videos.map((v) => withPublicUrl(db, tenantId, v)));
}

export async function deleteVideo(db: TenantDb, tenantId: string, videoId: string) {
  await db.video.deleteMany({ where: { id: videoId, tenantId } });
}

export async function getVideoAnalytics(db: TenantDb, tenantId: string, videoId: string) {
  await db.video.findFirstOrThrow({ where: { id: videoId, tenantId } });
  const views = await db.videoView.findMany({ where: { tenantId, videoId }, orderBy: { createdAt: "desc" } });
  return { videoId, totalViews: views.length, views };
}

export async function getPublicVideo(tenantSlug: string, videoId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const video = await db.video.findFirst({ where: { id: videoId, tenantId: tenant.id } });
    if (!video) return null;
    return { video, tenantId: tenant.id };
  });
}

/** `shareId` is set only for a view through a per-recipient VideoShare
 * link (see createVideoShare below) - absent for the original generic,
 * anonymous shareable link every video still has. */
export async function recordVideoView(
  db: TenantDb,
  params: { tenantId: string; videoId: string; shareId?: string; referrer?: string | null },
) {
  await db.videoView.create({
    data: { tenantId: params.tenantId, videoId: params.videoId, shareId: params.shareId, referrer: params.referrer || undefined },
  });
}

/** Per-recipient video tracking - same reasoning and shape as
 * salesDocumentsService.ts's createDocumentShare; see
 * docs/ARCHITECTURE.md -> "Per-recipient document/video tracking". */
export async function createVideoShare(
  db: TenantDb,
  params: { tenantId: string; videoId: string; recordId: string; createdBy: string },
) {
  await db.video.findFirstOrThrow({ where: { id: params.videoId, tenantId: params.tenantId } });
  await db.crmRecord.findFirstOrThrow({ where: { id: params.recordId, tenantId: params.tenantId } });

  const share = await db.videoShare.create({
    data: { tenantId: params.tenantId, videoId: params.videoId, recordId: params.recordId, createdBy: params.createdBy },
  });

  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: params.tenantId } });
  return { ...share, shareUrl: `${brand.url}/public/videos/${tenant.slug}/share/${share.token}` };
}

export async function listVideoShares(db: TenantDb, tenantId: string, videoId: string) {
  await db.video.findFirstOrThrow({ where: { id: videoId, tenantId } });
  const shares = await db.videoShare.findMany({
    where: { tenantId, videoId },
    include: { views: { select: { id: true, createdAt: true } } },
    orderBy: { createdAt: "desc" },
  });

  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return shares.map((s) => ({
    id: s.id,
    recordId: s.recordId,
    createdAt: s.createdAt,
    viewCount: s.views.length,
    lastViewedAt: s.views[0]?.createdAt ?? null,
    shareUrl: `${brand.url}/public/videos/${tenant.slug}/share/${s.token}`,
  }));
}

export async function getPublicVideoShare(tenantSlug: string, token: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const share = await db.videoShare.findFirst({ where: { token, tenantId: tenant.id }, include: { video: true } });
    if (!share) return null;
    return { share, video: share.video, tenantId: tenant.id };
  });
}
