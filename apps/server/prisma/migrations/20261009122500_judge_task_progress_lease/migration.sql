-- 六类任务持久化尝试墙钟边界；Hack 拥有独立执行令牌，不能复用数据槽 fence。
ALTER TABLE "ProblemHackAttempt" ADD COLUMN "fencingToken" TEXT, ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "ProblemHackAttempt_fencingToken_key" ON "ProblemHackAttempt"("fencingToken");
ALTER TABLE "JudgeAttempt" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
ALTER TABLE "ProblemHackAttempt" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
ALTER TABLE "ProblemDataGenerationJob" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
ALTER TABLE "CandidateEvaluationRun" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
ALTER TABLE "ProblemJudgeProgramVerificationJob" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
ALTER TABLE "QualityEvaluationJob" ADD COLUMN "executionDeadlineAt" TIMESTAMP(3);
-- 为尚未结束的旧运行记录保留原 15 分钟恢复边界；不生成结果或消费流水。
UPDATE "ProblemHackAttempt" SET "leaseExpiresAt" = "judgeStarted" + INTERVAL '15 minutes'
WHERE status IN ('judging', 'finalizing') AND "judgeStarted" IS NOT NULL;
