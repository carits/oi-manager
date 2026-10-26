BEGIN;

CREATE TABLE "ContestMaterial" (
  "id" SERIAL NOT NULL,
  "contestId" INTEGER NOT NULL,
  "fileId" INTEGER NOT NULL,
  "legacyResourceId" INTEGER,
  "description" TEXT,
  "uploadedBy" INTEGER NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnAt" TIMESTAMP(3),
  "requestKey" TEXT NOT NULL,
  CONSTRAINT "ContestMaterial_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "TrainingSessionMaterial" (
  "id" SERIAL NOT NULL,
  "sessionId" INTEGER NOT NULL,
  "fileId" INTEGER NOT NULL,
  "description" TEXT,
  "uploadedBy" INTEGER NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnAt" TIMESTAMP(3),
  "requestKey" TEXT NOT NULL,
  CONSTRAINT "TrainingSessionMaterial_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContestMaterial_fileId_key" ON "ContestMaterial"("fileId");
CREATE UNIQUE INDEX "ContestMaterial_legacyResourceId_key" ON "ContestMaterial"("legacyResourceId");
CREATE UNIQUE INDEX "ContestMaterial_requestKey_key" ON "ContestMaterial"("requestKey");
CREATE INDEX "ContestMaterial_contestId_withdrawnAt_uploadedAt_idx" ON "ContestMaterial"("contestId", "withdrawnAt", "uploadedAt");
CREATE UNIQUE INDEX "TrainingSessionMaterial_fileId_key" ON "TrainingSessionMaterial"("fileId");
CREATE UNIQUE INDEX "TrainingSessionMaterial_requestKey_key" ON "TrainingSessionMaterial"("requestKey");
CREATE INDEX "TrainingSessionMaterial_sessionId_withdrawnAt_uploadedAt_idx" ON "TrainingSessionMaterial"("sessionId", "withdrawnAt", "uploadedAt");
ALTER TABLE "ContestMaterial" ADD CONSTRAINT "ContestMaterial_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestMaterial" ADD CONSTRAINT "ContestMaterial_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestMaterial" ADD CONSTRAINT "ContestMaterial_legacyResourceId_fkey" FOREIGN KEY ("legacyResourceId") REFERENCES "ContestResource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingSessionMaterial" ADD CONSTRAINT "TrainingSessionMaterial_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TrainingSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingSessionMaterial" ADD CONSTRAINT "TrainingSessionMaterial_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 只有归属、操作者和文件均可唯一确认的整场文件才允许迁移。
CREATE TEMP TABLE material_legacy_mapping ON COMMIT DROP AS
SELECT r."id" AS "resourceId", r."contestId", r."uploadedAt", r."fileUrl",
  (SELECT f."id" FROM "File" f WHERE r."fileUrl" IN (
    '/api/files/' || f."id" || '/download', '/api/files/' || f."id" || '/public', '/api/files/download/' || f."id"
  )) AS "fileId",
  (SELECT u."id" FROM "User" u WHERE u."id"::TEXT = r."uploadedBy") AS "actorId"
FROM "ContestResource" r
WHERE r."contestProblemId" IS NULL AND r."fileType" NOT IN ('statement', 'solution');

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM material_legacy_mapping m
    LEFT JOIN "File" f ON f."id" = m."fileId"
    WHERE m."fileId" IS NULL OR m."actorId" IS NULL OR f."status" <> 'active' OR f."deletedAt" IS NOT NULL
      OR f."category" = 'testdata' OR f."ownerType" <> 'contest' OR f."ownerId" <> m."contestId"::TEXT
      OR f."isPublic" OR f."relativePath" LIKE 'public/%'
      OR EXISTS (SELECT 1 FROM "ContestResource" r WHERE r."id" <> m."resourceId" AND r."fileUrl" = m."fileUrl")
  ) THEN
    RAISE EXCEPTION '比赛资料迁移阻塞：存在无法确认归属、操作者或有效性的文件，请先运行资料审计';
  END IF;
END $$;

INSERT INTO "ContestMaterial" ("contestId", "fileId", "legacyResourceId", "uploadedBy", "uploadedAt", "requestKey")
SELECT "contestId", "fileId", "resourceId", "actorId", "uploadedAt", 'legacy-contest-resource:' || "resourceId"
FROM material_legacy_mapping;
UPDATE "File" f SET "ownerType" = 'contest_material', "isPublic" = FALSE, "accessLevel" = 'private'
FROM material_legacy_mapping m WHERE m."fileId" = f."id";
INSERT INTO "PlatformAuditLog" ("actorUserId", "action", "targetType", "targetId", "metadata")
SELECT m."actorId", 'contest.material.migrate', 'contest', m."contestId"::TEXT,
  jsonb_build_object('legacyResourceId', m."resourceId", 'fileId', m."fileId")
FROM material_legacy_mapping m;

COMMIT;
