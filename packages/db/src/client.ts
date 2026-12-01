import { PrismaClient, type Prisma } from "@prisma/client";
import { env } from "@nova/config";

if (!env.appDatabaseUrl) {
  throw new Error(
    "APP_DATABASE_URL is not set. The running app must connect as a " +
      "non-superuser role (see packages/db/sql/create-app-role.sql) - " +
      "DATABASE_URL is reserved for migrations and must never be used here, " +
      "since that role bypasses row-level security entirely.",
  );
}

export const prisma = new PrismaClient({
  datasources: { db: { url: env.appDatabaseUrl } },
});

export type TenantDb = Prisma.TransactionClient;

/**
 * Runs `fn` inside a transaction with `app.tenant_id` set for the duration of
 * that transaction, so Postgres row-level security (see
 * packages/db/sql/enable-rls.sql) scopes every query to this tenant - even if
 * application code forgets a `where: { tenantId }` clause. This is the
 * enforcement boundary, not the `where` clauses themselves.
 *
 * Every API request handler must go through this; never query `prisma`
 * directly for tenant-scoped tables.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (db: TenantDb) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `SELECT set_config('app.tenant_id', $1, true)`,
      tenantId,
    );
    return fn(tx);
  });
}

export * from "@prisma/client";
