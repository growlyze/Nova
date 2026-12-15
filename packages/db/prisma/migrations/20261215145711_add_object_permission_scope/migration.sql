-- CreateEnum
CREATE TYPE "ObjectActionScope" AS ENUM ('NONE', 'OWN', 'TEAM', 'ALL');

-- AlterTable: add the new scope columns alongside the old booleans first,
-- so existing rows can be backfilled before the booleans are dropped.
ALTER TABLE "ObjectPermission" ADD COLUMN     "editScope" "ObjectActionScope" NOT NULL DEFAULT 'ALL';
ALTER TABLE "ObjectPermission" ADD COLUMN     "deleteScope" "ObjectActionScope" NOT NULL DEFAULT 'ALL';

-- Backfill: true -> ALL (unchanged behavior), false -> NONE (unchanged
-- behavior) - exactly preserves every existing row's enforcement.
UPDATE "ObjectPermission" SET "editScope" = CASE WHEN "canEdit" THEN 'ALL' ELSE 'NONE' END::"ObjectActionScope";
UPDATE "ObjectPermission" SET "deleteScope" = CASE WHEN "canDelete" THEN 'ALL' ELSE 'NONE' END::"ObjectActionScope";

-- AlterTable: drop the now-superseded booleans
ALTER TABLE "ObjectPermission" DROP COLUMN "canEdit";
ALTER TABLE "ObjectPermission" DROP COLUMN "canDelete";
