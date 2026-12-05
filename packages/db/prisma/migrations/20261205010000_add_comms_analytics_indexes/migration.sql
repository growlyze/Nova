-- CreateIndex
CREATE INDEX "CallActivity_tenantId_createdAt_idx" ON "CallActivity"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "SmsMessage_tenantId_createdAt_idx" ON "SmsMessage"("tenantId", "createdAt");
