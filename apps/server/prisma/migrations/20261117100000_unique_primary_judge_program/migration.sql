-- A problem may have many historical judge programs, but only one active
-- primary program per kind may be selected for execution.
-- Repair legacy duplicates deterministically before adding the invariant.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY "problemId", "kind"
      ORDER BY "updatedAt" DESC, id DESC
    ) AS rank
  FROM "ProblemJudgeProgram"
  WHERE "status" = 'active'
    AND "currentVersionId" IS NOT NULL
    AND "kind" IN ('standard', 'validator', 'classifier')
)
UPDATE "ProblemJudgeProgram" AS program
SET "currentVersionId" = NULL,
    "updatedAt" = NOW()
FROM ranked
WHERE program.id = ranked.id
  AND ranked.rank > 1;

CREATE UNIQUE INDEX "ProblemJudgeProgram_primary_kind_unique"
  ON "ProblemJudgeProgram"("problemId", "kind")
  WHERE "status" = 'active'
    AND "currentVersionId" IS NOT NULL
    AND "kind" IN ('standard', 'validator', 'classifier');
