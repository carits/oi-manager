-- Rows created with the historical "CF<id> 题目" placeholder must be fetched
-- again so the adapter can persist the real Codeforces title.
UPDATE "OjFetchJob" j
SET
  status = 'pending',
  message = NULL,
  "attachmentStatus" = NULL,
  "updatedAt" = NOW()
FROM "Problem" p
WHERE p.platform = 'codeforces'
  AND p."problemId" = j."problemId"
  AND j.platform = 'codeforces'
  AND j.status = 'success'
  AND p.title ~ '^CF[0-9]+[A-Za-z0-9]* 题目$';
