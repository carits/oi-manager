-- Backfill explicit contest access for submissions created after the
-- initial explicit-access migration ran. A contest submission is reliable
-- evidence that the account participated in that exact contest.

INSERT INTO "ContestParticipant" (
  "id",
  "contestId",
  "userId",
  "userType",
  "joinedAt",
  "organizationIdSnapshot",
  "ratingStatus",
  "firstSubmissionAt",
  "ratingLockedAt",
  "accessStatus",
  "accessSource"
)
SELECT
  gen_random_uuid()::text,
  s."canonicalContestId",
  s."userId"::text,
  'student',
  MIN(s."createdAt"),
  CASE
    WHEN c."organizationId" IS NOT NULL THEN c."organizationId"::text
    WHEN t."organizationId" IS NOT NULL THEN t."organizationId"::text
    ELSE NULL
  END,
  'RATING_LOCKED',
  MIN(s."createdAt"),
  MIN(s."createdAt"),
  'active',
  'historical_submission'
FROM "Submission" s
JOIN "Contest" c ON c.id = s."canonicalContestId"
LEFT JOIN "Team" t ON t.id = c."teamId"
WHERE s."canonicalContestId" IS NOT NULL
  AND s."submitScope" = 'contest'
  AND NOT EXISTS (
    SELECT 1
    FROM "ContestParticipant" p
    WHERE p."contestId" = s."canonicalContestId"
      AND p."userId" = s."userId"::text
  )
GROUP BY
  s."canonicalContestId",
  s."userId",
  c."organizationId",
  t."organizationId";

