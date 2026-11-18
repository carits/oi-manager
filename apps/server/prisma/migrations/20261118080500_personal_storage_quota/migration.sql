-- 每个个人账户一行，既记录逻辑占用，也串行化上传、内容编辑和迁移写入。
CREATE TABLE "PersonalLibraryUsage" (
  "userId" integer PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  "usedBytes" bigint NOT NULL DEFAULT 0 CHECK ("usedBytes" BETWEEN 0 AND 268435456)
);

CREATE FUNCTION oi_refresh_personal_library_usage(uid integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE total bigint;
BEGIN
  IF uid IS NULL THEN RETURN; END IF;
  INSERT INTO "PersonalLibraryUsage" ("userId") VALUES(uid)
    ON CONFLICT ("userId") DO UPDATE SET "usedBytes"="PersonalLibraryUsage"."usedBytes";
  WITH personal AS MATERIALIZED (SELECT * FROM "Problem" WHERE "personalOwnerUserId"=uid),
  data_names AS (
    SELECT f."problemId",coalesce(f.sha256,'file:'||f.id::text) digest,sum(f.size::bigint) bytes
    FROM personal p JOIN "TestdataFile" f ON f."problemId"=p.id GROUP BY 1,2
  ), objects AS (
    SELECT o."problemId",o.sha256 digest,sum(o.size::bigint) bytes
    FROM personal p JOIN "TestdataObject" o ON o."problemId"=p.id GROUP BY 1,2
  ), charges AS (
    -- 文件登记与同题同哈希的底层对象重叠；没有文件名的在用快照也占空间。
    SELECT greatest(n.bytes,o.bytes) bytes FROM data_names n FULL JOIN objects o USING ("problemId",digest)
    UNION ALL SELECT f."fileSize" FROM personal p JOIN "File" f ON f."ownerType"='problem' AND f."ownerId"=p.id::text
    UNION ALL SELECT octet_length(concat(p.title,p.description,p."solutionMarkdown",p."judgeConfig")) FROM personal p
    UNION ALL SELECT octet_length(s.content) FROM personal p JOIN "ProblemStatement" s ON s."problemId"=p.id
    UNION ALL SELECT octet_length(v.source) FROM personal p JOIN "ProblemJudgeProgramVersion" v ON v."problemId"=p.id::text
    UNION ALL SELECT octet_length(concat(d.source,d.fixtures::text)) FROM personal p JOIN "ProblemJudgeProgramDraft" d ON d."problemId"=p.id
    UNION ALL SELECT octet_length(f.fixtures::text) FROM personal p JOIN "ProblemJudgeProgramFixtureSet" f ON f."problemId"=p.id
    UNION ALL SELECT octet_length(concat(v."generatedSource",v.spec::text)) FROM personal p JOIN "ValidatorSpec" v ON v."problemId"=p.id::text
    UNION ALL SELECT octet_length(concat(v."contentMarkdown",v."referenceCode")) FROM personal p JOIN "ProblemSolution" s ON s."problemId"=p.id JOIN "ProblemSolutionVersion" v ON v."solutionId"=s.id
  )
  SELECT coalesce(sum(bytes),0) INTO total FROM charges;
  IF total > 268435456 THEN RAISE EXCEPTION 'PERSONAL_STORAGE_LIMIT' USING ERRCODE='23514'; END IF;
  UPDATE "PersonalLibraryUsage" SET "usedBytes"=total WHERE "userId"=uid;
END $$;

CREATE FUNCTION oi_personal_quota_after_asset() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_ref text; new_ref text; old_owner integer; new_owner integer; uid integer;
BEGIN
  IF TG_TABLE_NAME='Problem' THEN
    IF TG_OP<>'INSERT' THEN old_owner:=OLD."personalOwnerUserId"; END IF;
    IF TG_OP<>'DELETE' THEN new_owner:=NEW."personalOwnerUserId"; END IF;
  ELSE
    IF TG_TABLE_NAME='File' THEN
      IF TG_OP<>'INSERT' AND OLD."ownerType"='problem' THEN old_ref:=OLD."ownerId"; END IF;
      IF TG_OP<>'DELETE' AND NEW."ownerType"='problem' THEN new_ref:=NEW."ownerId"; END IF;
    ELSIF TG_TABLE_NAME='ProblemSolutionVersion' THEN
      IF TG_OP<>'INSERT' THEN SELECT "problemId"::text INTO old_ref FROM "ProblemSolution" WHERE id=OLD."solutionId"; END IF;
      IF TG_OP<>'DELETE' THEN SELECT "problemId"::text INTO new_ref FROM "ProblemSolution" WHERE id=NEW."solutionId"; END IF;
    ELSE
      IF TG_OP<>'INSERT' THEN old_ref:=OLD."problemId"::text; END IF;
      IF TG_OP<>'DELETE' THEN new_ref:=NEW."problemId"::text; END IF;
    END IF;
    IF old_ref ~ '^[1-9][0-9]{0,9}$' THEN SELECT "personalOwnerUserId" INTO old_owner FROM "Problem" WHERE id=old_ref::bigint; END IF;
    IF new_ref ~ '^[1-9][0-9]{0,9}$' THEN SELECT "personalOwnerUserId" INTO new_owner FROM "Problem" WHERE id=new_ref::bigint; END IF;
  END IF;
  FOR uid IN SELECT DISTINCT u FROM unnest(ARRAY[old_owner,new_owner]) u WHERE u IS NOT NULL ORDER BY u LOOP
    PERFORM oi_refresh_personal_library_usage(uid);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "personalOwnerUserId", "title", "description", "solutionMarkdown", "judgeConfig" ON "Problem"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "fileSize", "ownerId", "ownerType" ON "File"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "size", "sha256", "problemId" ON "TestdataFile"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "size", "sha256", "problemId" ON "TestdataObject"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "content", "problemId" ON "ProblemStatement"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "source", "problemId" ON "ProblemJudgeProgramVersion"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "source", "fixtures", "problemId" ON "ProblemJudgeProgramDraft"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "fixtures", "problemId" ON "ProblemJudgeProgramFixtureSet"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "generatedSource", "spec", "problemId" ON "ValidatorSpec"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
CREATE TRIGGER oi_personal_quota AFTER INSERT OR DELETE OR UPDATE OF "contentMarkdown", "referenceCode", "solutionId" ON "ProblemSolutionVersion"
  FOR EACH ROW EXECUTE FUNCTION oi_personal_quota_after_asset();
SELECT oi_refresh_personal_library_usage("personalOwnerUserId") FROM (SELECT DISTINCT "personalOwnerUserId" FROM "Problem" WHERE "personalOwnerUserId" IS NOT NULL) owners;
