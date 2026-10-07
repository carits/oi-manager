BEGIN READ ONLY;
SET LOCAL statement_timeout='3s';
SET LOCAL lock_timeout='250ms';
SELECT * FROM oi_ops.infrastructure_failures WHERE observed_at >= :'since'::timestamptz ORDER BY observed_at DESC LIMIT 200;
COMMIT;
