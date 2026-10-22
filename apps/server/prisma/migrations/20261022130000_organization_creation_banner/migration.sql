ALTER TABLE "OrganizationCreationApplication" ADD COLUMN "bannerFileId" INTEGER;
CREATE INDEX "OrganizationCreationApplication_bannerFileId_idx" ON "OrganizationCreationApplication"("bannerFileId");
ALTER TABLE "OrganizationCreationApplication" ADD CONSTRAINT "OrganizationCreationApplication_bannerFileId_fkey" FOREIGN KEY ("bannerFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
