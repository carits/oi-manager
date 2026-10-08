ALTER TABLE "OrganizationMembershipRole" DROP CONSTRAINT "OrganizationMembershipRole_pkey";
ALTER TABLE "OrganizationMembershipRole" ADD CONSTRAINT "OrganizationMembershipRole_pkey" PRIMARY KEY USING INDEX "OrganizationMembershipRole_membershipId_roleKey_key";
ALTER TABLE "OrganizationMembershipRole" DROP COLUMN "id";

ALTER TABLE "OrganizationMembershipCapability" DROP CONSTRAINT "OrganizationMembershipCapability_pkey";
ALTER TABLE "OrganizationMembershipCapability" ADD CONSTRAINT "OrganizationMembershipCapability_pkey" PRIMARY KEY USING INDEX "OrganizationMembershipCapability_membershipId_capabilityKey_key";
ALTER TABLE "OrganizationMembershipCapability" DROP COLUMN "id";
