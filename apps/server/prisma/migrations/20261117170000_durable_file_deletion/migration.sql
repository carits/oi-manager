CREATE TABLE "FileDeletionJob" (
  "id" TEXT NOT NULL PRIMARY KEY, "fileId" INTEGER NOT NULL, "mode" TEXT NOT NULL CHECK ("mode" IN ('SOFT','HARD')),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','SUCCEEDED')),
  "relativePath" TEXT NOT NULL, "fileName" TEXT NOT NULL, "trashName" TEXT NOT NULL, "fileSize" INTEGER NOT NULL,
  "sha256Hash" TEXT, "md5Hash" TEXT, "attempts" INTEGER NOT NULL DEFAULT 0, "lastError" TEXT,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "FileDeletionJob_fileId_key" ON "FileDeletionJob"("fileId");
CREATE INDEX "FileDeletionJob_status_nextAttemptAt_idx" ON "FileDeletionJob"("status", "nextAttemptAt");
