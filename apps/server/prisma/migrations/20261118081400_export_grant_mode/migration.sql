-- Older grants never recorded permission to archive their source. Backfill as COPY only.
ALTER TABLE "ProblemAssetExportGrant" ADD COLUMN mode TEXT NOT NULL DEFAULT 'COPY';
ALTER TABLE "ProblemAssetExportGrant"
  ALTER COLUMN mode DROP DEFAULT,
  ADD CONSTRAINT valid_export_grant_mode CHECK (
    mode = 'COPY' OR (mode = 'MOVE' AND profile = 'AUTHORING_FULL')
  );
