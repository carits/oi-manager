-- Data contribution V2: immutable work, fill-state, evidence and difficulty anchors.
CREATE TABLE "DataContributionWork" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "inputSha256" TEXT NOT NULL,
  "outputSha256" TEXT NOT NULL,
  "contributorUserId" INTEGER,
  "attributionOrganizationId" INTEGER,
  "sourceKind" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL,
  "submissionIntentId" TEXT,
  "acceptedSlot" TEXT NOT NULL DEFAULT 'STABLE',
  "acceptedGraphHash" TEXT,
  "acceptedFencingToken" INTEGER,
  "acceptedWriterId" TEXT,
  "baseScopeKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "valueClass" TEXT,
  "valueEvidence" JSONB,
  "creditedContributionId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acceptedAt" TIMESTAMP(3),
  CONSTRAINT "DataContributionWork_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataContributionWork_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataContributionWork_contributorUserId_fkey" FOREIGN KEY ("contributorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataContributionWork_attributionOrganizationId_fkey" FOREIGN KEY ("attributionOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataContributionWork_creditedContributionId_fkey" FOREIGN KEY ("creditedContributionId") REFERENCES "ContributionEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "DataContributionWork_sourceKind_check" CHECK ("sourceKind" IN ('UPLOAD','GENERATOR','CANDIDATE','HACK','ADMIN_IMPORT')),
  CONSTRAINT "DataContributionWork_status_check" CHECK ("status" IN ('SUBMITTED','VALIDATING','WAITING_STABLE','WAITING_JUDGE','WAITING_VALUE_EVIDENCE','ACCEPTED','REJECTED','REVOKED')),
  CONSTRAINT "DataContributionWork_valueClass_check" CHECK ("valueClass" IS NULL OR "valueClass" IN ('BASE','ENHANCED','HACK'))
);
CREATE INDEX "DataContributionWork_problemId_status_createdAt_idx" ON "DataContributionWork"("problemId", "status", "createdAt");
CREATE INDEX "DataContributionWork_problemId_inputSha256_idx" ON "DataContributionWork"("problemId", "inputSha256");
CREATE INDEX "DataContributionWork_contributorUserId_createdAt_idx" ON "DataContributionWork"("contributorUserId", "createdAt");
CREATE INDEX "DataContributionWork_attributionOrganizationId_createdAt_idx" ON "DataContributionWork"("attributionOrganizationId", "createdAt");
CREATE INDEX "DataContributionWork_creditedContributionId_idx" ON "DataContributionWork"("creditedContributionId");

CREATE TABLE "DataContributionFillState" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "firstJudgeReadyAt" TIMESTAMP(3),
  "firstFullAt" TIMESTAMP(3),
  "firstFullGraphHash" TEXT,
  "firstFullFencingToken" INTEGER,
  "baseCreditedDistinct" INTEGER NOT NULL DEFAULT 0,
  "fullCapacity" INTEGER NOT NULL,
  "lastSettledGraphHash" TEXT,
  "lastSettledFence" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "DataContributionFillState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataContributionFillState_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataContributionFillState_problemId_scopeKey_key" UNIQUE ("problemId", "scopeKey")
);
CREATE INDEX "DataContributionFillState_problemId_firstFullAt_idx" ON "DataContributionFillState"("problemId", "firstFullAt");

CREATE TABLE "DataContributionEvaluation" (
  "id" TEXT NOT NULL,
  "workId" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "beforeStableGraphHash" TEXT NOT NULL,
  "newStableGraphHash" TEXT NOT NULL,
  "valueType" TEXT NOT NULL,
  "reasonCode" TEXT NOT NULL,
  "corpusRevisionId" TEXT,
  "featureDefinitionHash" TEXT,
  "oldRunEvidenceHash" TEXT,
  "newCaseRunEvidenceHash" TEXT,
  "verificationVerdict" TEXT NOT NULL,
  "ruleVersion" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "DataContributionEvaluation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataContributionEvaluation_workId_fkey" FOREIGN KEY ("workId") REFERENCES "DataContributionWork"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DataContributionEvaluation_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataContributionEvaluation_valueType_check" CHECK ("valueType" IN ('NONE','ENHANCED','HACK')),
  CONSTRAINT "DataContributionEvaluation_verdict_check" CHECK ("verificationVerdict" IN ('PASSED','FAILED','INCOMPLETE'))
);
CREATE INDEX "DataContributionEvaluation_workId_createdAt_idx" ON "DataContributionEvaluation"("workId", "createdAt");
CREATE INDEX "DataContributionEvaluation_problemId_valueType_verificationVerdict_idx" ON "DataContributionEvaluation"("problemId", "valueType", "verificationVerdict");

CREATE TABLE "DataUploadBatch" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "uploaderUserId" INTEGER NOT NULL,
  "organizationSnapshotId" INTEGER,
  "sourceDeclaration" TEXT NOT NULL DEFAULT 'UNKNOWN',
  "resaleRightsVerified" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'STAGED',
  "manifestHash" TEXT NOT NULL,
  "inputOutputPairs" JSONB NOT NULL,
  "appliedWriterId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "appliedAt" TIMESTAMP(3),
  CONSTRAINT "DataUploadBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataUploadBatch_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataUploadBatch_uploaderUserId_fkey" FOREIGN KEY ("uploaderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataUploadBatch_organizationSnapshotId_fkey" FOREIGN KEY ("organizationSnapshotId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataUploadBatch_status_check" CHECK ("status" IN ('STAGED','APPLIED','CANCELLED','REJECTED'))
);
CREATE INDEX "DataUploadBatch_problemId_status_createdAt_idx" ON "DataUploadBatch"("problemId", "status", "createdAt");
CREATE INDEX "DataUploadBatch_uploaderUserId_createdAt_idx" ON "DataUploadBatch"("uploaderUserId", "createdAt");
CREATE INDEX "DataUploadBatch_organizationSnapshotId_createdAt_idx" ON "DataUploadBatch"("organizationSnapshotId", "createdAt");

CREATE TABLE "DataDifficultySettlementAnchor" (
  "problemId" INTEGER NOT NULL,
  "firstConfirmedEvaluationId" INTEGER NOT NULL,
  "firstConfirmedLevel" TEXT NOT NULL,
  "multiplierNumerator" INTEGER NOT NULL,
  "multiplierDenominator" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DataDifficultySettlementAnchor_pkey" PRIMARY KEY ("problemId"),
  CONSTRAINT "DataDifficultySettlementAnchor_firstConfirmedEvaluationId_key" UNIQUE ("firstConfirmedEvaluationId"),
  CONSTRAINT "DataDifficultySettlementAnchor_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataDifficultySettlementAnchor_firstConfirmedEvaluationId_fkey" FOREIGN KEY ("firstConfirmedEvaluationId") REFERENCES "ProblemDifficultyEvaluation"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);