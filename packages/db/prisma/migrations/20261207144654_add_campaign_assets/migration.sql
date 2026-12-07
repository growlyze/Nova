-- AlterTable
ALTER TABLE "BlogPost" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "EmailBlast" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "LandingPage" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "LeadForm" ADD COLUMN     "campaignId" TEXT;

-- AlterTable
ALTER TABLE "SocialPost" ADD COLUMN     "campaignId" TEXT;

-- CreateIndex
CREATE INDEX "BlogPost_tenantId_campaignId_idx" ON "BlogPost"("tenantId", "campaignId");

-- CreateIndex
CREATE INDEX "EmailBlast_tenantId_campaignId_idx" ON "EmailBlast"("tenantId", "campaignId");

-- CreateIndex
CREATE INDEX "LandingPage_tenantId_campaignId_idx" ON "LandingPage"("tenantId", "campaignId");

-- CreateIndex
CREATE INDEX "LeadForm_tenantId_campaignId_idx" ON "LeadForm"("tenantId", "campaignId");

-- CreateIndex
CREATE INDEX "SocialPost_tenantId_campaignId_idx" ON "SocialPost"("tenantId", "campaignId");
