-- AlterTable
ALTER TABLE "EmailBlast" ADD COLUMN     "excludeListId" TEXT;

-- AddForeignKey
ALTER TABLE "EmailBlast" ADD CONSTRAINT "EmailBlast_excludeListId_fkey" FOREIGN KEY ("excludeListId") REFERENCES "List"("id") ON DELETE SET NULL ON UPDATE CASCADE;
