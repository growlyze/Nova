import { describe, expect, it } from "vitest";
import {
  createGoogleAuthState,
  createPendingGoogleSignupToken,
  verifyGoogleAuthState,
  verifyPassword,
  verifyPendingGoogleSignupToken,
} from "./auth.js";

describe('"Sign in/up with Google" helpers (added 2026-12-14, see docs/ARCHITECTURE.md -> "Sign in/up with Google")', () => {
  it("round-trips a Google auth state's intent", () => {
    expect(verifyGoogleAuthState(createGoogleAuthState("login"))).toEqual({ intent: "login" });
    expect(verifyGoogleAuthState(createGoogleAuthState("signup"))).toEqual({ intent: "signup" });
  });

  it("rejects a state signed for a different purpose (e.g. a session token)", () => {
    expect(() => verifyGoogleAuthState(createPendingGoogleSignupToken({ email: "a@example.com", name: "A" }))).toThrow();
  });

  it("round-trips a pending Google signup's email/name", () => {
    const token = createPendingGoogleSignupToken({ email: "jane@example.com", name: "Jane Doe" });
    expect(verifyPendingGoogleSignupToken(token)).toEqual({ email: "jane@example.com", name: "Jane Doe" });
  });

  it("rejects a pending-signup token presented as a Google auth state, and vice versa", () => {
    const pending = createPendingGoogleSignupToken({ email: "jane@example.com", name: "Jane Doe" });
    expect(() => verifyGoogleAuthState(pending)).toThrow();
    const state = createGoogleAuthState("login");
    expect(() => verifyPendingGoogleSignupToken(state)).toThrow();
  });

  it("verifyPassword returns false (not a throw) for a null hash - a Google-only account", async () => {
    await expect(verifyPassword("anything", null)).resolves.toBe(false);
  });
});
