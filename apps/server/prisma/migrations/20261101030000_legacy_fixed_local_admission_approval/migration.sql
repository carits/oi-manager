ALTER TABLE "JudgeNode" DROP CONSTRAINT IF EXISTS "JudgeNode_new_problem_approval";

ALTER TABLE "JudgeNode" ADD CONSTRAINT "JudgeNode_new_problem_approval" CHECK (
  NOT "acceptNewProblems" OR (
    (
      "expectedDataVolumeId" IS NOT NULL AND length(trim("expectedDataVolumeId")) > 0 AND
      "expectedDataMount" IS NOT NULL AND
      "datasetBudgetBytes" IS NOT NULL AND "runtimeScratchReserveBytes" IS NOT NULL AND
      "physicalReserveBytes" IS NOT NULL AND "effectiveJudgeSlots" IS NOT NULL AND
      "budgetApprovedBy" IS NOT NULL AND "budgetApprovedAt" IS NOT NULL
    ) OR (
      "expectedDataVolumeId" IS NULL AND "expectedDataMount" IS NULL AND
      "datasetBudgetBytes" IS NULL AND "runtimeScratchReserveBytes" IS NULL AND
      "physicalReserveBytes" IS NULL AND "effectiveJudgeSlots" IS NULL AND
      "budgetApprovedBy" IS NOT NULL AND "budgetApprovedAt" IS NOT NULL
    )
  )
);
