-- AlterEnum
ALTER TYPE "ConversationSenderType" ADD VALUE 'BOT';

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "botActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "chatflowId" TEXT,
ADD COLUMN     "currentChatflowNodeId" TEXT;

-- CreateTable
CREATE TABLE "Chatflow" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "startNodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Chatflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatflowNode" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "chatflowId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatflowNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatflowOption" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "nextNodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatflowOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Chatflow_tenantId_isActive_idx" ON "Chatflow"("tenantId", "isActive");

-- CreateIndex
CREATE INDEX "ChatflowNode_tenantId_chatflowId_idx" ON "ChatflowNode"("tenantId", "chatflowId");

-- CreateIndex
CREATE INDEX "ChatflowOption_tenantId_nodeId_idx" ON "ChatflowOption"("tenantId", "nodeId");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_chatflowId_fkey" FOREIGN KEY ("chatflowId") REFERENCES "Chatflow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chatflow" ADD CONSTRAINT "Chatflow_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatflowNode" ADD CONSTRAINT "ChatflowNode_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatflowNode" ADD CONSTRAINT "ChatflowNode_chatflowId_fkey" FOREIGN KEY ("chatflowId") REFERENCES "Chatflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatflowOption" ADD CONSTRAINT "ChatflowOption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatflowOption" ADD CONSTRAINT "ChatflowOption_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "ChatflowNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
