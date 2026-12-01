-- AlterTable
ALTER TABLE "CrmRecord" ADD COLUMN     "visibleTeamId" TEXT;

-- AddForeignKey
ALTER TABLE "CrmRecord" ADD CONSTRAINT "CrmRecord_visibleTeamId_fkey" FOREIGN KEY ("visibleTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
