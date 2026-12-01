import type { TenantDb } from "@nova/db";

const HISTORY_LIMIT = 20;

export async function loadRecentMessages(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<{ role: "user" | "assistant"; content: string }[]> {
  const rows = await db.assistantMessage.findMany({
    where: { tenantId, userId },
    orderBy: { createdAt: "desc" },
    take: HISTORY_LIMIT,
  });
  return rows.reverse().map((r) => ({ role: r.role as "user" | "assistant", content: r.content }));
}

export async function clearHistory(db: TenantDb, tenantId: string, userId: string): Promise<void> {
  await db.assistantMessage.deleteMany({ where: { tenantId, userId } });
}

export async function appendMessage(
  db: TenantDb,
  params: { tenantId: string; userId: string; role: "user" | "assistant"; content: string },
): Promise<void> {
  await db.assistantMessage.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      role: params.role,
      content: params.content,
    },
  });
}
