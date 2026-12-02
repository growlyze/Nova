-- CreateTable
CREATE TABLE "LeadFormView" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "isConversion" BOOLEAN NOT NULL DEFAULT false,
    "referrer" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadFormView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeadFormView_tenantId_formId_idx" ON "LeadFormView"("tenantId", "formId");

-- AddForeignKey
ALTER TABLE "LeadFormView" ADD CONSTRAINT "LeadFormView_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadFormView" ADD CONSTRAINT "LeadFormView_formId_fkey" FOREIGN KEY ("formId") REFERENCES "LeadForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
