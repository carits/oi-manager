-- 组织品牌与专属入口：历史组织保留名称占位，新创建组织由业务服务强制上传头像和横向 LOGO。
CREATE TABLE "OrganizationBranding" (
    "organizationId" INTEGER NOT NULL,
    "slug" TEXT NOT NULL,
    "avatarFileId" INTEGER,
    "logoFileId" INTEGER,
    "entryEnabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrganizationBranding_pkey" PRIMARY KEY ("organizationId")
);
CREATE UNIQUE INDEX "OrganizationBranding_slug_key" ON "OrganizationBranding"("slug");
CREATE INDEX "OrganizationBranding_avatarFileId_idx" ON "OrganizationBranding"("avatarFileId");
CREATE INDEX "OrganizationBranding_logoFileId_idx" ON "OrganizationBranding"("logoFileId");
ALTER TABLE "OrganizationBranding" ADD CONSTRAINT "OrganizationBranding_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrganizationBranding" ADD CONSTRAINT "OrganizationBranding_avatarFileId_fkey"
    FOREIGN KEY ("avatarFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrganizationBranding" ADD CONSTRAINT "OrganizationBranding_logoFileId_fkey"
    FOREIGN KEY ("logoFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrganizationCreationApplication" ADD COLUMN "avatarFileId" INTEGER;
ALTER TABLE "OrganizationCreationApplication" ADD COLUMN "logoFileId" INTEGER;
CREATE INDEX "OrganizationCreationApplication_avatarFileId_idx" ON "OrganizationCreationApplication"("avatarFileId");
CREATE INDEX "OrganizationCreationApplication_logoFileId_idx" ON "OrganizationCreationApplication"("logoFileId");
ALTER TABLE "OrganizationCreationApplication" ADD CONSTRAINT "OrganizationCreationApplication_avatarFileId_fkey"
    FOREIGN KEY ("avatarFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrganizationCreationApplication" ADD CONSTRAINT "OrganizationCreationApplication_logoFileId_fkey"
    FOREIGN KEY ("logoFileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "OrganizationBranding" ("organizationId", "slug")
SELECT id, CASE WHEN type = 'school' THEN 'school-' ELSE 'organization-' END || id::text
FROM "Organization";
