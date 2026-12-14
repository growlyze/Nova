/**
 * Single source of truth for product branding.
 *
 * This is a temporary codename. To rebrand for launch: change APP_NAME in .env
 * (and the fallback below), swap the logo in apps/web/src/assets, and redeploy.
 * Nothing else in the codebase should hardcode the product name - always import
 * `brand` from here instead of writing the name as a string literal.
 */
export const brand = {
  name: process.env.APP_NAME ?? "Nova",
  url: process.env.APP_URL ?? "http://localhost:5173",
} as const;

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProd: process.env.NODE_ENV === "production",
  apiPort: Number(process.env.API_PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "",
  // The connection the running app (and tests) actually use - a role without
  // BYPASSRLS. DATABASE_URL (above) is for `prisma migrate`/`generate` only,
  // which need DDL privileges; see packages/db/sql/create-app-role.sql for why
  // these must be different roles. Deliberately NOT falling back to
  // DATABASE_URL: that fallback is exactly how row-level security went
  // silently unenforced before - a missing var must fail loudly instead.
  appDatabaseUrl: process.env.APP_DATABASE_URL ?? "",
  jwtSecret: process.env.JWT_SECRET ?? "",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  // Used to encrypt stored Google OAuth tokens at rest (see
  // apps/api/src/lib/crypto.ts) - a 32-byte key, base64-encoded. Generate
  // with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
  encryptionKey: process.env.ENCRYPTION_KEY ?? "",
  googleCalendar: {
    clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET ?? "",
  },
  // "Sign in/up with Google" (added 2026-12-14) - a separate Google Cloud
  // OAuth client from googleCalendar above (different scopes/redirect URI,
  // and this one is live on every tenant's own login/signup page rather
  // than an opt-in per-tenant integration). Same credential-boundary
  // scaffold as every other provider below: empty by default, cleanly
  // rejected (not a crash) until real credentials are supplied. See
  // apps/api/src/lib/googleAuthClient.ts and docs/ARCHITECTURE.md -> "Sign
  // in/up with Google".
  googleAuth: {
    clientId: process.env.GOOGLE_AUTH_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_AUTH_CLIENT_SECRET ?? "",
  },
  // Ad platform + social scheduling integrations (added 2026-12-01) -
  // scaffolded to the credential boundary, same as googleCalendar above:
  // one app-level OAuth app per platform (registered once, shared across
  // every tenant that connects their own ad/social account through it).
  // Empty by default; connecting is cleanly rejected (not a crash) until
  // real credentials are supplied. See docs/ARCHITECTURE.md -> "Ad
  // platform integrations (scaffolded)" / "Social media scheduling
  // (scaffolded)".
  googleAds: { clientId: process.env.GOOGLE_ADS_CLIENT_ID ?? "", clientSecret: process.env.GOOGLE_ADS_CLIENT_SECRET ?? "" },
  facebookAds: { clientId: process.env.FACEBOOK_ADS_CLIENT_ID ?? "", clientSecret: process.env.FACEBOOK_ADS_CLIENT_SECRET ?? "" },
  linkedinAds: { clientId: process.env.LINKEDIN_ADS_CLIENT_ID ?? "", clientSecret: process.env.LINKEDIN_ADS_CLIENT_SECRET ?? "" },
  // TikTok's own docs call these "App ID"/"App Secret" - kept as
  // clientId/clientSecret here for naming consistency with the other
  // three providers (see modules/ads/tiktokAdsOAuth.ts).
  tiktokAds: { clientId: process.env.TIKTOK_ADS_CLIENT_ID ?? "", clientSecret: process.env.TIKTOK_ADS_CLIENT_SECRET ?? "" },
  // QuickBooks (Intuit) accounting connector (added 2026-12-04) - same
  // credential-boundary scaffold as the ad platforms above. See
  // modules/accounting/quickBooksOAuth.ts and docs/ARCHITECTURE.md ->
  // "QuickBooks accounting connector (scaffolded)".
  quickBooks: { clientId: process.env.QUICKBOOKS_CLIENT_ID ?? "", clientSecret: process.env.QUICKBOOKS_CLIENT_SECRET ?? "" },
  facebookSocial: { clientId: process.env.FACEBOOK_SOCIAL_CLIENT_ID ?? "", clientSecret: process.env.FACEBOOK_SOCIAL_CLIENT_SECRET ?? "" },
  linkedinSocial: { clientId: process.env.LINKEDIN_SOCIAL_CLIENT_ID ?? "", clientSecret: process.env.LINKEDIN_SOCIAL_CLIENT_SECRET ?? "" },
  twitter: { clientId: process.env.TWITTER_CLIENT_ID ?? "", clientSecret: process.env.TWITTER_CLIENT_SECRET ?? "" },
  // Real SaaS billing - Growlyze charges tenants via Stripe. See
  // apps/api/src/modules/billing/ and docs/ARCHITECTURE.md -> "Billing".
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY ?? "",
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
    priceId: process.env.STRIPE_PRICE_ID ?? "",
  },
  // One master Twilio account, held by whoever runs this deployment (same
  // tier as stripe above) - NOT a per-tenant credential. A tenant enabling
  // calling never sees or provides any Twilio credential at all; see
  // callingService.ts's connectTwilio for the Subaccount auto-provisioning
  // this backs, and docs/ARCHITECTURE.md -> "Calling mini-app" for why this
  // replaced the original "tenant pastes their own Account SID/token" design.
  twilio: {
    masterAccountSid: process.env.TWILIO_MASTER_ACCOUNT_SID ?? "",
    masterAuthToken: process.env.TWILIO_MASTER_AUTH_TOKEN ?? "",
  },
  // One platform-level object storage bucket (same tier as stripe/twilio
  // above) - every tenant's uploaded sales documents/videos land here,
  // isolated by a `tenantId/` key prefix, never a per-tenant bucket (same
  // reasoning as HubSpot storing every customer's files on HubSpot's own
  // infrastructure, not the customer's). `endpoint` is only needed for an
  // S3-COMPATIBLE provider that isn't AWS itself (Cloudflare R2, Backblaze
  // B2, MinIO, DigitalOcean Spaces, ...) - leave blank for real AWS S3.
  // `publicUrlBase` is the URL prefix a stored key is served from (a CDN
  // domain, a public bucket URL, or an R2/Spaces public endpoint) - see
  // apps/api/src/lib/objectStorage.ts.
  objectStorage: {
    endpoint: process.env.S3_ENDPOINT ?? "",
    region: process.env.S3_REGION ?? "auto",
    accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
    bucket: process.env.S3_BUCKET ?? "",
    publicUrlBase: process.env.S3_PUBLIC_URL_BASE ?? "",
  },
  smtp: {
    host: process.env.SMTP_HOST ?? "",
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USER ?? "",
    pass: process.env.SMTP_PASS ?? "",
    fromAddress: process.env.SMTP_FROM ?? "",
  },
  // Extra origins (besides brand.url) allowed to make browser-based
  // cross-origin requests with a private app token - e.g. a tenant's own
  // website calling the API directly from client-side JS. Comma-separated;
  // empty by default, since the app's own frontend is always same-origin
  // through the dev proxy / prod nginx and never needs this. See
  // apps/api/src/server.ts and docs/ARCHITECTURE.md -> "Security model".
  corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
} as const;
