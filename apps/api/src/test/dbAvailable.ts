import { prisma } from "@nova/db";

let cached: boolean | null = null;

/**
 * Integration tests use this to skip themselves (via `describe.skipIf`)
 * rather than fail outright when no Postgres is reachable - see
 * docs/CHANGELOG.md on why this environment doesn't have one yet. Once
 * Docker/Postgres is up, these same tests start actually running.
 */
export async function isDbAvailable(): Promise<boolean> {
  if (cached !== null) return cached;
  try {
    await prisma.$queryRaw`SELECT 1`;
    cached = true;
  } catch {
    cached = false;
  }
  return cached;
}
