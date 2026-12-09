-- CreateEnum
CREATE TYPE "ConversationChannel" AS ENUM ('CHAT_WIDGET', 'EMAIL');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "channel" "ConversationChannel" NOT NULL DEFAULT 'CHAT_WIDGET',
ADD COLUMN     "subject" TEXT;

-- AlterTable
ALTER TABLE "ConversationMessage" ADD COLUMN     "inReplyTo" TEXT,
ADD COLUMN     "messageId" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "inboundEmailToken" TEXT;

-- CreateIndex
CREATE INDEX "ConversationMessage_tenantId_messageId_idx" ON "ConversationMessage"("tenantId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_inboundEmailToken_key" ON "Tenant"("inboundEmailToken");
