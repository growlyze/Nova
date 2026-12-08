-- AlterTable
ALTER TABLE "EmailBlast" ADD COLUMN     "finalizeAt" TIMESTAMP(3),
ADD COLUMN     "subjectB" TEXT,
ADD COLUMN     "testDurationHours" INTEGER,
ADD COLUMN     "testPercent" INTEGER,
ADD COLUMN     "testSentAt" TIMESTAMP(3),
ADD COLUMN     "winnerMetric" TEXT,
ADD COLUMN     "winningVariant" TEXT;

-- AlterTable
ALTER TABLE "EmailSendLog" ADD COLUMN     "blastId" TEXT,
ADD COLUMN     "variant" TEXT;

-- CreateIndex
CREATE INDEX "EmailSendLog_tenantId_blastId_idx" ON "EmailSendLog"("tenantId", "blastId");
