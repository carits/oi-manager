-- Repair submissions left pointing at deleted duplicate Problem rows.
-- Submission.problemInternalId is a historical text reference without an FK.
BEGIN;
CREATE TEMP TABLE submission_problem_ref_map ON COMMIT DROP AS
SELECT s.id AS submission_id, p.id AS target_problem_id, p.platform AS target_platform
FROM "Submission" s
JOIN "Problem" p
  ON lower(trim(s.oj)) = p.platform
 AND s."problemId" = p."problemId"
WHERE s."problemInternalId" IS NOT NULL
  AND s."problemInternalId" ~ '^[0-9]+$'
  AND NOT EXISTS (
    SELECT 1 FROM "Problem" current_problem
    WHERE current_problem.id = s."problemInternalId"::integer
  );
UPDATE "Submission" s
SET "problemInternalId" = m.target_problem_id::text,
    oj = m.target_platform
FROM submission_problem_ref_map m
WHERE s.id = m.submission_id;
COMMIT;
