-- AlterTable
ALTER TABLE "List" ADD COLUMN     "columns" JSONB;

-- CreateTable
CREATE TABLE "ObjectListPreference" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "objectTypeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "columns" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ObjectListPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ObjectListPreference_tenantId_userId_objectTypeId_key" ON "ObjectListPreference"("tenantId", "userId", "objectTypeId");

-- AddForeignKey
ALTER TABLE "ObjectListPreference" ADD CONSTRAINT "ObjectListPreference_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObjectListPreference" ADD CONSTRAINT "ObjectListPreference_objectTypeId_fkey" FOREIGN KEY ("objectTypeId") REFERENCES "ObjectTypeDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
