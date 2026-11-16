-- Seed both slot projections so readiness filters have a durable, explicit
-- unknown state immediately after migration. The bounded worker will replace
-- these rows with authoritative facts; list requests never scan testdata.
INSERT INTO "ProblemDataStatusProjection" (
    "problemId",
    "slot",
    "state",
    "canSubmit",
    "reasonCodes",
    "formalCaseCount",
    "sampleCaseCount",
    "statusRevision",
    "checkedAt",
    "invalidatedAt",
    "invalidationReason"
)
SELECT
    p."id",
    slots."slot",
    'unknown',
    false,
    ARRAY['STATUS_INVALIDATED']::TEXT[],
    0,
    0,
    'migration:status-projection-backfill',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP,
    'MIGRATION_BACKFILL'
FROM "Problem" p
CROSS JOIN (
    VALUES
      ('STABLE'::"ProblemTestSetSlotKind"),
      ('EVOLVING'::"ProblemTestSetSlotKind")
) AS slots("slot")
ON CONFLICT ("problemId", "slot") DO NOTHING;
