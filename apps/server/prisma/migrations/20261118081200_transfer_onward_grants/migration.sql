ALTER TABLE "ProblemAssetExportGrant"
  ADD COLUMN "parentGrantId" TEXT REFERENCES "ProblemAssetExportGrant"(id) ON DELETE RESTRICT,
  ADD COLUMN "onwardActorUserId" INTEGER REFERENCES "User"(id) ON DELETE RESTRICT,
  ADD COLUMN "onwardTargetKey" TEXT, ADD COLUMN "onwardProfile" TEXT, ADD COLUMN "onwardMode" TEXT,
  ADD COLUMN "onwardExpiresAt" TIMESTAMP(3),
  ADD CONSTRAINT valid_onward_export_grant CHECK (
    num_nonnulls("onwardActorUserId","onwardTargetKey","onwardProfile","onwardMode","onwardExpiresAt")=0 OR (
      num_nonnulls("onwardActorUserId","onwardTargetKey","onwardProfile","onwardMode","onwardExpiresAt")=5
      AND "parentGrantId" IS NULL AND "onwardTargetKey" ~ '^(platform|(organization|personal):[1-9][0-9]*)$'
      AND "onwardMode" IN ('COPY','MOVE') AND "onwardProfile" IN ('CONTENT_ONLY','EVALUATABLE','AUTHORING_FULL')
      AND ("onwardMode" <> 'MOVE' OR "onwardProfile"='AUTHORING_FULL')
      AND ("onwardProfile"=profile OR profile='AUTHORING_FULL' OR "onwardProfile"='CONTENT_ONLY')
      AND "onwardExpiresAt" <= "expiresAt"
    ));
ALTER TABLE "ProblemTransfer"
  ADD COLUMN "exportGrantId" TEXT REFERENCES "ProblemAssetExportGrant"(id) ON DELETE RESTRICT,
  ADD COLUMN "deliveredAssetRevision" INTEGER CHECK ("deliveredAssetRevision">0);
CREATE INDEX "ProblemTransfer_exportGrantId_idx" ON "ProblemTransfer"("exportGrantId");
CREATE INDEX "ProblemAssetExportGrant_parentGrantId_idx" ON "ProblemAssetExportGrant"("parentGrantId");
