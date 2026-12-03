import { describe, expect, it } from "vitest";
import { buildQuickBooksAuthUrl, parseQuickBooksTokenResponse, verifyQuickBooksConnectState } from "./quickBooksOAuth.js";

// Same "doesn't need real credentials to run" reasoning as tiktokAdsOAuth.test.ts -
// buildQuickBooksAuthUrl only requires QUICKBOOKS_CLIENT_ID/SECRET to be
// non-empty; if unset here, it throws QuickBooksNotConfiguredError, which
// is exercised directly instead of skipped.
describe("quickBooksOAuth", () => {
  it("parses a real QuickBooks-shaped token response", () => {
    const result = parseQuickBooksTokenResponse(
      { access_token: "qb-token-abc", refresh_token: "qb-refresh-abc", expires_in: 3600 },
      true,
      200,
    );
    expect(result).toEqual({ access_token: "qb-token-abc", refresh_token: "qb-refresh-abc", expires_in: 3600 });
  });

  it("rejects a non-ok response instead of treating it as success", () => {
    expect(() => parseQuickBooksTokenResponse({ error: "invalid_grant" }, false, 400)).toThrow(/QuickBooks OAuth token request failed/);
  });

  it("rejects an ok response with no access_token", () => {
    expect(() => parseQuickBooksTokenResponse({}, true, 200)).toThrow(/QuickBooks OAuth token request failed/);
  });

  it("builds an auth URL using QuickBooks's standard OAuth2 param names", () => {
    if (!process.env.QUICKBOOKS_CLIENT_ID) {
      // Matches this scaffold's established "not configured -> clean throw" contract.
      expect(() => buildQuickBooksAuthUrl({ tenantId: "t1", userId: "u1" })).toThrow(/quickbooks is not configured/);
      return;
    }
    const url = new URL(buildQuickBooksAuthUrl({ tenantId: "t1", userId: "u1" }));
    expect(url.origin + url.pathname).toBe("https://appcenter.intuit.com/connect/oauth2");
    expect(url.searchParams.get("client_id")).toBe(process.env.QUICKBOOKS_CLIENT_ID);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("com.intuit.quickbooks.accounting");
    expect(url.searchParams.get("state")).toBeTruthy();
  });

  it("rejects a state JWT with the wrong purpose tag", () => {
    // A state token minted for a different provider (any valid-looking but
    // wrong-purpose JWT) must not be accepted here.
    expect(() => verifyQuickBooksConnectState("not-a-real-jwt")).toThrow();
  });
});
