-- 组织 V3：通用组织类型的扩展资料。学校继续使用 School，其他类型使用独立资料表。
ALTER TABLE "OrganizationCreationApplication"
  ALTER COLUMN "region" DROP NOT NULL,
  ALTER COLUMN "schoolType" DROP NOT NULL;

CREATE TABLE "OrganizationInstitutionProfile" (
  "organizationId" INTEGER NOT NULL,
  "shortName" TEXT,
  "region" TEXT,
  "educationFocus" TEXT,
  "contactPerson" TEXT,
  "contactPhone" TEXT,
  "contactEmail" TEXT,
  "directoryStatus" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationInstitutionProfile_pkey" PRIMARY KEY ("organizationId"),
  CONSTRAINT "OrganizationInstitutionProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "OrganizationInstitutionProfile_directoryStatus_idx" ON "OrganizationInstitutionProfile"("directoryStatus");

CREATE TABLE "OrganizationCoachStudioProfile" (
  "organizationId" INTEGER NOT NULL,
  "shortName" TEXT,
  "focus" TEXT,
  "contactPerson" TEXT,
  "contactPhone" TEXT,
  "contactEmail" TEXT,
  "directoryStatus" TEXT NOT NULL DEFAULT 'hidden',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationCoachStudioProfile_pkey" PRIMARY KEY ("organizationId"),
  CONSTRAINT "OrganizationCoachStudioProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "OrganizationCoachStudioProfile_directoryStatus_idx" ON "OrganizationCoachStudioProfile"("directoryStatus");
