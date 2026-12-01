import type { TenantDb } from "@nova/db";
import { getListRecords } from "../lists/listsService.js";
import { renderTemplate, sendEmail } from "../email/emailSender.js";

export class EmailBlastAlreadySentError extends Error {}

export async function createEmailBlast(
  db: TenantDb,
  params: { tenantId: string; listId: string; name: string; subject: string; body: string },
) {
  await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  return db.emailBlast.create({
    data: {
      tenantId: params.tenantId,
      listId: params.listId,
      name: params.name,
      subject: params.subject,
      body: params.body,
    },
  });
}

export async function listEmailBlasts(db: TenantDb, tenantId: string) {
  return db.emailBlast.findMany({ where: { tenantId }, include: { list: true }, orderBy: { createdAt: "desc" } });
}

export async function getEmailBlast(db: TenantDb, tenantId: string, blastId: string) {
  return db.emailBlast.findFirstOrThrow({ where: { id: blastId, tenantId }, include: { list: true } });
}

export async function deleteEmailBlast(db: TenantDb, tenantId: string, blastId: string) {
  await db.emailBlast.deleteMany({ where: { id: blastId, tenantId } });
}

/**
 * Sends to the list's CURRENT membership at send time (a dynamic list is
 * resolved live via getListRecords - same "never cached" philosophy as
 * every other list read), one blast only ever sends once (status flips to
 * "sent" and a second attempt is rejected, not silently re-sent to
 * everyone again). Each recipient's send is isolated in its own
 * try/catch - same per-item-failure-isolation pattern as the CSV
 * importer - so one bad address or transient SMTP error doesn't abort the
 * rest of the blast. Every individual send still goes through the exact
 * same sendEmail()/EmailSendLog as every other email path in this app.
 */
export async function sendEmailBlast(db: TenantDb, params: { tenantId: string; blastId: string }) {
  const blast = await db.emailBlast.findFirstOrThrow({ where: { id: params.blastId, tenantId: params.tenantId } });
  if (blast.status === "sent") {
    throw new EmailBlastAlreadySentError("This blast has already been sent");
  }

  // Admin-equivalent viewer deliberately, not a per-sender restriction -
  // "send to everyone on this list" was never in scope for the team
  // visibility rule (see getListRecords's doc comment).
  const recipients = await getListRecords(db, {
    tenantId: params.tenantId,
    listId: blast.listId,
    viewer: { isAdminOrOwner: true, teamIds: [] },
  });

  let sent = 0;
  for (const record of recipients) {
    const props = record.properties as Record<string, unknown>;
    const toAddress = props.email;
    if (typeof toAddress !== "string" || !toAddress) continue;

    try {
      await sendEmail(db, {
        tenantId: params.tenantId,
        toAddress,
        subject: renderTemplate(blast.subject, props),
        body: renderTemplate(blast.body, props),
        recordId: record.id,
      });
      sent += 1;
    } catch {
      // Already logged to EmailSendLog with status "failed" by sendEmail
      // itself - the blast as a whole keeps going.
    }
  }

  return db.emailBlast.update({
    where: { id: blast.id },
    data: { status: "sent", sentAt: new Date(), recipientCount: sent },
  });
}
