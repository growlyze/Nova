-- CreateTable
CREATE TABLE "SlaRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "objectTypeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "conditionProperty" TEXT NOT NULL,
    "conditionOperator" TEXT NOT NULL,
    "conditionValue" TEXT,
    "thresholdHours" INTEGER NOT NULL,
    "actionProperty" TEXT NOT NULL,
    "actionValue" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SlaRule_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "SlaRule" ADD CONSTRAINT "SlaRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlaRule" ADD CONSTRAINT "SlaRule_objectTypeId_fkey" FOREIGN KEY ("objectTypeId") REFERENCES "ObjectTypeDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
