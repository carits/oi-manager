-- 当前连接的运行能力属于节点实测报告，不允许管理员直接填成可执行。
ALTER TABLE "JudgeNode" ADD COLUMN "executionProfile" JSONB;
