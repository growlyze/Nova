import { env } from "@nova/config";
import type { OAuthProviderConfig } from "../../lib/externalOAuth.js";
import type { AdPlatform } from "@prisma/client";

/** Public, stable, well-documented OAuth endpoints for each platform -
 * correct standard URLs, not placeholders. What's missing is the
 * CLIENT_ID/CLIENT_SECRET of a real registered developer app for each,
 * which this project doesn't have - see lib/externalOAuth.ts. TikTok Ads
 * is NOT listed here - its OAuth wire format doesn't fit this generic
 * shape (different param names, JSON body, wrapped response) and has its
 * own implementation in tiktokAdsOAuth.ts, branched on in
 * adAccountsService.ts instead. */
export const AD_PROVIDERS: Record<Exclude<AdPlatform, "TIKTOK_ADS">, OAuthProviderConfig> = {
  GOOGLE_ADS: {
    key: "google_ads",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/adwords",
    clientId: env.googleAds.clientId,
    clientSecret: env.googleAds.clientSecret,
    extraAuthParams: { access_type: "offline", prompt: "consent" },
  },
  FACEBOOK_ADS: {
    key: "facebook_ads",
    authUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    scope: "ads_management,ads_read",
    clientId: env.facebookAds.clientId,
    clientSecret: env.facebookAds.clientSecret,
  },
  LINKEDIN_ADS: {
    key: "linkedin_ads",
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    scope: "r_ads,r_ads_reporting",
    clientId: env.linkedinAds.clientId,
    clientSecret: env.linkedinAds.clientSecret,
  },
};
