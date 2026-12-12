-- AlterTable
ALTER TABLE "CrmRecord" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "CrmRecord_tenantId_deletedAt_idx" ON "CrmRecord"("tenantId", "deletedAt");
