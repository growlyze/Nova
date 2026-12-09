-- AlterTable
ALTER TABLE "WorkflowAction" ADD COLUMN     "branchArmId" TEXT;

-- AlterTable
ALTER TABLE "WorkflowRun" ADD COLUMN     "resolvedBranchArmIds" JSONB NOT NULL DEFAULT '[]';
