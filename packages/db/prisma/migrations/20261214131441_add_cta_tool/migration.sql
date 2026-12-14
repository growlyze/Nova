-- CreateTable
CREATE TABLE "CallToAction" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "buttonText" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallToAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CtaEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ctaId" TEXT NOT NULL,
    "isClick" BOOLEAN NOT NULL DEFAULT false,
    "referrer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CtaEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CallToAction_tenantId_idx" ON "CallToAction"("tenantId");

-- CreateIndex
CREATE INDEX "CtaEvent_tenantId_ctaId_idx" ON "CtaEvent"("tenantId", "ctaId");

-- AddForeignKey
ALTER TABLE "CallToAction" ADD CONSTRAINT "CallToAction_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CtaEvent" ADD CONSTRAINT "CtaEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CtaEvent" ADD CONSTRAINT "CtaEvent_ctaId_fkey" FOREIGN KEY ("ctaId") REFERENCES "CallToAction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
