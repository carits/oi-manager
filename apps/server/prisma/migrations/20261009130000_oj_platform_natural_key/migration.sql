ALTER TABLE "OjPlatformConfig" DROP CONSTRAINT "OjPlatformConfig_pkey";
ALTER TABLE "OjPlatformConfig" ADD CONSTRAINT "OjPlatformConfig_pkey" PRIMARY KEY USING INDEX "OjPlatformConfig_platform_key";
ALTER TABLE "OjPlatformConfig" DROP COLUMN "id";
