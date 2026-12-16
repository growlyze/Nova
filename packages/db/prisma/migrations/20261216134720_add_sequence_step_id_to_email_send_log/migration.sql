-- AlterTable
ALTER TABLE "EmailSendLog" ADD COLUMN     "sequenceStepId" TEXT;

-- CreateIndex
CREATE INDEX "EmailSendLog_tenantId_sequenceId_idx" ON "EmailSendLog"("tenantId", "sequenceId");
