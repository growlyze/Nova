-- CreateTable
CREATE TABLE "ConversationRoutingRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "teamId" TEXT,
    "userIds" TEXT[],
    "strategy" TEXT NOT NULL DEFAULT 'round_robin',
    "lastAssignedIndex" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationRoutingRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConversationRoutingRule_tenantId_key" ON "ConversationRoutingRule"("tenantId");

-- AddForeignKey
ALTER TABLE "ConversationRoutingRule" ADD CONSTRAINT "ConversationRoutingRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationRoutingRule" ADD CONSTRAINT "ConversationRoutingRule_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
