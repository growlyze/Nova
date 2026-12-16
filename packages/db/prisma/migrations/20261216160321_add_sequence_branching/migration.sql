-- AlterTable
ALTER TABLE "EmailSequenceEnrollment" ADD COLUMN     "pendingBranchCheckStepId" TEXT;

-- AlterTable
ALTER TABLE "EmailSequenceStep" ADD COLUMN     "branchAfterHours" INTEGER,
ADD COLUMN     "branchIfNotOpenedStepId" TEXT;
