ALTER TABLE "DataProductPrice"
  ADD COLUMN "difficultyLevel" TEXT,
  ADD COLUMN "difficultyRevision" INTEGER;

CREATE INDEX "DataProductPrice_difficultyLevel_idx"
  ON "DataProductPrice" ("difficultyLevel");
