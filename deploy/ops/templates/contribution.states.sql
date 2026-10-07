BEGIN READ ONLY;
SET LOCAL statement_timeout='3s';
SET LOCAL lock_timeout='250ms';
SELECT * FROM oi_ops.contribution_states WHERE id = :'contributionId' LIMIT 200;
COMMIT;
