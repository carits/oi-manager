ALTER TABLE "OrganizationContributionAttribution" DROP CONSTRAINT "OrganizationContributionAttribution_pkey";
ALTER TABLE "OrganizationContributionAttribution" DROP CONSTRAINT "OrganizationContributionAttribution_contributionId_key";
ALTER TABLE "OrganizationContributionAttribution" ADD CONSTRAINT "OrganizationContributionAttribution_pkey" PRIMARY KEY ("contributionId");
ALTER TABLE "OrganizationContributionAttribution" DROP COLUMN "id";
