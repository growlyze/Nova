-- AlterTable
ALTER TABLE "Dashboard" ADD COLUMN     "digestFrequency" TEXT,
ADD COLUMN     "digestRecipientUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "lastDigestSentAt" TIMESTAMP(3);
