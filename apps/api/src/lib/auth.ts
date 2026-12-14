import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "@nova/config";

export interface SessionClaims {
  userId: string;
  tenantId: string;
  role: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

/** `hash: null` is a "Sign up with Google" account that's never set a
 * traditional password (see docs/ARCHITECTURE.md -> "Sign in/up with
 * Google") - always fails rather than throwing, so every caller (password
 * login, changeOwnPassword) gets a clean "no" instead of having to special-
 * case null itself. */
export async function verifyPassword(
  password: string,
  hash: string | null,
): Promise<boolean> {
  if (!hash) return false;
  return bcrypt.compare(password, hash);
}

export function signSession(claims: SessionClaims): string {
  if (!env.jwtSecret) {
    throw new Error("JWT_SECRET is not set");
  }
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "7d" });
}

export function verifySession(token: string): SessionClaims {
  if (!env.jwtSecret) {
    throw new Error("JWT_SECRET is not set");
  }
  return jwt.verify(token, env.jwtSecret) as SessionClaims;
}

export type GoogleAuthIntent = "login" | "signup";

interface GoogleAuthStateClaims {
  intent: GoogleAuthIntent;
  purpose: "google_auth";
}

/** CSRF-protection state param for "Sign in/up with Google" (see
 * docs/ARCHITECTURE.md -> "Sign in/up with Google") - there's no
 * tenantId/userId yet at this point (that's the whole point of signing
 * in), unlike externalOAuth.ts's createConnectState/verifyConnectState,
 * so this is its own minimal signed token rather than reusing that one. */
export function createGoogleAuthState(intent: GoogleAuthIntent): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: GoogleAuthStateClaims = { intent, purpose: "google_auth" };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "10m" });
}

export function verifyGoogleAuthState(state: string): { intent: GoogleAuthIntent } {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(state, env.jwtSecret) as GoogleAuthStateClaims;
  if (claims.purpose !== "google_auth") throw new Error("invalid Google auth state");
  return { intent: claims.intent };
}

export interface PendingGoogleSignup {
  email: string;
  name: string;
}

interface PendingGoogleSignupClaims extends PendingGoogleSignup {
  purpose: "google_pending_signup";
}

/** Issued by GET /auth/google/callback when a verified Google identity has
 * no matching Nova user yet and intent was "signup" - a Nova tenant needs
 * a company name Google never provides, so account creation is deferred
 * to POST /auth/google/complete-signup rather than happening in the
 * callback itself. Short-lived: the whole point is to bridge one redirect
 * back to the web app and one follow-up form submit, not to be a durable
 * credential. */
export function createPendingGoogleSignupToken(params: PendingGoogleSignup): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: PendingGoogleSignupClaims = { ...params, purpose: "google_pending_signup" };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "15m" });
}

export function verifyPendingGoogleSignupToken(token: string): PendingGoogleSignup {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(token, env.jwtSecret) as PendingGoogleSignupClaims;
  if (claims.purpose !== "google_pending_signup") throw new Error("invalid pending Google signup token");
  return { email: claims.email, name: claims.name };
}
