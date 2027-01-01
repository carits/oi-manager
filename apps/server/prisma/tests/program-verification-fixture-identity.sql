-- Run on a disposable database with the previous constraint already installed.
INSERT INTO "ProblemJudgeProgramVerificationJob" ("homeIdentity") VALUES
  (NULL),
  ('{"homeJudgeId":"node1","homeEpoch":"1","connectionId":"c","processBootId":"b","dataVolumeId":"v"}');

DO $$
BEGIN
  BEGIN
    INSERT INTO "ProblemJudgeProgramVerificationJob" ("homeIdentity")
      VALUES ('{"scope":"program-fixtures","judgeId":"node1","hostId":"host1","connectionId":"c","processBootId":"b"}');
    RAISE EXCEPTION 'Expected the old constraint to reject fixture sessions';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

\ir ../migrations/20270101060000_program_verification_fixture_identity/migration.sql

DO $$
DECLARE
  good jsonb := '{"scope":"program-fixtures","judgeId":"node1","hostId":"host1","connectionId":"c","processBootId":"b"}';
  bad jsonb;
BEGIN
  INSERT INTO "ProblemJudgeProgramVerificationJob" ("homeIdentity") VALUES (good);
  IF judge_task_home_valid(good) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Fixture binding admitted by shared data-home validator';
  END IF;
  FOREACH bad IN ARRAY ARRAY[
    '[]'::jsonb, 'null'::jsonb, '{}'::jsonb,
    good - 'hostId', good - 'connectionId', good - 'processBootId', good - 'judgeId', good - 'scope',
    good || '{"scope":"other"}', good || '{"extra":1}', good || '{"connectionId":null}',
    good || '{"hostId":"invalid host"}', good || '{"processBootId":" "}', good || '{"judgeId":42}',
    good || jsonb_build_object('connectionId',repeat('a',257)),
    '{"homeJudgeId":"node1","homeEpoch":"0","connectionId":"c","processBootId":"b","dataVolumeId":"v"}'
  ] LOOP
    BEGIN
      INSERT INTO "ProblemJudgeProgramVerificationJob" ("homeIdentity") VALUES (bad);
      RAISE EXCEPTION 'Accepted invalid identity %', bad;
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
END $$;
