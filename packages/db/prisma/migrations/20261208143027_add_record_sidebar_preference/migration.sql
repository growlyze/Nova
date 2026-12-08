-- CreateTable
CREATE TABLE "RecordSidebarPreference" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "objectTypeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardOrder" JSONB NOT NULL,
    "hiddenCards" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecordSidebarPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecordSidebarPreference_tenantId_userId_objectTypeId_key" ON "RecordSidebarPreference"("tenantId", "userId", "objectTypeId");

-- AddForeignKey
ALTER TABLE "RecordSidebarPreference" ADD CONSTRAINT "RecordSidebarPreference_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordSidebarPreference" ADD CONSTRAINT "RecordSidebarPreference_objectTypeId_fkey" FOREIGN KEY ("objectTypeId") REFERENCES "ObjectTypeDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

