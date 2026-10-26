-- 独立保存比赛题目 IO；历史提交、评测及现有比赛题目均不回写。
ALTER TABLE "ContestProblem" ADD COLUMN "submissionIo" JSONB;
