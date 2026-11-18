-- 旧记录没有授权依据，不能推断为有权再分发。
ALTER TABLE "ProblemAssetExportGrant" ADD COLUMN "rightsEvidence" TEXT, ADD COLUMN "rightsBasis" TEXT,
  ADD COLUMN "contentDigest" TEXT, ADD COLUMN "reviewedBy" INTEGER REFERENCES "User"(id);
UPDATE "ProblemAssetExportGrant" SET "revokedAt" = CURRENT_TIMESTAMP WHERE "revokedAt" IS NULL;
ALTER TABLE "ProblemAssetExportGrant" ADD CHECK ("revokedAt" IS NOT NULL OR
  ("rightsEvidence" IS NOT NULL AND length(trim("rightsEvidence")) BETWEEN 12 AND 1500
   AND "rightsBasis" IN ('original', 'licensed') AND "rightsBasis" IS NOT NULL
   AND "contentDigest" IS NOT NULL AND "contentDigest" ~ '^[0-9a-f]{64}$'));
