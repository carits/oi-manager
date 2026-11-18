ALTER TABLE "Problem" ADD COLUMN "targetPendingTransferId" TEXT,
 ADD COLUMN "migratedToProblemId" INTEGER, ADD COLUMN "transferWriteFence" TEXT,
 ADD COLUMN "assetRevision" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "permissionRevision" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "Problem_targetPendingTransferId_key" ON "Problem"("targetPendingTransferId");
CREATE TABLE "ProblemTransfer" (
 "id" TEXT PRIMARY KEY, "actorUserId" INTEGER NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "clientRequestId" TEXT NOT NULL, "requestFingerprint" TEXT NOT NULL, "sourceProblemId" INTEGER NOT NULL REFERENCES "Problem"(id) ON DELETE RESTRICT,
 "sourceTitle" TEXT NOT NULL, "sourceScope" TEXT NOT NULL, "sourceKey" TEXT NOT NULL,
 "sourceAssetRevision" INTEGER NOT NULL, "sourcePermissionRevision" INTEGER NOT NULL,
 "targetScope" TEXT NOT NULL, "targetKey" TEXT NOT NULL, "targetOrganizationId" INTEGER REFERENCES "Organization"(id),
 "targetUserId" INTEGER REFERENCES "User"(id), "targetProblemId" INTEGER REFERENCES "Problem"(id),
 "platformAdmissionId" TEXT REFERENCES "PlatformProblemAdmission"(id), "mode" TEXT NOT NULL, "profile" TEXT NOT NULL,
 "status" TEXT NOT NULL, "stage" TEXT NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1, "leaseGeneration" INTEGER NOT NULL DEFAULT 0,
 "leaseExpiresAt" TIMESTAMP(3), "manifestHash" TEXT NOT NULL, "manifest" JSONB NOT NULL,
 "issue" TEXT, "acceptedBy" INTEGER REFERENCES "User"(id), "approvedBy" INTEGER REFERENCES "User"(id),
 "committedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CHECK ("mode" IN ('COPY','MOVE') AND "profile" IN ('CONTENT_ONLY','EVALUATABLE','AUTHORING_FULL') AND ("mode" <> 'MOVE' OR "profile"='AUTHORING_FULL')),
 CHECK ("status" IN ('AWAITING_APPROVAL','QUEUED','RUNNING','WAITING_TARGET_ACTION','AWAITING_COMMIT','RETRYABLE_FAILED','COMPLETED','CANCELLED')),
 CHECK (("targetScope"='personal' AND "targetKey"=('personal:' || "targetUserId"::text) AND "targetUserId" IS NOT NULL AND "targetOrganizationId" IS NULL)
 OR ("targetScope"='organization' AND "targetKey"=('organization:' || "targetOrganizationId"::text) AND "targetOrganizationId" IS NOT NULL AND "targetUserId" IS NULL)
 OR ("targetScope"='platform' AND "targetKey"='platform' AND "targetOrganizationId" IS NULL AND "targetUserId" IS NULL)),
 CHECK ("targetProblemId" IS DISTINCT FROM "sourceProblemId")
);
CREATE UNIQUE INDEX "ProblemTransfer_targetProblemId_key" ON "ProblemTransfer"("targetProblemId");
CREATE UNIQUE INDEX "ProblemTransfer_platformAdmissionId_key" ON "ProblemTransfer"("platformAdmissionId");
CREATE UNIQUE INDEX "ProblemTransfer_actorUserId_clientRequestId_key" ON "ProblemTransfer"("actorUserId","clientRequestId");
CREATE UNIQUE INDEX "ProblemTransfer_open_move_key" ON "ProblemTransfer"("sourceProblemId") WHERE mode='MOVE' AND status NOT IN ('COMPLETED','CANCELLED');
CREATE INDEX "ProblemTransfer_status_updatedAt_idx" ON "ProblemTransfer"("status","updatedAt");
CREATE INDEX "ProblemTransfer_targetKey_createdAt_idx" ON "ProblemTransfer"("targetKey","createdAt");
ALTER TABLE "Problem" ADD FOREIGN KEY ("targetPendingTransferId") REFERENCES "ProblemTransfer"(id) ON DELETE RESTRICT,
 ADD FOREIGN KEY ("transferWriteFence") REFERENCES "ProblemTransfer"(id) ON DELETE RESTRICT,
 ADD FOREIGN KEY ("migratedToProblemId") REFERENCES "Problem"(id) ON DELETE RESTRICT;
CREATE TABLE "ProblemTransferAsset" (id SERIAL PRIMARY KEY, "transferId" TEXT NOT NULL REFERENCES "ProblemTransfer"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "logicalKey" TEXT NOT NULL, digest TEXT NOT NULL, size BIGINT NOT NULL CHECK (size>=0), locator JSONB NOT NULL, receipt JSONB);
CREATE UNIQUE INDEX "ProblemTransferAsset_transferId_logicalKey_key" ON "ProblemTransferAsset"("transferId","logicalKey");
CREATE TABLE "ProblemTransferEvent" (id SERIAL PRIMARY KEY, "transferId" TEXT NOT NULL REFERENCES "ProblemTransfer"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 revision INTEGER NOT NULL, action TEXT NOT NULL, "actorUserId" INTEGER REFERENCES "User"(id), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "ProblemTransferEvent_transferId_revision_key" ON "ProblemTransferEvent"("transferId",revision);
CREATE TABLE "ProblemAssetExportGrant" (id TEXT PRIMARY KEY, "problemId" INTEGER NOT NULL REFERENCES "Problem"(id) ON DELETE RESTRICT,
 "actorUserId" INTEGER NOT NULL REFERENCES "User"(id), "grantedBy" INTEGER NOT NULL REFERENCES "User"(id), "targetKey" TEXT NOT NULL,
 profile TEXT NOT NULL CHECK (profile IN ('CONTENT_ONLY','EVALUATABLE','AUTHORING_FULL')), "assetRevision" INTEGER NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "ProblemAssetExportGrant_problemId_actorUserId_targetKey_idx" ON "ProblemAssetExportGrant"("problemId","actorUserId","targetKey");
-- 单行正文编辑与子资产写入均递增源版本；普通统计和运维时间戳不参与。
CREATE FUNCTION oi_transfer_problem_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.title, NEW.description, NEW."statementType", NEW."statementPdfUrl", NEW."solutionType", NEW."solutionMarkdown", NEW."solutionPdfUrl", NEW."solutionVisible", NEW."timeLimit", NEW."memoryLimit", NEW."judgeConfig", NEW."problemType", NEW."allowedLanguages", NEW."ojBindings", NEW.platform, NEW."problemId", NEW.difficulty)
 IS DISTINCT FROM (OLD.title, OLD.description, OLD."statementType", OLD."statementPdfUrl", OLD."solutionType", OLD."solutionMarkdown", OLD."solutionPdfUrl", OLD."solutionVisible", OLD."timeLimit", OLD."memoryLimit", OLD."judgeConfig", OLD."problemType", OLD."allowedLanguages", OLD."ojBindings", OLD.platform, OLD."problemId", OLD.difficulty)
 THEN NEW."assetRevision" := OLD."assetRevision"+1; END IF;
 IF (NEW."ownerId", NEW."personalOwnerUserId", NEW."organizationId", NEW."libraryScope", NEW.visibility, NEW.status)
 IS DISTINCT FROM (OLD."ownerId", OLD."personalOwnerUserId", OLD."organizationId", OLD."libraryScope", OLD.visibility, OLD.status)
 THEN NEW."permissionRevision" := OLD."permissionRevision"+1; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER oi_transfer_problem_revision BEFORE UPDATE ON "Problem" FOR EACH ROW EXECUTE FUNCTION oi_transfer_problem_revision();
CREATE FUNCTION oi_transfer_child_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payload JSONB;
BEGIN
 payload := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 IF (payload->>'problemId') ~ '^[0-9]{1,10}$' THEN
 UPDATE "Problem" SET "assetRevision"="assetRevision"+1 WHERE id=(payload->>'problemId')::bigint;
 END IF;
 RETURN NULL;
END $$;
DO $$ DECLARE rel TEXT; BEGIN
 FOREACH rel IN ARRAY ARRAY['ProblemStatement','ProblemAttachment','TestdataFile','TestdataObject','ProblemJudgeProgram','ProblemJudgeProgramVersion','ProblemJudgeProgramDraft','ProblemJudgeProgramFixtureSet','ProblemChecker','ProblemSolution','ProblemHackConfig','ProblemStandardCrossCheck','ValidatorSpec','ProblemFeatureDefinition','ProblemSubtaskRule'] LOOP
 EXECUTE format('CREATE TRIGGER oi_transfer_child_revision AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION oi_transfer_child_revision()',rel);
 END LOOP;
END $$;
CREATE TRIGGER oi_transfer_slot_revision AFTER INSERT OR UPDATE OF "graphHash","fencingToken","judgeConfigHash" OR DELETE ON "ProblemTestSetSlot" FOR EACH ROW EXECUTE FUNCTION oi_transfer_child_revision();
