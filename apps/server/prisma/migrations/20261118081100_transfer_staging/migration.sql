ALTER TABLE "ProblemTransfer" ADD COLUMN "stagingBytes" bigint NOT NULL DEFAULT 0 CHECK ("stagingBytes" >= 0);
UPDATE "ProblemTransfer" AS t SET "stagingBytes" = octet_length(t.manifest::text) +
  (SELECT coalesce(sum(a.size), 0) FROM "ProblemTransferAsset" a WHERE a."transferId"=t.id)
WHERE t.stage <> 'FINISHED';
CREATE INDEX "ProblemTransfer_reserved_staging_idx" ON "ProblemTransfer" ("actorUserId") WHERE "stagingBytes" > 0;
