import { describe, expect, it } from "vitest";
import { buildGoogleAuthUrl, GoogleAuthVerificationError, parseGoogleIdentity } from "./googleAuthClient.js";
import { createGoogleAuthState } from "./auth.js";

// Same "not configured -> clean throw" contract as tiktokAdsOAuth.test.ts/
// quickBooksOAuth.test.ts - these tests don't need a real
// GOOGLE_AUTH_CLIENT_ID to be set.
describe("googleAuthClient", () => {
  it("builds an auth URL with the standard OAuth2 params when configured, or throws cleanly when not", () => {
    if (!process.env.GOOGLE_AUTH_CLIENT_ID) {
      expect(() => buildGoogleAuthUrl(createGoogleAuthState("login"))).toThrow(/Google sign-in isn't configured/);
      return;
    }
    const url = new URL(buildGoogleAuthUrl(createGoogleAuthState("signup")));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe(process.env.GOOGLE_AUTH_CLIENT_ID);
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBeTruthy();
  });

  it("parses a verified Google identity", () => {
    const identity = parseGoogleIdentity(
      { email: "jane@example.com", email_verified: "true", name: "Jane Doe", sub: "google-sub-123", aud: "client-abc" },
      "client-abc",
    );
    expect(identity).toEqual({ email: "jane@example.com", name: "Jane Doe" });
  });

  it("falls back to the email when Google doesn't return a name", () => {
    const identity = parseGoogleIdentity(
      { email: "jane@example.com", email_verified: true, sub: "google-sub-123", aud: "client-abc" },
      "client-abc",
    );
    expect(identity.name).toBe("jane@example.com");
  });

  it("rejects an unverified email", () => {
    expect(() =>
      parseGoogleIdentity({ email: "jane@example.com", email_verified: "false", sub: "google-sub-123", aud: "client-abc" }, "client-abc"),
    ).toThrow(GoogleAuthVerificationError);
  });

  it("rejects a token minted for a different OAuth client (audience mismatch)", () => {
    expect(() =>
      parseGoogleIdentity({ email: "jane@example.com", email_verified: "true", sub: "google-sub-123", aud: "some-other-client" }, "client-abc"),
    ).toThrow(GoogleAuthVerificationError);
  });

  it("rejects a response with no email at all", () => {
    expect(() => parseGoogleIdentity({ email_verified: "true", sub: "google-sub-123", aud: "client-abc" }, "client-abc")).toThrow(
      GoogleAuthVerificationError,
    );
  });
});
