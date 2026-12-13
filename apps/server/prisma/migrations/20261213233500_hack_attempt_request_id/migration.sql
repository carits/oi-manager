-- AlterTable
ALTER TABLE "ProblemHackAttempt" ADD COLUMN "requestId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ProblemHackAttempt_userId_problemId_requestId_key" ON "ProblemHackAttempt"("userId", "problemId", "requestId");
