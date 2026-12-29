CREATE TABLE "ProblemDraftReceipt" (
  "actorId" integer NOT NULL,
  "requestId" uuid NOT NULL,
  fingerprint text NOT NULL,
  "problemId" integer NOT NULL,
  PRIMARY KEY ("actorId", "requestId")
);

CREATE TABLE "ActivityEvaluationSnapshot" (
  "activityType" text NOT NULL,
  "referenceId" integer NOT NULL,
  "problemId" integer NOT NULL,
  "snapshot" jsonb NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("activityType", "referenceId", "problemId")
);
