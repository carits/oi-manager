ALTER TABLE "DataProductPrice"
  ADD COLUMN "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "supersededAt" TIMESTAMP(3);

UPDATE "DataProductPrice" SET "validFrom" = "createdAt" WHERE "validFrom" IS NULL OR "validFrom" > "createdAt";

DROP INDEX IF EXISTS "DataProductPrice_dataProductId_licenseType_key";
ALTER TABLE "DataProductPrice"
  ADD CONSTRAINT "DataProductPrice_dataProductId_licenseType_pricingVersion_key"
  UNIQUE ("dataProductId", "licenseType", "pricingVersion");

CREATE UNIQUE INDEX "DataProductPrice_active_dataProductId_licenseType_key"
  ON "DataProductPrice" ("dataProductId", "licenseType")
  WHERE "supersededAt" IS NULL;

CREATE INDEX "DataProductPrice_dataProductId_licenseType_supersededAt_idx"
  ON "DataProductPrice" ("dataProductId", "licenseType", "supersededAt");
