-- 学校分享地址修改后，旧地址永久保留为别名，不影响既有登录、注册与邀请码链接。
CREATE TABLE "OrganizationBrandingSlugAlias" (
    "slug" TEXT NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrganizationBrandingSlugAlias_pkey" PRIMARY KEY ("slug")
);

CREATE INDEX "OrganizationBrandingSlugAlias_organizationId_idx" ON "OrganizationBrandingSlugAlias"("organizationId");
ALTER TABLE "OrganizationBrandingSlugAlias" ADD CONSTRAINT "OrganizationBrandingSlugAlias_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "OrganizationBranding"("organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
