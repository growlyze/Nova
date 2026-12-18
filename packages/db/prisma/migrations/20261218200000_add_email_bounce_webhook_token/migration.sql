-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "emailBounceWebhookToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_emailBounceWebhookToken_key" ON "Tenant"("emailBounceWebhookToken");
