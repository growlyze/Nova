import type { FastifyInstance } from "fastify";
import { requireSession } from "../../plugins/auth.js";
import { uploadObject } from "../../lib/objectStorage.js";

/**
 * One generic upload endpoint, not one per feature - "upload a file" for
 * sales documents and for videos both just need "a tenant-owned file ->
 * a public URL"; neither salesDocumentsService.ts nor videosService.ts
 * needed any change at all, since they already accept any public URL via
 * assertPublicHttpUrl. A future feature needing an uploaded file reuses
 * this same route rather than growing its own. Error mapping
 * (ObjectStorageNotConfiguredError -> 412, UnsupportedFileTypeError/
 * FileTooLargeError -> 400) is registered once in server.ts, same
 * convention as every other error class in this app.
 */
export async function uploadsRoutes(app: FastifyInstance) {
  app.post("/uploads", async (req, reply) => {
    const session = requireSession(req);
    const file = await req.file();
    if (!file) {
      return reply.code(400).send({ error: "No file was uploaded" });
    }

    const buffer = await file.toBuffer();
    const result = await uploadObject({
      tenantId: session.tenantId,
      filename: file.filename,
      contentType: file.mimetype,
      buffer,
    });
    return reply.code(201).send(result);
  });
}
