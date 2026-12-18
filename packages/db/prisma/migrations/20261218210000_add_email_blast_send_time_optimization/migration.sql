-- AlterTable
ALTER TABLE "EmailBlast" ADD COLUMN     "sendTimeOptimized" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "EmailBlastQueuedSend" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "blastId" TEXT NOT NULL,
    "recordId" TEXT,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailBlastQueuedSend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailBlastQueuedSend_tenantId_status_scheduledFor_idx" ON "EmailBlastQueuedSend"("tenantId", "status", "scheduledFor");

-- CreateIndex
CREATE INDEX "EmailBlastQueuedSend_tenantId_blastId_idx" ON "EmailBlastQueuedSend"("tenantId", "blastId");

-- AddForeignKey
ALTER TABLE "EmailBlastQueuedSend" ADD CONSTRAINT "EmailBlastQueuedSend_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailBlastQueuedSend" ADD CONSTRAINT "EmailBlastQueuedSend_blastId_fkey" FOREIGN KEY ("blastId") REFERENCES "EmailBlast"("id") ON DELETE CASCADE ON UPDATE CASCADE;
