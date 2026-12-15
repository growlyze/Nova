import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { prisma, withTenant } from "@nova/db";
import {
  createGoogleAuthState,
  createPendingGoogleSignupToken,
  hashPassword,
  signSession,
  verifyGoogleAuthState,
  verifyPassword,
  verifyPendingGoogleSignupToken,
} from "../../lib/auth.js";
import { buildGoogleAuthUrl, exchangeCodeForIdentity } from "../../lib/googleAuthClient.js";
import { slugify, randomSuffix } from "../../lib/slug.js";
import { seedDefaultObjectTypes } from "../objectTypes/seedDefaults.js";
import { ensureDefaultTicketPipeline } from "../helpdesk/helpDeskService.js";
import { recordAudit } from "../audit/auditService.js";
import { requireSession } from "../../plugins/auth.js";
import { verifyInviteToken } from "../users/usersService.js";
import { capabilitiesFor } from "../../lib/roles.js";

const SignupBody = z.object({
  companyName: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
});

const LoginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const AcceptInviteBody = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

const CompleteGoogleSignupBody = z.object({
  pendingToken: z.string().min(1),
  companyName: z.string().min(1),
});

/** Shared by POST /auth/signup and POST /auth/google/complete-signup -
 * `passwordHash: null` for the Google path (see docs/ARCHITECTURE.md ->
 * "Sign in/up with Google"), a real hash for the password path. */
async function createTenantWithOwner(params: { companyName: string; name: string; email: string; passwordHash: string | null }) {
  let slug = slugify(params.companyName);
  let attempt = 0;
  // retry on slug collision rather than failing the whole signup
  while (attempt < 5) {
    const existing = await prisma.tenant.findUnique({ where: { slug } });
    if (!existing) break;
    slug = `${slugify(params.companyName)}-${randomSuffix()}`;
    attempt++;
  }

  const tenant = await prisma.tenant.create({
    data: { name: params.companyName, slug },
  });

  const user = await withTenant(tenant.id, async (db) => {
    const created = await db.user.create({
      data: {
        tenantId: tenant.id,
        email: params.email,
        name: params.name,
        role: "owner",
        passwordHash: params.passwordHash,
      },
    });
    await seedDefaultObjectTypes(db, tenant.id);
    await ensureDefaultTicketPipeline(db, tenant.id);
    await recordAudit(db, {
      tenantId: tenant.id,
      actorType: "USER",
      actorId: created.id,
      action: "tenant.create",
    });
    return created;
  });

  return { user, tenant };
}

export async function authRoutes(app: FastifyInstance) {
  // Anti spam-tenant-creation - looser than login since a real new customer
  // only signs up once, but still bounded.
  app.post("/auth/signup", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const body = SignupBody.parse(req.body);
    const passwordHash = await hashPassword(body.password);
    const { user, tenant } = await createTenantWithOwner({ ...body, passwordHash });
    const token = signSession({ userId: user.id, tenantId: tenant.id, role: user.role });
    return reply.code(201).send({ token, tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug } });
  });

  // Anti-brute-force / anti-credential-stuffing - the single most important
  // rate limit in the app, since this is the one route that directly
  // checks a password.
  app.post("/auth/login", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = LoginBody.parse(req.body);

    // Same chicken-and-egg problem as an API token or incoming webhook
    // lookup (see packages/db/sql/bearer-lookup-functions.sql): there is no
    // tenant to set app.tenant_id to before the User row this email belongs
    // to has been found, so the plain `prisma` client's RLS-protected
    // `user.findFirst` silently matches zero rows here no matter how
    // correct the credentials are. Uses the SECURITY DEFINER
    // `lookup_user_by_email` function instead, same pattern as
    // findActiveTokenByPlaintext (apiTokensService.ts).
    const rows = await prisma.$queryRaw<
      Array<{ id: string; tenant_id: string; password_hash: string | null; role: string }>
    >`SELECT * FROM lookup_user_by_email(${body.email})`;
    const user = rows[0];
    if (!user || !(await verifyPassword(body.password, user.password_hash))) {
      return reply.code(401).send({ error: "invalid email or password" });
    }

    const token = signSession({ userId: user.id, tenantId: user.tenant_id, role: user.role });
    return reply.send({ token });
  });

  // "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
  // "Sign in/up with Google") - a plain browser navigation (an <a href>,
  // not a fetch), so this redirects straight to Google rather than
  // returning a JSON {url} for the frontend to then navigate to itself.
  // Unauthenticated, like /auth/login - there's no session yet.
  app.get("/auth/google/start", async (req, reply) => {
    const { intent } = z.object({ intent: z.enum(["login", "signup"]) }).parse(req.query);
    try {
      return reply.redirect(buildGoogleAuthUrl(createGoogleAuthState(intent)));
    } catch {
      // Not configured (no GOOGLE_AUTH_CLIENT_ID/SECRET yet) - redirect back
      // with a clean error rather than a bare 500, same destination every
      // other failure in this flow lands on.
      return reply.redirect(`${brand.url}/auth/google/continue?error=google_auth_failed`);
    }
  });

  // Google's redirect target. Every outcome redirects on to the web app's
  // own /auth/google/continue (reachable pre-auth, same as /accept-invite -
  // see App.tsx) rather than rendering anything itself, since this is an
  // API server with no pages of its own.
  app.get("/auth/google/callback", async (req, reply) => {
    const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
    const continueUrl = `${brand.url}/auth/google/continue`;
    if (error || !code || !state) {
      return reply.redirect(`${continueUrl}?error=google_auth_failed`);
    }

    let intent;
    try {
      ({ intent } = verifyGoogleAuthState(state));
    } catch {
      return reply.redirect(`${continueUrl}?error=google_auth_failed`);
    }

    let identity;
    try {
      identity = await exchangeCodeForIdentity(code);
    } catch {
      // Either GoogleAuthNotConfiguredError (no real credentials set) or
      // GoogleAuthVerificationError (identity didn't check out) - both are
      // the same dead end for the visitor, so one error code covers both.
      return reply.redirect(`${continueUrl}?error=google_auth_failed`);
    }

    // Same "oldest match wins" resolution as /auth/login's own
    // lookup_user_by_email call - email isn't enforced globally unique
    // (only per-tenant), so this is a known simplification, not new here.
    const rows = await prisma.$queryRaw<Array<{ id: string; tenant_id: string; role: string }>>`
      SELECT id, "tenantId" as tenant_id, role FROM lookup_user_by_email(${identity.email})
    `;
    const existing = rows[0];

    if (existing) {
      const token = signSession({ userId: existing.id, tenantId: existing.tenant_id, role: existing.role });
      return reply.redirect(`${continueUrl}?token=${encodeURIComponent(token)}`);
    }

    if (intent === "login") {
      return reply.redirect(`${continueUrl}?error=no_account`);
    }

    // intent === "signup", no existing user - a Nova tenant needs a company
    // name Google never provides, so hand back a short-lived signed token
    // instead of creating anything yet (see POST /auth/google/complete-signup).
    const pendingToken = createPendingGoogleSignupToken({ email: identity.email, name: identity.name });
    return reply.redirect(
      `${continueUrl}?pendingToken=${encodeURIComponent(pendingToken)}&name=${encodeURIComponent(identity.name)}&email=${encodeURIComponent(identity.email)}`,
    );
  });

  // Same rate limit as /auth/signup - this is the other route capable of
  // creating a brand-new tenant.
  app.post("/auth/google/complete-signup", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const body = CompleteGoogleSignupBody.parse(req.body);

    let claims;
    try {
      claims = verifyPendingGoogleSignupToken(body.pendingToken);
    } catch {
      return reply.code(400).send({ error: "This sign-up link has expired - please try signing up with Google again" });
    }

    // Re-check for a race: someone could have signed up with this email via
    // a different path (or clicked the Google button twice) between the
    // callback and this submit.
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM lookup_user_by_email(${claims.email})`;
    if (rows[0]) {
      return reply.code(409).send({ error: "An account with this email already exists - try logging in instead" });
    }

    const { user, tenant } = await createTenantWithOwner({
      companyName: body.companyName,
      name: claims.name,
      email: claims.email,
      passwordHash: null,
    });
    const token = signSession({ userId: user.id, tenantId: tenant.id, role: user.role });
    return reply.code(201).send({ token, tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug } });
  });

  // Unauthenticated - the invited person has no session yet. Identity and
  // authorization both come from the signed invite token (see
  // modules/users/usersService.ts), the same pattern as the Calendar OAuth
  // callback's signed `state`.
  app.post("/auth/accept-invite", async (req, reply) => {
    const body = AcceptInviteBody.parse(req.body);
    const claims = verifyInviteToken(body.token);
    const passwordHash = await hashPassword(body.password);

    const user = await withTenant(claims.tenantId, async (db) => {
      const existing = await db.user.findUnique({
        where: { tenantId_email: { tenantId: claims.tenantId, email: claims.email } },
      });
      if (existing) {
        throw new Error("This invite has already been accepted");
      }
      const created = await db.user.create({
        data: {
          tenantId: claims.tenantId,
          email: claims.email,
          name: claims.name,
          role: claims.role,
          passwordHash,
        },
      });
      await recordAudit(db, {
        tenantId: claims.tenantId,
        actorType: "USER",
        actorId: created.id,
        action: "user.accept_invite",
      });
      return created;
    });

    const token = signSession({ userId: user.id, tenantId: user.tenantId, role: user.role });
    return reply.code(201).send({ token });
  });

  // The client never decodes the JWT itself - this is the one place it learns
  // who's logged in (name, role, tenant) to drive the nav shell and role gates.
  app.get("/auth/me", async (req) => {
    const session = requireSession(req);
    const [user, tenant] = await Promise.all([
      withTenant(session.tenantId, (db) =>
        db.user.findUniqueOrThrow({
          where: { id: session.userId },
          include: { permissionSet: true, teamMemberships: { include: { team: true } } },
        }),
      ),
      prisma.tenant.findUniqueOrThrow({ where: { id: session.tenantId } }),
    ]);
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      // Per-user email signature (added 2026-12-15) - fetched here so
      // Profile.tsx can prefill it without a separate endpoint, same as
      // every other self-service settings field already in this shape.
      emailSignature: user.emailSignature,
      tenantId: tenant.id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      // The frontend only ever checks capabilities.includes(...) - it never
      // needs to know permission sets exist at all. See
      // apps/api/src/lib/roles.ts -> capabilitiesFor.
      capabilities: capabilitiesFor(user),
      permissionSetId: user.permissionSetId,
      permissionSetName: user.permissionSet?.name ?? null,
      teams: user.teamMemberships.map((m) => ({ id: m.team.id, name: m.team.name })),
    };
  });
}
