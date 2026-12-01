import { randomUUID } from "node:crypto";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { env } from "@nova/config";

export class ObjectStorageNotConfiguredError extends Error {}

function assertConfigured(): void {
  if (!env.objectStorage.bucket || !env.objectStorage.accessKeyId || !env.objectStorage.secretAccessKey || !env.objectStorage.publicUrlBase) {
    throw new ObjectStorageNotConfiguredError(
      "File uploads aren't set up on this deployment yet - the operator needs to add S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY/S3_PUBLIC_URL_BASE.",
    );
  }
}

let client: S3Client | undefined;
function getClient(): S3Client {
  if (!client) {
    client = new S3Client({
      region: env.objectStorage.region,
      // Only AWS S3 itself omits a custom endpoint - any S3-compatible
      // provider (R2, B2, Spaces, MinIO) needs its own API endpoint here.
      ...(env.objectStorage.endpoint ? { endpoint: env.objectStorage.endpoint } : {}),
      credentials: {
        accessKeyId: env.objectStorage.accessKeyId,
        secretAccessKey: env.objectStorage.secretAccessKey,
      },
    });
  }
  return client;
}

/** A conservative allowlist, not every MIME type under the sun - these are
 * the file kinds sales documents/videos actually need (documents, images,
 * common video formats). Rejecting at upload time is cheaper and clearer
 * than letting something unexpected land in the bucket. */
const ALLOWED_CONTENT_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
]);

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // 200MB - generous for a sales deck or a short demo video

export class UnsupportedFileTypeError extends Error {}
export class FileTooLargeError extends Error {}

/**
 * Uploads a tenant's file to the platform's own shared bucket, isolated by
 * a `tenantId/` key prefix - never a per-tenant bucket (see the config
 * doc comment in packages/config/src/index.ts for why). Returns a plain
 * public URL, so callers (salesDocumentsService.ts/videosService.ts)
 * need ZERO changes: they already accept any public http(s) URL via
 * `assertPublicHttpUrl`, whether it points here or at a tenant's own
 * externally-hosted file. "Upload a file" is simply a second way to get
 * that same URL, not a parallel feature.
 */
export async function uploadObject(params: {
  tenantId: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}): Promise<{ url: string }> {
  assertConfigured();

  if (!ALLOWED_CONTENT_TYPES.has(params.contentType)) {
    throw new UnsupportedFileTypeError(`"${params.contentType}" isn't a supported file type for upload.`);
  }
  if (params.buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new FileTooLargeError(`File is too large (max ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).`);
  }

  // Random id, not the tenant-supplied filename, as the actual storage
  // key - a crafted filename (path traversal, an unexpected extension)
  // never reaches the bucket layout; the original filename is preserved
  // only as a suffix for a human-readable key, never interpreted.
  const safeSuffix = params.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
  const key = `${params.tenantId}/${randomUUID()}-${safeSuffix}`;

  await getClient().send(
    new PutObjectCommand({
      Bucket: env.objectStorage.bucket,
      Key: key,
      Body: params.buffer,
      ContentType: params.contentType,
    }),
  );

  return { url: `${env.objectStorage.publicUrlBase.replace(/\/$/, "")}/${key}` };
}
