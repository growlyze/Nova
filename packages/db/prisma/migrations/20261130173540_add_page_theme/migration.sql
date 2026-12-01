-- CreateEnum
CREATE TYPE "PageTheme" AS ENUM ('DEFAULT', 'DARK', 'BOLD', 'MINIMAL');

-- AlterTable
ALTER TABLE "LandingPage" ADD COLUMN     "theme" "PageTheme" NOT NULL DEFAULT 'DEFAULT';
