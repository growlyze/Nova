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

export async function recordVideoView(db: TenantDb, params: { tenantId: string; videoId: string; referrer?: string | null }) {
  await db.videoView.create({
    data: { tenantId: params.tenantId, videoId: params.videoId, referrer: params.referrer || undefined },
  });
}
