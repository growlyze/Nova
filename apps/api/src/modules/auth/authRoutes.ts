import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma, withTenant } from "@nova/db";
import { hashPassword, signSession, verifyPassword } from "../../lib/auth.js";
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

export async function authRoutes(app: FastifyInstance) {
  // Anti spam-tenant-creation - looser than login since a real new customer
  // only signs up once, but still bounded.
  app.post("/auth/signup", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const body = SignupBody.parse(req.body);

    let slug = slugify(body.companyName);
    let attempt = 0;
    // retry on slug collision rather than failing the whole signup
    while (attempt < 5) {
      const existing = await prisma.tenant.findUnique({ where: { slug } });
      if (!existing) break;
      slug = `${slugify(body.companyName)}-${randomSuffix()}`;
      attempt++;
    }

    const passwordHash = await hashPassword(body.password);

    const tenant = await prisma.tenant.create({
      data: { name: body.companyName, slug },
    });

    const user = await withTenant(tenant.id, async (db) => {
      const created = await db.user.create({
        data: {
          tenantId: tenant.id,
          email: body.email,
          name: body.name,
          role: "owner",
          passwordHash,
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
      Array<{ id: string; tenant_id: string; password_hash: string; role: string }>
    >`SELECT * FROM lookup_user_by_email(${body.email})`;
    const user = rows[0];
    if (!user || !(await verifyPassword(body.password, user.password_hash))) {
      return reply.code(401).send({ error: "invalid email or password" });
    }

    const token = signSession({ userId: user.id, tenantId: user.tenant_id, role: user.role });
    return reply.send({ token });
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
