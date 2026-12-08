-- AlterEnum
ALTER TYPE "WorkflowRunStatus" ADD VALUE 'GOAL_MET';

-- AlterTable
ALTER TABLE "WorkflowDefinition" ADD COLUMN     "allowReenrollment" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "goalCondition" JSONB;
