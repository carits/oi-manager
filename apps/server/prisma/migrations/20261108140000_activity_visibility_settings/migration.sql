ALTER TYPE "AssignmentSolutionReleasePolicy" ADD VALUE IF NOT EXISTS 'ALWAYS';

ALTER TABLE "Assignment"
  ADD COLUMN "problemIdVisible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "includeAdminInRanking" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  CREATE TYPE "TrainingSolutionReleasePolicy" AS ENUM ('NEVER', 'AFTER_STAGE', 'ALWAYS');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "TrainingSession"
  ADD COLUMN "problemIdVisible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "solutionReleasePolicy" "TrainingSolutionReleasePolicy" NOT NULL DEFAULT 'ALWAYS',
  ADD COLUMN "includeAdminInRanking" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TrainingSessionRound"
  ADD COLUMN "problemIdVisible" BOOLEAN,
  ADD COLUMN "solutionReleasePolicy" "TrainingSolutionReleasePolicy",
  ADD COLUMN "includeAdminInRanking" BOOLEAN;
