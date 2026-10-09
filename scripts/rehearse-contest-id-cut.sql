-- Data-layer rehearsal only. Application contracts and routes are not cut over.
BEGIN;

DO $guard$
BEGIN
  IF current_database() !~ '^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$' THEN
    RAISE EXCEPTION 'Contest ID rehearsal requires an isolated rehearsal database';
  END IF;
  IF (SELECT COUNT(*) FROM "Contest") <>
     (SELECT COUNT(*) FROM "ResourceIdMigrationMap" WHERE "modelName" = 'Contest')
     OR EXISTS (
       SELECT 1 FROM "Contest" AS contest
       LEFT JOIN "ResourceIdMigrationMap" AS mapping
         ON mapping."modelName" = 'Contest' AND mapping."oldId" = contest."id"
       WHERE mapping."newId" IS DISTINCT FROM contest."publicId"
          OR mapping."newId" < 1 OR mapping."newId" > 2147483647
     ) THEN
    RAISE EXCEPTION 'Contest publicId and persistent old/new mapping do not match';
  END IF;
END;
$guard$;

CREATE FUNCTION "_contest_numeric_id_rehearsal"(old_id TEXT) RETURNS INTEGER
LANGUAGE plpgsql STABLE STRICT AS $map$
DECLARE mapped BIGINT;
BEGIN
  SELECT "newId" INTO mapped FROM "ResourceIdMigrationMap"
  WHERE "modelName" = 'Contest' AND "oldId" = old_id;
  IF mapped IS NULL OR mapped < 1 OR mapped > 2147483647 THEN
    RAISE EXCEPTION 'No valid numeric Contest ID mapping for %', old_id;
  END IF;
  RETURN mapped::INTEGER;
END;
$map$;

ALTER TABLE "RatingRebuildJob" ALTER COLUMN "fromContestId" TYPE INTEGER
USING "_contest_numeric_id_rehearsal"("fromContestId");

CREATE TEMP TABLE contest_inbound_fkeys ON COMMIT DROP AS
SELECT constraint_record.conrelid::REGCLASS AS child_table,
       constraint_record.conname AS constraint_name,
       pg_get_constraintdef(constraint_record.oid) AS definition,
       child_attribute.attname AS column_name
FROM pg_constraint AS constraint_record
JOIN pg_attribute AS child_attribute
  ON child_attribute.attrelid = constraint_record.conrelid
 AND child_attribute.attnum = constraint_record.conkey[1]
WHERE constraint_record.contype = 'f'
  AND constraint_record.confrelid = 'public."Contest"'::REGCLASS
  AND constraint_record.connamespace = 'public'::REGNAMESPACE
  AND array_length(constraint_record.conkey, 1) = 1;

DO $constraints$
DECLARE item RECORD;
BEGIN
  IF (SELECT COUNT(*) FROM contest_inbound_fkeys) <> 16 THEN
    RAISE EXCEPTION 'Expected 16 inbound Contest foreign keys';
  END IF;
  FOR item IN SELECT * FROM contest_inbound_fkeys LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.child_table, item.constraint_name);
  END LOOP;
  FOR item IN SELECT * FROM contest_inbound_fkeys LOOP
    EXECUTE format(
      'ALTER TABLE %s ALTER COLUMN %I TYPE INTEGER USING "_contest_numeric_id_rehearsal"(%I)',
      item.child_table, item.column_name, item.column_name
    );
  END LOOP;
END;
$constraints$;

ALTER TABLE "Contest" ALTER COLUMN "id" TYPE INTEGER
USING "_contest_numeric_id_rehearsal"("id");

DO $verify$
BEGIN
  IF EXISTS (SELECT 1 FROM "Contest" WHERE "id" <> "publicId") THEN
    RAISE EXCEPTION 'Numeric Contest primary key differs from the published number';
  END IF;
END;
$verify$;

ALTER SEQUENCE "Contest_publicId_seq" OWNED BY NONE;
ALTER TABLE "Contest" DROP COLUMN "publicId";
ALTER SEQUENCE "Contest_publicId_seq" RENAME TO "Contest_id_seq";
ALTER SEQUENCE "Contest_id_seq" OWNED BY "Contest"."id";
ALTER TABLE "Contest" ALTER COLUMN "id" SET DEFAULT nextval('"Contest_id_seq"'::REGCLASS);
SELECT setval(
  '"Contest_id_seq"'::REGCLASS,
  GREATEST((SELECT COALESCE(MAX("id"), 1) FROM "Contest"), (SELECT last_value FROM "Contest_id_seq")),
  (SELECT COUNT(*) > 0 FROM "Contest")
);

DO $restore$
DECLARE item RECORD;
BEGIN
  FOR item IN SELECT * FROM contest_inbound_fkeys LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.child_table, item.constraint_name, item.definition
    );
  END LOOP;
END;
$restore$;

DROP FUNCTION "_contest_numeric_id_rehearsal"(TEXT);
COMMIT;
