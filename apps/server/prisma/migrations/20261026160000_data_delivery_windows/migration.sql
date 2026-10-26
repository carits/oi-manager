-- 仅创建短期交付元数据和对象引用，不复制或改写业务数据。
CREATE TABLE "DataDeliveryWindow" (
  "id" TEXT NOT NULL,
  "entitlementId" TEXT NOT NULL,
  "actorId" INTEGER NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "retainUntil" TIMESTAMP(3) NOT NULL,
  "manifest" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DataDeliveryWindow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataDeliveryWindow_retention_check" CHECK ("retainUntil" >= "expiresAt")
);
CREATE TABLE "DataDeliveryObject" (
  "windowId" TEXT NOT NULL,
  "objectId" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "storageKey" TEXT NOT NULL,
  CONSTRAINT "DataDeliveryObject_pkey" PRIMARY KEY ("windowId", "objectId"),
  CONSTRAINT "DataDeliveryObject_size_check" CHECK ("size" >= 0)
);
CREATE INDEX "DataDeliveryWindow_actorId_expiresAt_idx" ON "DataDeliveryWindow"("actorId","expiresAt");
CREATE INDEX "DataDeliveryWindow_retainUntil_idx" ON "DataDeliveryWindow"("retainUntil");
CREATE INDEX "DataDeliveryObject_objectId_idx" ON "DataDeliveryObject"("objectId");
ALTER TABLE "DataDeliveryWindow" ADD CONSTRAINT "DataDeliveryWindow_entitlementId_fkey" FOREIGN KEY ("entitlementId") REFERENCES "DataEntitlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DataDeliveryWindow" ADD CONSTRAINT "DataDeliveryWindow_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DataDeliveryObject" ADD CONSTRAINT "DataDeliveryObject_windowId_fkey" FOREIGN KEY ("windowId") REFERENCES "DataDeliveryWindow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DataDeliveryObject" ADD CONSTRAINT "DataDeliveryObject_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TestdataObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
