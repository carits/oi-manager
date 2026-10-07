BEGIN READ ONLY;
SET LOCAL statement_timeout='3s';
SET LOCAL lock_timeout='250ms';
SET LOCAL idle_in_transaction_session_timeout='5s';
SELECT * FROM oi_ops.submission_lifecycle WHERE submission_id = :'submissionId'::integer ORDER BY queued_at DESC, claimed_at DESC LIMIT 200;
COMMIT;
