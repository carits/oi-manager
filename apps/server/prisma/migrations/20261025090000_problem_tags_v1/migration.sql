-- Problem tags and immutable evaluation records V1.
-- Generated from the current main database shape; this migration only creates the tag domain.
-- CreateEnum
CREATE TYPE "ProblemTagDimension" AS ENUM ('K', 'S', 'T', 'P', 'Q', 'L');

-- CreateEnum
CREATE TYPE "ProblemTagTaxonomyStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ProblemTagStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DEPRECATED', 'MERGED');

-- CreateEnum
CREATE TYPE "ProblemTagAssignmentStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProblemTagAssignmentSource" AS ENUM ('MANUAL', 'IMPORTED', 'AI_SUGGESTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "ProblemTagAssignmentRole" AS ENUM ('PRIMARY', 'SECONDARY', 'REQUIRED', 'ALTERNATIVE', 'OPTIONAL');

-- CreateEnum
CREATE TYPE "ProblemTagEvaluationDecision" AS ENUM ('APPROVED', 'REQUEST_CHANGES', 'REJECTED', 'MERGED', 'DEPRECATED', 'RESUBMITTED');

-- CreateEnum
CREATE TYPE "ProblemTagPrerequisiteRelation" AS ENUM ('REQUIRED', 'RECOMMENDED', 'RELATED');


CREATE TABLE "ProblemTagTaxonomy" (
    "id" SERIAL NOT NULL,
    "version" TEXT NOT NULL,
    "status" "ProblemTagTaxonomyStatus" NOT NULL DEFAULT 'DRAFT',
    "definitionSnapshot" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProblemTagTaxonomy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProblemTag" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "dimension" "ProblemTagDimension" NOT NULL,
    "parentId" INTEGER,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "definition" TEXT NOT NULL,
    "inclusionCriteria" TEXT NOT NULL,
    "exclusionCriteria" TEXT NOT NULL,
    "confusableWith" JSONB,
    "examples" JSONB,
    "status" "ProblemTagStatus" NOT NULL DEFAULT 'DRAFT',
    "mergedIntoId" INTEGER,
    "taxonomyId" INTEGER NOT NULL,
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProblemTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProblemTagAssignment" (
    "id" SERIAL NOT NULL,
    "problemId" INTEGER NOT NULL,
    "tagId" INTEGER NOT NULL,
    "solutionVersionId" INTEGER,
    "problemListEntryId" TEXT,
    "trainingRoundId" INTEGER,
    "scopeKey" TEXT NOT NULL,
    "role" "ProblemTagAssignmentRole" NOT NULL,
    "source" "ProblemTagAssignmentSource" NOT NULL,
    "confidence" DOUBLE PRECISION,
    "evidence" JSONB NOT NULL,
    "status" "ProblemTagAssignmentStatus" NOT NULL DEFAULT 'PROPOSED',
    "taxonomyId" INTEGER NOT NULL,
    "proposedBy" INTEGER NOT NULL,
    "reviewedBy" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProblemTagAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProblemTagSource" (
    "id" SERIAL NOT NULL,
    "problemId" INTEGER NOT NULL,
    "sourcePlatform" TEXT NOT NULL,
    "sourceTagName" TEXT NOT NULL,
    "sourceTagId" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "mappedTagId" INTEGER,
    "mappingStatus" TEXT NOT NULL DEFAULT 'unmapped',
    "mappingRuleVersion" TEXT,
    "rawMetadata" JSONB,

    CONSTRAINT "ProblemTagSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProblemTagPrerequisite" (
    "id" SERIAL NOT NULL,
    "tagId" INTEGER NOT NULL,
    "prerequisiteTagId" INTEGER NOT NULL,
    "relationType" "ProblemTagPrerequisiteRelation" NOT NULL,
    "evidence" JSONB NOT NULL,
    "taxonomyId" INTEGER NOT NULL,
    "createdBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProblemTagPrerequisite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProblemTagEvaluationRecord" (
    "id" SERIAL NOT NULL,
    "assignmentId" INTEGER,
    "problemId" INTEGER,
    "tagId" INTEGER NOT NULL,
    "solutionVersionId" INTEGER,
    "problemListEntryId" TEXT,
    "trainingRoundId" INTEGER,
    "taxonomyId" INTEGER NOT NULL,
    "evaluatorUserId" INTEGER NOT NULL,
    "evaluatorRole" TEXT NOT NULL,
    "decision" "ProblemTagEvaluationDecision" NOT NULL,
    "checklist" JSONB NOT NULL,
    "evidenceSnapshot" JSONB NOT NULL,
    "beforeSnapshot" JSONB,
    "afterSnapshot" JSONB,
    "comment" TEXT,
    "reason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProblemTagEvaluationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTagTaxonomy_version_key" ON "ProblemTagTaxonomy"("version");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTag_code_key" ON "ProblemTag"("code");

-- CreateIndex
CREATE INDEX "ProblemTag_taxonomyId_dimension_status_idx" ON "ProblemTag"("taxonomyId", "dimension", "status");

-- CreateIndex
CREATE INDEX "ProblemTag_parentId_idx" ON "ProblemTag"("parentId");

-- CreateIndex
CREATE INDEX "ProblemTag_mergedIntoId_idx" ON "ProblemTag"("mergedIntoId");

-- CreateIndex
CREATE INDEX "ProblemTagAssignment_tagId_status_idx" ON "ProblemTagAssignment"("tagId", "status");

-- CreateIndex
CREATE INDEX "ProblemTagAssignment_problemId_status_idx" ON "ProblemTagAssignment"("problemId", "status");

-- CreateIndex
CREATE INDEX "ProblemTagAssignment_solutionVersionId_idx" ON "ProblemTagAssignment"("solutionVersionId");

-- CreateIndex
CREATE INDEX "ProblemTagAssignment_problemListEntryId_idx" ON "ProblemTagAssignment"("problemListEntryId");

-- CreateIndex
CREATE INDEX "ProblemTagAssignment_trainingRoundId_idx" ON "ProblemTagAssignment"("trainingRoundId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTagAssignment_problemId_tagId_scopeKey_key" ON "ProblemTagAssignment"("problemId", "tagId", "scopeKey");

-- CreateIndex
CREATE INDEX "ProblemTagSource_sourcePlatform_mappingStatus_idx" ON "ProblemTagSource"("sourcePlatform", "mappingStatus");

-- CreateIndex
CREATE INDEX "ProblemTagSource_mappedTagId_idx" ON "ProblemTagSource"("mappedTagId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTagSource_problemId_sourcePlatform_sourceTagName_key" ON "ProblemTagSource"("problemId", "sourcePlatform", "sourceTagName");

-- CreateIndex
CREATE INDEX "ProblemTagPrerequisite_prerequisiteTagId_idx" ON "ProblemTagPrerequisite"("prerequisiteTagId");

-- CreateIndex
CREATE INDEX "ProblemTagPrerequisite_taxonomyId_idx" ON "ProblemTagPrerequisite"("taxonomyId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTagPrerequisite_tagId_prerequisiteTagId_taxonomyId_key" ON "ProblemTagPrerequisite"("tagId", "prerequisiteTagId", "taxonomyId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTagEvaluationRecord_idempotencyKey_key" ON "ProblemTagEvaluationRecord"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ProblemTagEvaluationRecord_assignmentId_createdAt_idx" ON "ProblemTagEvaluationRecord"("assignmentId", "createdAt");

-- CreateIndex
CREATE INDEX "ProblemTagEvaluationRecord_problemId_createdAt_idx" ON "ProblemTagEvaluationRecord"("problemId", "createdAt");

-- CreateIndex
CREATE INDEX "ProblemTagEvaluationRecord_tagId_createdAt_idx" ON "ProblemTagEvaluationRecord"("tagId", "createdAt");

-- CreateIndex
CREATE INDEX "ProblemTagEvaluationRecord_evaluatorUserId_createdAt_idx" ON "ProblemTagEvaluationRecord"("evaluatorUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProblemTagTaxonomy" ADD CONSTRAINT "ProblemTagTaxonomy_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagTaxonomy" ADD CONSTRAINT "ProblemTagTaxonomy_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTag" ADD CONSTRAINT "ProblemTag_taxonomyId_fkey" FOREIGN KEY ("taxonomyId") REFERENCES "ProblemTagTaxonomy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTag" ADD CONSTRAINT "ProblemTag_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTag" ADD CONSTRAINT "ProblemTag_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTag" ADD CONSTRAINT "ProblemTag_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTag" ADD CONSTRAINT "ProblemTag_updatedBy_fkey" FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_solutionVersionId_fkey" FOREIGN KEY ("solutionVersionId") REFERENCES "ProblemSolutionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_problemListEntryId_fkey" FOREIGN KEY ("problemListEntryId") REFERENCES "ProblemListEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_trainingRoundId_fkey" FOREIGN KEY ("trainingRoundId") REFERENCES "TrainingSessionRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_taxonomyId_fkey" FOREIGN KEY ("taxonomyId") REFERENCES "ProblemTagTaxonomy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_proposedBy_fkey" FOREIGN KEY ("proposedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagAssignment" ADD CONSTRAINT "ProblemTagAssignment_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagSource" ADD CONSTRAINT "ProblemTagSource_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagSource" ADD CONSTRAINT "ProblemTagSource_mappedTagId_fkey" FOREIGN KEY ("mappedTagId") REFERENCES "ProblemTag"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagPrerequisite" ADD CONSTRAINT "ProblemTagPrerequisite_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagPrerequisite" ADD CONSTRAINT "ProblemTagPrerequisite_prerequisiteTagId_fkey" FOREIGN KEY ("prerequisiteTagId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagPrerequisite" ADD CONSTRAINT "ProblemTagPrerequisite_taxonomyId_fkey" FOREIGN KEY ("taxonomyId") REFERENCES "ProblemTagTaxonomy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagPrerequisite" ADD CONSTRAINT "ProblemTagPrerequisite_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "ProblemTagAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ProblemTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_solutionVersionId_fkey" FOREIGN KEY ("solutionVersionId") REFERENCES "ProblemSolutionVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_taxonomyId_fkey" FOREIGN KEY ("taxonomyId") REFERENCES "ProblemTagTaxonomy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTagEvaluationRecord" ADD CONSTRAINT "ProblemTagEvaluationRecord_evaluatorUserId_fkey" FOREIGN KEY ("evaluatorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


    
    -- Evaluation records are append-only. Assignment status changes create a new record.
    CREATE OR REPLACE FUNCTION "problem_tag_evaluation_immutable"()
    RETURNS TRIGGER AS $tag_eval$
    BEGIN
      RAISE EXCEPTION 'ProblemTagEvaluationRecord is append-only';
    END;
    $tag_eval$ LANGUAGE plpgsql;

    CREATE TRIGGER "ProblemTagEvaluationRecord_prevent_mutation"
    BEFORE UPDATE OR DELETE ON "ProblemTagEvaluationRecord"
    FOR EACH ROW EXECUTE FUNCTION "problem_tag_evaluation_immutable"();
    