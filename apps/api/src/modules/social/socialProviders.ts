import { env } from "@nova/config";
import type { OAuthProviderConfig } from "../../lib/externalOAuth.js";
import type { SocialPlatform } from "@prisma/client";

/** Same "public stable endpoints, missing app credentials" scaffold
 * boundary as adProviders.ts. Deliberately separate app registrations
 * from the ad-platform integrations even where the underlying provider
 * is the same company (Facebook/LinkedIn) - different scopes, different
 * review process, a tenant may want one without the other. */
export const SOCIAL_PROVIDERS: Record<SocialPlatform, OAuthProviderConfig> = {
  FACEBOOK: {
    key: "facebook_social",
    authUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    scope: "pages_manage_posts,pages_read_engagement",
    clientId: env.facebookSocial.clientId,
    clientSecret: env.facebookSocial.clientSecret,
  },
  LINKEDIN: {
    key: "linkedin_social",
    authUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    scope: "w_member_social",
    clientId: env.linkedinSocial.clientId,
    clientSecret: env.linkedinSocial.clientSecret,
  },
  TWITTER: {
    key: "twitter_social",
    authUrl: "https://twitter.com/i/oauth2/authorize",
    tokenUrl: "https://api.twitter.com/2/oauth2/token",
    scope: "tweet.read tweet.write users.read offline.access",
    clientId: env.twitter.clientId,
    clientSecret: env.twitter.clientSecret,
    extraAuthParams: { code_challenge: "challenge", code_challenge_method: "plain" }, // Twitter requires PKCE; a real client needs a per-request random code_verifier - placeholder pending real credentials to build/test against
  },
};
