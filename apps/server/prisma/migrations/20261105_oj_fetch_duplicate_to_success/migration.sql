-- An existing problem means the fetch operation has a usable result.
-- Keep the job in the successful terminal state instead of exposing a
-- separate duplicate state in the queue.
UPDATE "OjFetchJob"
SET
  status = 'success',
  message = CASE
    WHEN message IS NULL OR BTRIM(message) = '' THEN '题面已存在，任务已完成'
    ELSE message
  END,
  "updatedAt" = NOW()
WHERE status = 'duplicate';
