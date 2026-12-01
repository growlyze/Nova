-- CreateTable
CREATE TABLE "PageView" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "isConversion" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageAbTest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "variantAPageId" TEXT NOT NULL,
    "variantBPageId" TEXT NOT NULL,
    "trafficSplitPercentA" INTEGER NOT NULL DEFAULT 50,
    "ctaText" TEXT NOT NULL DEFAULT 'Learn more',
    "ctaUrl" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageAbTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PageView_tenantId_pageId_idx" ON "PageView"("tenantId", "pageId");

-- CreateIndex
CREATE UNIQUE INDEX "PageAbTest_tenantId_slug_key" ON "PageAbTest"("tenantId", "slug");

-- AddForeignKey
ALTER TABLE "PageView" ADD CONSTRAINT "PageView_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageView" ADD CONSTRAINT "PageView_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "LandingPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageAbTest" ADD CONSTRAINT "PageAbTest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageAbTest" ADD CONSTRAINT "PageAbTest_variantAPageId_fkey" FOREIGN KEY ("variantAPageId") REFERENCES "LandingPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageAbTest" ADD CONSTRAINT "PageAbTest_variantBPageId_fkey" FOREIGN KEY ("variantBPageId") REFERENCES "LandingPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
