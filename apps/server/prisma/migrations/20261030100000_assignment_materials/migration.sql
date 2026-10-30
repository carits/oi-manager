CREATE TABLE "AssignmentMaterial" (
  "id" SERIAL NOT NULL,
  "assignmentId" INTEGER NOT NULL,
  "fileId" INTEGER NOT NULL,
  "description" TEXT,
  "uploadedBy" INTEGER NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "withdrawnAt" TIMESTAMP(3),
  "requestKey" TEXT NOT NULL,
  CONSTRAINT "AssignmentMaterial_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AssignmentMaterial_fileId_key" ON "AssignmentMaterial"("fileId");
CREATE UNIQUE INDEX "AssignmentMaterial_requestKey_key" ON "AssignmentMaterial"("requestKey");
CREATE INDEX "AssignmentMaterial_assignmentId_withdrawnAt_uploadedAt_idx" ON "AssignmentMaterial"("assignmentId", "withdrawnAt", "uploadedAt");
ALTER TABLE "AssignmentMaterial" ADD CONSTRAINT "AssignmentMaterial_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AssignmentMaterial" ADD CONSTRAINT "AssignmentMaterial_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
