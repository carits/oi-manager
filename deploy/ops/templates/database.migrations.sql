BEGIN READ ONLY;
SET LOCAL statement_timeout='3s';
SET LOCAL lock_timeout='250ms';
SELECT * FROM oi_ops.migrations ORDER BY started_at DESC LIMIT 200;
COMMIT;
