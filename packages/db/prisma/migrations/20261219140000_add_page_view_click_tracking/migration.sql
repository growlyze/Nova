-- AlterTable
ALTER TABLE "PageView" ADD COLUMN     "isClick" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "clickTarget" TEXT;
