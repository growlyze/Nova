import type { FastifyRequest } from "fastify";
import { withTenant, type TenantDb } from "@nova/db";
import { requireSession } from "../plugins/auth.js";

export class ForbiddenError extends Error {}

export const CAPABILITIES = ["manage_team", "manage_account", "manage_billing", "manage_integrations"] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * Settings/Billing/integration mutations are gated by capability, not role
 * directly - a tenant can either stick with the fixed owner/admin/member
 * role (the default, and the only option before this model existed) or
 * assign a user a custom PermissionSet with its own capability checklist.
 *
 * A user with no permissionSet assigned falls back to EXACTLY the old
 * role-based check (owner|admin pass, member doesn't) - this is the
 * backward-compatibility property every existing tenant depends on, since
 * none of them have ever created a permission set.
 *
 * Deliberately re-reads from the database instead of trusting session.role
 * (the role baked into the JWT at login) - otherwise demoting someone, or
 * changing their permission set, would not take effect until their
 * existing 7-day token expires. See docs/ARCHITECTURE.md -> "Permissions
 * & teams".
 */
export async function requireCapability(req: FastifyRequest, capability: Capability): Promise<void> {
  const session = requireSession(req);
  const user = await withTenant(session.tenantId, (db) =>
    db.user.findUniqueOrThrow({ where: { id: session.userId }, include: { permissionSet: true } }),
  );
  if (!userHasCapability(user, capability)) {
    throw new ForbiddenError(`requires capability: ${capability}`);
  }
}

/** Shared by requireCapability and GET /auth/me's capability list, so the
 * two can never disagree about what a user can do. */
export function userHasCapability(
  user: { role: string; permissionSet: { capabilities: string[] } | null },
  capability: Capability,
): boolean {
  if (user.permissionSet) {
    return user.permissionSet.capabilities.includes(capability);
  }
  return user.role === "owner" || user.role === "admin";
}

export function capabilitiesFor(user: { role: string; permissionSet: { capabilities: string[] } | null }): Capability[] {
  if (user.permissionSet) {
    return CAPABILITIES.filter((c) => user.permissionSet!.capabilities.includes(c));
  }
  return user.role === "owner" || user.role === "admin" ? [...CAPABILITIES] : [];
}

/**
 * For the one route reachable by both a human session and an API-token
 * session (webhook subscriptions, gated "webhooks.manage" at the token
 * layer already) - a token's synthetic session has no real User row, so
 * requireCapability would throw "not found" instead of a clean 403. Token
 * sessions were already authorized by their scope check in
 * plugins/auth.ts; this just skips the (inapplicable) human check for them.
 */
export async function requireCapabilityIfHuman(req: FastifyRequest, capability: Capability): Promise<void> {
  if (!req.tokenScopes) {
    await requireCapability(req, capability);
  }
}

export type ObjectAction = "view" | "create" | "edit" | "delete";

/**
 * Finer-grained, per-object-type permission matrix (ObjectPermission) - a
 * second, orthogonal axis from capabilities above (account-level admin
 * actions) and from CrmRecord.visibleTeamId (WHICH records a person
 * sees). This is about WHAT ACTIONS a person may take on a given object
 * type. Same backward-compatibility property as requireCapability: an
 * owner/admin always passes (same bypass tier used everywhere else in
 * this app), and a user with no permission set - or whose permission set
 * has no rule for this specific object type - is unrestricted, so no
 * existing tenant/user is affected unless a restriction is explicitly
 * configured. See docs/ARCHITECTURE.md -> "Finer permission matrix".
 */
async function checkObjectAction(
  db: TenantDb,
  params: { userId: string; role: string; objectTypeId: string; action: ObjectAction },
): Promise<boolean> {
  if (params.role === "owner" || params.role === "admin") return true;

  const user = await db.user.findUniqueOrThrow({
    where: { id: params.userId },
    include: { permissionSet: { include: { objectPermissions: { where: { objectTypeId: params.objectTypeId } } } } },
  });
  if (!user.permissionSet) return true;

  const rule = user.permissionSet.objectPermissions[0];
  if (!rule) return true;

  return { view: rule.canView, create: rule.canCreate, edit: rule.canEdit, delete: rule.canDelete }[params.action];
}

/** For the REST routes (recordsRoutes.ts) - opens its own `withTenant`,
 * same convention as requireCapability, and skips the check entirely for
 * an API-token session (already authorized at a coarser grain by its own
 * scope allowlist in plugins/auth.ts - tokens don't have a permission set
 * to look up in the first place). */
export async function requireObjectAction(
  req: FastifyRequest,
  params: { objectTypeId: string; action: ObjectAction },
): Promise<void> {
  if (req.tokenScopes) return;
  const session = requireSession(req);
  const allowed = await withTenant(session.tenantId, (db) =>
    checkObjectAction(db, { userId: session.userId, role: session.role, ...params }),
  );
  if (!allowed) {
    throw new ForbiddenError(`requires ${params.action} permission on this object type`);
  }
}

/** For the AI assistant's tools (ai/tools.ts) - every tool call always runs
 * under a real human session (the AI assistant route is not reachable by
 * an API token - see plugins/auth.ts's TOKEN_ALLOWED_ROUTES), and the tool
 * already has an open `db` from its own `withTenant` call, so this takes
 * one directly instead of opening a second transaction. */
export async function assertObjectAction(
  db: TenantDb,
  params: { userId: string; role: string; objectTypeId: string; action: ObjectAction },
): Promise<void> {
  const allowed = await checkObjectAction(db, params);
  if (!allowed) {
    throw new ForbiddenError(`requires ${params.action} permission on this object type`);
  }
}

export interface FieldRule {
  canView: boolean;
  canEdit: boolean;
}

/**
 * Field-level permissions (added 2026-12-01) - a second, finer layer under
 * ObjectPermission: WHICH PROPERTIES of an object type a permission set
 * may view/edit, not just whether the object type as a whole is. Same
 * backward-compatibility property as checkObjectAction: owner/admin
 * always unrestricted, and a user with no permission set - or whose set
 * has no FieldPermission rows for this object type - gets `null` back
 * (unrestricted), so no existing tenant/user is affected unless a
 * restriction is explicitly configured. Deliberately enforced as a
 * wrapper AROUND recordsService.ts's existing calls (redaction on read,
 * rejection on write) rather than inside them, so recordsService.ts
 * itself - and every one of its many call sites - stays unchanged. See
 * docs/ARCHITECTURE.md -> "Field-level permissions".
 */
async function getFieldRules(
  db: TenantDb,
  params: { userId: string; role: string; objectTypeId: string },
): Promise<Map<string, FieldRule> | null> {
  if (params.role === "owner" || params.role === "admin") return null;

  const user = await db.user.findUniqueOrThrow({
    where: { id: params.userId },
    include: { permissionSet: { include: { fieldPermissions: { where: { objectTypeId: params.objectTypeId } } } } },
  });
  if (!user.permissionSet || user.permissionSet.fieldPermissions.length === 0) return null;

  return new Map(user.permissionSet.fieldPermissions.map((f) => [f.propertyName, { canView: f.canView, canEdit: f.canEdit }]));
}

/** Strips any property the rules say isn't viewable - a no-op (returns
 * `properties` unchanged) when `rules` is null (unrestricted). */
export function redactProperties(properties: Record<string, unknown>, rules: Map<string, FieldRule> | null): Record<string, unknown> {
  if (!rules) return properties;
  const result = { ...properties };
  for (const [name, rule] of rules) {
    if (!rule.canView) delete result[name];
  }
  return result;
}

/** For the REST routes - skips entirely for an API-token session, same
 * bypass tier as requireObjectAction (tokens have no permission set to
 * look up in the first place). */
export async function getViewFieldRules(
  db: TenantDb,
  params: { userId: string; role: string; objectTypeId: string; isTokenSession: boolean },
): Promise<Map<string, FieldRule> | null> {
  if (params.isTokenSession) return null;
  return getFieldRules(db, params);
}

/** Throws a clear ForbiddenError naming the exact property, rather than
 * silently dropping it - a write explicitly rejected a property should
 * never look like it succeeded. */
export async function assertFieldsEditable(
  db: TenantDb,
  params: { userId: string; role: string; objectTypeId: string; properties: Record<string, unknown>; isTokenSession?: boolean },
): Promise<void> {
  if (params.isTokenSession) return;
  const rules = await getFieldRules(db, params);
  if (!rules) return;
  for (const key of Object.keys(params.properties)) {
    const rule = rules.get(key);
    if (rule && !rule.canEdit) {
      throw new ForbiddenError(`no edit permission for property "${key}"`);
    }
  }
}
