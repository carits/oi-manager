-- 作业不再提供“归档”生命周期。历史归档记录属于已发布成绩，统一回到 RELEASED。
-- 不删除提交、成绩、事件或题目，只收口状态语义。
UPDATE "Assignment"
SET "status" = 'RELEASED',
    "releasedAt" = COALESCE("releasedAt", "archivedAt")
WHERE "status" = 'ARCHIVED';

-- archivedAt 作为历史审计时间保留，不再用于流程判断或用户界面。
