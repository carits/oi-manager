ALTER TABLE "OrganizationBranding" ADD COLUMN "bannerFileId" INTEGER;
ALTER TABLE "OrganizationBranding" ADD COLUMN "displayMode" TEXT NOT NULL DEFAULT 'logo';
CREATE INDEX "OrganizationBranding_bannerFileId_idx" ON "OrganizationBranding"("bannerFileId");
ALTER TABLE "OrganizationBranding" ADD CONSTRAINT "OrganizationBranding_bannerFileId_fkey" FOREIGN KEY ("bannerFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
