-- 与新增枚举值分开提交，避免 PostgreSQL 在同一事务中使用未提交枚举。
ALTER TABLE "DataProduct" ALTER COLUMN "updatePolicy" SET DEFAULT 'CURRENT_SLOT';
