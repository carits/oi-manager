CREATE TRIGGER oi_transfer_child_revision AFTER INSERT OR UPDATE OR DELETE ON "ProblemTestcase" FOR EACH ROW EXECUTE FUNCTION oi_transfer_child_revision();
CREATE TRIGGER oi_transfer_child_revision AFTER INSERT OR UPDATE OR DELETE ON "ProblemTagAssignment" FOR EACH ROW EXECUTE FUNCTION oi_transfer_child_revision();
CREATE TRIGGER oi_transfer_child_revision AFTER INSERT OR UPDATE OR DELETE ON "ProblemTagSource" FOR EACH ROW EXECUTE FUNCTION oi_transfer_child_revision();

CREATE FUNCTION oi_transfer_solution_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT "problemId" INTO sid FROM "ProblemSolution" WHERE id=OLD."solutionId";
    UPDATE "Problem" SET "assetRevision"="assetRevision"+1 WHERE id=sid;
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW."solutionId" <> OLD."solutionId") THEN
    SELECT "problemId" INTO sid FROM "ProblemSolution" WHERE id=NEW."solutionId";
    UPDATE "Problem" SET "assetRevision"="assetRevision"+1 WHERE id=sid;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER oi_transfer_solution_revision AFTER INSERT OR UPDATE OR DELETE ON "ProblemSolutionVersion"
 FOR EACH ROW EXECUTE FUNCTION oi_transfer_solution_revision();

CREATE FUNCTION oi_transfer_attachment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_id text; new_id text; pid bigint;
BEGIN
  IF TG_OP<>'INSERT' AND OLD."ownerType"='problem' THEN old_id:=OLD."ownerId"; END IF;
  IF TG_OP<>'DELETE' AND NEW."ownerType"='problem' THEN new_id:=NEW."ownerId"; END IF;
  FOR pid IN SELECT DISTINCT k::bigint FROM unnest(ARRAY[old_id,new_id]) AS k
     WHERE k ~ '^[1-9][0-9]{0,9}$' ORDER BY 1 LOOP
    UPDATE "Problem" SET "assetRevision"="assetRevision"+1 WHERE id=pid;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER oi_transfer_attachment_revision AFTER INSERT OR DELETE OR UPDATE OF status,"ownerId","ownerType","fileSize","sha256Hash","md5Hash",category,"isPublic","relativePath","fileName","originalName","mimeType" ON "File"
 FOR EACH ROW EXECUTE FUNCTION oi_transfer_attachment_revision();
