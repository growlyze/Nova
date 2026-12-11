-- CreateEnum
CREATE TYPE "SequenceStepType" AS ENUM ('EMAIL', 'TASK');

-- AlterTable
ALTER TABLE "EmailSequenceEnrollment" ADD COLUMN     "pendingTaskRecordId" TEXT;

-- AlterTable
ALTER TABLE "EmailSequenceStep" ADD COLUMN     "pauseUntilDone" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stepType" "SequenceStepType" NOT NULL DEFAULT 'EMAIL',
ADD COLUMN     "taskSubject" TEXT,
ADD COLUMN     "taskType" TEXT,
ALTER COLUMN "subject" DROP NOT NULL,
ALTER COLUMN "body" DROP NOT NULL;
