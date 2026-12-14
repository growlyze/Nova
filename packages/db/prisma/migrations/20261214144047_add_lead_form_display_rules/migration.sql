-- AlterTable
ALTER TABLE "LeadForm" ADD COLUMN     "displayType" TEXT NOT NULL DEFAULT 'inline',
ADD COLUMN     "triggerConfig" JSONB;
