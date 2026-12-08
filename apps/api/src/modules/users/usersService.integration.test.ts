import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { inviteUser, UserAlreadyExistsError, verifyInviteToken } from "./usersService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("inviteUser", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("succeeds and returns a usable accept link even when the invite email can't be delivered (e.g. SMTP not configured) - added 2026-12-08 so a delivery failure can never fully block inviting a teammate", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, (db) =>
      inviteUser(db, {
        tenantId,
        tenantName: "Test Co",
        email: "newteammate@example.com",
        name: "New Teammate",
        role: "member",
        actorId: "test-actor",
      }),
    );

    expect(result.ok).toBe(true);
    // SMTP isn't configured in this test environment, so delivery
    // legitimately fails here - the point of this test is that it fails
    // SAFE (still returns a working link) rather than throwing.
    expect(result.emailSent).toBe(false);
    expect(result.acceptUrl).toContain("/accept-invite?token=");

    const token = new URL(result.acceptUrl).searchParams.get("token");
    const claims = verifyInviteToken(token!);
    expect(claims).toMatchObject({ tenantId, email: "newteammate@example.com", role: "member" });
  });

  it("rejects an invite to an email that's already a member of the tenant", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, (db) =>
      inviteUser(db, {
        tenantId,
        tenantName: "Test Co",
        email: "dup@example.com",
        name: "Dup",
        role: "member",
        actorId: "test-actor",
      }),
    );
    // inviteUser doesn't create a User row itself (that only happens on
    // accept), so simulate "already a member" the same way accept-invite
    // would have left things - create the User row directly.
    await withTenant(tenantId, (db) =>
      db.user.create({
        data: { tenantId, email: "dup@example.com", name: "Dup", role: "member", passwordHash: "x" },
      }),
    );

    await withTenant(tenantId, (db) =>
      expect(
        inviteUser(db, {
          tenantId,
          tenantName: "Test Co",
          email: "dup@example.com",
          name: "Dup",
          role: "member",
          actorId: "test-actor",
        }),
      ).rejects.toThrow(UserAlreadyExistsError),
    );
  });
});
