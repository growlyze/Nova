import { describe, expect, it } from "vitest";
import { buildTikTokAuthUrl, parseTikTokTokenResponse } from "./tiktokAdsOAuth.js";

// These tests don't need real TikTok credentials to be set - env.jwtSecret
// is set in .env for local/CI, and buildTikTokAuthUrl only requires
// TIKTOK_ADS_CLIENT_ID/SECRET to be non-empty, which the root .env.example
// convention satisfies via a real .env in dev/CI. If TIKTOK_ADS_CLIENT_ID
// is unset here, buildTikTokAuthUrl throws TikTokAdsNotConfiguredError -
// that's exercised directly instead of skipped.
describe("tiktokAdsOAuth", () => {
  it("parses a real TikTok-shaped token response (wrapped under data, access_token only)", () => {
    const result = parseTikTokTokenResponse({
      code: 0,
      message: "OK",
      data: { access_token: "tiktok-token-abc", advertiser_ids: ["123"] },
    });
    expect(result).toEqual({ access_token: "tiktok-token-abc" });
  });

  it("rejects a non-zero `code` response instead of treating it as success", () => {
    expect(() => parseTikTokTokenResponse({ code: 40001, message: "invalid auth_code" })).toThrow(/TikTok OAuth token request failed/);
  });

  it("rejects a response with a zero code but no access_token", () => {
    expect(() => parseTikTokTokenResponse({ code: 0, message: "OK", data: {} })).toThrow(/TikTok OAuth token request failed/);
  });

  it("builds an auth URL using TikTok's own param names (app_id, no client_id/scope)", () => {
    if (!process.env.TIKTOK_ADS_CLIENT_ID) {
      // Matches this scaffold's established "not configured -> clean throw" contract.
      expect(() => buildTikTokAuthUrl({ tenantId: "t1", userId: "u1" })).toThrow(/tiktok_ads is not configured/);
      return;
    }
    const url = new URL(buildTikTokAuthUrl({ tenantId: "t1", userId: "u1" }));
    expect(url.origin + url.pathname).toBe("https://business-api.tiktok.com/portal/auth");
    expect(url.searchParams.get("app_id")).toBe(process.env.TIKTOK_ADS_CLIENT_ID);
    expect(url.searchParams.has("client_id")).toBe(false);
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.searchParams.get("state")).toBeTruthy();
  });
});
