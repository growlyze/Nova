-- AlterTable
ALTER TABLE "BookingPage" ADD COLUMN     "bufferAfterMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "bufferBeforeMinutes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "minimumNoticeHours" INTEGER NOT NULL DEFAULT 0;
