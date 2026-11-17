CREATE TABLE "PlatformAdmissionCandidate" (
  "admissionId" TEXT PRIMARY KEY REFERENCES "PlatformProblemAdmission"("id") ON DELETE RESTRICT,
  "targetProblemId" INTEGER UNIQUE REFERENCES "Problem"("id") ON DELETE RESTRICT,
  "snapshotHash" TEXT NOT NULL, "frozenSnapshot" JSONB NOT NULL, "progress" JSONB NOT NULL,
  "stage" TEXT NOT NULL DEFAULT 'frozen', "lastError" TEXT, "leaseToken" TEXT, "leaseExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE FUNCTION protect_platform_admission_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."frozenSnapshot" IS DISTINCT FROM OLD."frozenSnapshot" OR NEW."snapshotHash" IS DISTINCT FROM OLD."snapshotHash" THEN
    RAISE EXCEPTION 'PLATFORM_ADMISSION_SNAPSHOT_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER platform_admission_snapshot_immutable BEFORE UPDATE ON "PlatformAdmissionCandidate"
FOR EACH ROW EXECUTE FUNCTION protect_platform_admission_snapshot();
CREATE UNIQUE INDEX "PlatformProblemAdmission_active_source_key" ON "PlatformProblemAdmission"("sourceProblemId")
WHERE status IN ('SUBMITTED','REVIEWING','NEEDS_WORK','QUALIFYING');
