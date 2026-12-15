import jwt from "jsonwebtoken";
import type { TenantDb } from "@nova/db";
import { env, brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { sendEmail } from "../email/emailSender.js";
import { hashPassword, verifyPassword } from "../../lib/auth.js";

export class UserAlreadyExistsError extends Error {}
export class InvalidInviteError extends Error {}
export class LastOwnerError extends Error {}
export class InvalidCurrentPasswordError extends Error {}

const INVITE_PURPOSE = "user_invite";
interface InviteClaims {
  tenantId: string;
  tenantName: string;
  email: string;
  name: string;
  role: string;
  purpose: typeof INVITE_PURPOSE;
}

export async function listUsers(db: TenantDb, tenantId: string) {
  return db.user.findMany({
    where: { tenantId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      permissionSetId: true,
      permissionSet: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Invites carry identity the same way the Calendar OAuth callback does: a
 * signed, purpose-tagged JWT (here 7 days, since a person may not open the
 * email right away) rather than a persisted invite row - accept-invite just
 * verifies the token and creates the User directly, so there is nothing to
 * clean up if it's never accepted.
 *
 * The invite email is sent best-effort (added 2026-12-08): the token/link
 * itself is valid the moment it's signed, independent of delivery, so a
 * tenant with no SMTP configured (or a transient send failure) must not
 * turn "invite a teammate" into a hard failure - that used to surface as a
 * bare 500 with no way to get the invite out at all. `acceptUrl` is
 * returned either way so the admin doing the inviting can copy/share it
 * directly when `emailSent` is false, same posture as this app's other
 * "log clearly, never silently vanish" degraded-delivery paths (e.g.
 * emailSender.ts's own suppressed-send handling).
 */
export async function inviteUser(
  db: TenantDb,
  params: { tenantId: string; tenantName: string; email: string; name: string; role: string; actorId: string },
): Promise<{ ok: true; acceptUrl: string; emailSent: boolean }> {
  const existing = await db.user.findUnique({
    where: { tenantId_email: { tenantId: params.tenantId, email: params.email } },
  });
  if (existing) {
    throw new UserAlreadyExistsError(`${params.email} is already a member of this tenant`);
  }

  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: InviteClaims = {
    tenantId: params.tenantId,
    tenantName: params.tenantName,
    email: params.email,
    name: params.name,
    role: params.role,
    purpose: INVITE_PURPOSE,
  };
  const token = jwt.sign(claims, env.jwtSecret, { expiresIn: "7d" });
  const acceptUrl = `${brand.url}/accept-invite?token=${encodeURIComponent(token)}`;

  let emailSent = true;
  try {
    await sendEmail(db, {
      tenantId: params.tenantId,
      toAddress: params.email,
      subject: `You're invited to join ${params.tenantName} on ${brand.name}`,
      body: `${params.name}, you've been invited to join ${params.tenantName} on ${brand.name} as a ${params.role}.\n\nAccept your invite: ${acceptUrl}\n\nThis link expires in 7 days.`,
      category: "transactional",
    });
  } catch {
    emailSent = false;
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "user.invite",
    after: { email: params.email, role: params.role, emailSent },
  });

  return { ok: true as const, acceptUrl, emailSent };
}

export function verifyInviteToken(token: string): InviteClaims {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  let claims: InviteClaims;
  try {
    claims = jwt.verify(token, env.jwtSecret) as InviteClaims;
  } catch {
    throw new InvalidInviteError("This invite link is invalid or has expired");
  }
  if (claims.purpose !== INVITE_PURPOSE) {
    throw new InvalidInviteError("This invite link is invalid or has expired");
  }
  return claims;
}

/**
 * A tenant can otherwise demote or remove its only owner via the API and
 * lock itself out of Settings/Billing, recoverable only with direct
 * database access (hit once during this app's own testing). Only matters
 * when the target user currently IS the tenant's last owner - a no-op
 * check for every other user, and never blocks an owner from changing
 * their own non-owner-affecting settings.
 */
async function assertNotLastOwner(db: TenantDb, params: { tenantId: string; userId: string; currentRole: string }) {
  if (params.currentRole !== "owner") return;
  const ownerCount = await db.user.count({ where: { tenantId: params.tenantId, role: "owner" } });
  if (ownerCount <= 1) {
    throw new LastOwnerError("Cannot remove or demote the only owner of this tenant - promote another user to owner first.");
  }
}

export async function updateUserRole(
  db: TenantDb,
  params: { tenantId: string; userId: string; role?: string; permissionSetId?: string | null },
) {
  const existing = await db.user.findFirstOrThrow({ where: { id: params.userId, tenantId: params.tenantId } });
  if (params.role !== undefined && params.role !== "owner") {
    await assertNotLastOwner(db, { tenantId: params.tenantId, userId: params.userId, currentRole: existing.role });
  }
  if (params.permissionSetId) {
    // Defense in depth against cross-tenant assignment, on top of RLS -
    // same pattern as every other "does this id belong to this tenant"
    // check in the codebase.
    await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  }
  return db.user.update({
    where: { id: params.userId },
    data: {
      role: params.role,
      permissionSetId: params.permissionSetId === undefined ? undefined : params.permissionSetId,
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
      permissionSetId: true,
      permissionSet: { select: { id: true, name: true } },
    },
  });
}

export async function removeUser(db: TenantDb, params: { tenantId: string; userId: string }) {
  const existing = await db.user.findFirstOrThrow({ where: { id: params.userId, tenantId: params.tenantId } });
  await assertNotLastOwner(db, { tenantId: params.tenantId, userId: params.userId, currentRole: existing.role });
  await db.user.delete({ where: { id: params.userId } });
}

/**
 * A user changing their OWN name (and, added 2026-12-15, their own email
 * signature - see docs/ARCHITECTURE.md -> "Per-user email signature") -
 * deliberately separate from updateUserRole (which requires manage_team
 * and targets another user's role/permission set). Every user can do this
 * for themselves regardless of capabilities, same as HubSpot's own
 * "Profile & Preferences". `emailSignature` is left untouched when not
 * passed (same `undefined` skip convention as pagesService.ts's
 * updatePageMeta) so a plain name-only save never clobbers it.
 */
export async function updateOwnProfile(
  db: TenantDb,
  params: { tenantId: string; userId: string; name: string; emailSignature?: string | null },
) {
  return db.user.update({
    where: { id: params.userId },
    data: { name: params.name, emailSignature: params.emailSignature },
    select: { id: true, email: true, name: true, role: true, emailSignature: true },
  });
}

export async function changeOwnPassword(
  db: TenantDb,
  params: { tenantId: string; userId: string; currentPassword: string; newPassword: string },
) {
  const user = await db.user.findFirstOrThrow({ where: { id: params.userId, tenantId: params.tenantId } });
  // null passwordHash (added 2026-12-14, see docs/ARCHITECTURE.md -> "Sign
  // in/up with Google") means a Google-signup account that's never set a
  // traditional password - nothing to verify, this call sets the first
  // one, rather than rejecting with a misleading "incorrect" error.
  if (user.passwordHash) {
    const valid = await verifyPassword(params.currentPassword, user.passwordHash);
    if (!valid) {
      throw new InvalidCurrentPasswordError("Current password is incorrect");
    }
  }
  const passwordHash = await hashPassword(params.newPassword);
  await db.user.update({ where: { id: params.userId }, data: { passwordHash } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.userId,
    action: "user.change_own_password",
  });
}
