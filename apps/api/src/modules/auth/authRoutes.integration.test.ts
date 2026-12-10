import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { hashPassword, verifySession } from "../../lib/auth.js";
import { buildServer } from "../../server.js";

const dbAvailable = await isDbAvailable();

/**
 * Regression coverage for a severe bug found live-testing (2026-12-10):
 * POST /auth/login rejected every correct email/password pair in the app,
 * unconditionally, because its user lookup ran through the plain
 * (RLS-protected) prisma client with no tenant context set - the exact
 * same chicken-and-egg problem documented in
 * packages/db/sql/bearer-lookup-functions.sql for API tokens and incoming
 * webhooks, just never caught here because nothing in this codebase had
 * previously exercised a *returning* user logging back in end-to-end (every
 * prior test/verification pass either signed up fresh or reused an
 * already-issued bearer token). See lookup_user_by_email in that file and
 * its use in authRoutes.ts.
 *
 * Builds the Fastify app once for the whole file (shared across its) -
 * standalone it's expensive enough (registers every route plugin in the
 * app) to blow past vitest's default 5s test timeout once bcrypt hashing
 * is competing with the rest of the suite's parallel workers for CPU.
 */
describe.skipIf(!dbAvailable)("POST /auth/login", () => {
  let tenantId: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("logs in an existing user with the correct email/password", async () => {
    tenantId = await createTestTenant();
    const passwordHash = await hashPassword("CorrectHorse123!");
    const user = await withTenant(tenantId, (db) =>
      db.user.create({
        data: { tenantId, email: "returning@example.com", name: "Returning User", role: "member", passwordHash },
      }),
    );

    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "returning@example.com", password: "CorrectHorse123!" },
    });

    expect(res.statusCode).toBe(200);
    const { token } = res.json() as { token: string };
    expect(token).toBeTruthy();
    const claims = verifySession(token);
    expect(claims.userId).toBe(user.id);
    expect(claims.tenantId).toBe(tenantId);
    expect(claims.role).toBe("member");
  });

  it("rejects an existing user with the wrong password", async () => {
    tenantId = await createTestTenant();
    const passwordHash = await hashPassword("CorrectHorse123!");
    await withTenant(tenantId, (db) =>
      db.user.create({
        data: { tenantId, email: "returning2@example.com", name: "Returning User", role: "member", passwordHash },
      }),
    );

    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "returning2@example.com", password: "WrongPassword!" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects an email that doesn't belong to any user", async () => {
    tenantId = ""; // no tenant created in this test - don't re-cleanup the previous test's
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "nobody@example.com", password: "WhateverPassword1" },
    });
    expect(res.statusCode).toBe(401);
  });
});
