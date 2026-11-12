-- 清理硬切换前留下的空作业占位记录。
-- 正常取消的作业会保留 assignment.cancel 事件；没有该事件的空取消记录只可能是旧草稿占位。
DELETE FROM "Assignment" a
WHERE a."status" = 'CANCELLED'
  AND NOT EXISTS (
    SELECT 1 FROM "AssignmentRecipient" r
    WHERE r."assignmentId" = a."id" AND r."status" NOT IN ('REMOVED', 'EXEMPT')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "AssignmentEvent" e
    WHERE e."assignmentId" = a."id" AND e."type" = 'assignment.cancel'
  );
