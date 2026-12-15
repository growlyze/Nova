import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  changeOwnPassword,
  inviteUser,
  InvalidCurrentPasswordError,
  updateOwnProfile,
  UserAlreadyExistsError,
  verifyInviteToken,
} from "./usersService.js";
import { hashPassword, verifyPassword } from "../../lib/auth.js";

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

describe.skipIf(!dbAvailable)("updateOwnProfile / changeOwnPassword", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("updateOwnProfile renames the user", async () => {
    tenantId = await createTestTenant();
    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({
        data: { tenantId, email: "self@example.com", name: "Old Name", role: "member", passwordHash: "x" },
      });
      return user.id;
    });

    const updated = await withTenant(tenantId, (db) => updateOwnProfile(db, { tenantId, userId, name: "New Name" }));
    expect(updated.name).toBe("New Name");
  });

  it("updateOwnProfile sets the email signature, and a later name-only save leaves it untouched (added 2026-12-15)", async () => {
    tenantId = await createTestTenant();
    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({
        data: { tenantId, email: "sig@example.com", name: "Sig User", role: "member", passwordHash: "x" },
      });
      return user.id;
    });

    const withSignature = await withTenant(tenantId, (db) =>
      updateOwnProfile(db, { tenantId, userId, name: "Sig User", emailSignature: "Best,\nSig User" }),
    );
    expect(withSignature.emailSignature).toBe("Best,\nSig User");

    const nameOnly = await withTenant(tenantId, (db) => updateOwnProfile(db, { tenantId, userId, name: "Renamed" }));
    expect(nameOnly.emailSignature).toBe("Best,\nSig User");

    const cleared = await withTenant(tenantId, (db) =>
      updateOwnProfile(db, { tenantId, userId, name: "Renamed", emailSignature: null }),
    );
    expect(cleared.emailSignature).toBeNull();
  });

  it("changeOwnPassword rejects a wrong current password and leaves the hash untouched", async () => {
    tenantId = await createTestTenant();
    const originalHash = await hashPassword("correct-password-123");
    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({
        data: { tenantId, email: "self2@example.com", name: "Self", role: "member", passwordHash: originalHash },
      });
      return user.id;
    });

    await withTenant(tenantId, (db) =>
      expect(
        changeOwnPassword(db, { tenantId, userId, currentPassword: "wrong-password", newPassword: "brand-new-pass-1" }),
      ).rejects.toThrow(InvalidCurrentPasswordError),
    );

    const stillHasOriginal = await withTenant(tenantId, async (db) => {
      const user = await db.user.findFirstOrThrow({ where: { id: userId } });
      return verifyPassword("correct-password-123", user.passwordHash);
    });
    expect(stillHasOriginal).toBe(true);
  });

  it("changeOwnPassword updates the hash when the current password is correct", async () => {
    tenantId = await createTestTenant();
    const originalHash = await hashPassword("correct-password-123");
    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({
        data: { tenantId, email: "self3@example.com", name: "Self", role: "member", passwordHash: originalHash },
      });
      return user.id;
    });

    await withTenant(tenantId, (db) =>
      changeOwnPassword(db, { tenantId, userId, currentPassword: "correct-password-123", newPassword: "brand-new-pass-1" }),
    );

    const matchesNew = await withTenant(tenantId, async (db) => {
      const user = await db.user.findFirstOrThrow({ where: { id: userId } });
      return verifyPassword("brand-new-pass-1", user.passwordHash);
    });
    expect(matchesNew).toBe(true);
  });
});
