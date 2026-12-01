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

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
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
