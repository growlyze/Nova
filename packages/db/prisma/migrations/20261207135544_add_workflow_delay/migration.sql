-- AlterEnum
ALTER TYPE "WorkflowRunStatus" ADD VALUE 'WAITING';

-- AlterTable
ALTER TABLE "WorkflowRun" ADD COLUMN     "resumeActionOrder" INTEGER,
ADD COLUMN     "resumeAt" TIMESTAMP(3),
ADD COLUMN     "resumeDepth" INTEGER;

-- CreateIndex
CREATE INDEX "WorkflowRun_tenantId_status_resumeAt_idx" ON "WorkflowRun"("tenantId", "status", "resumeAt");
