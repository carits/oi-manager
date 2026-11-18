ALTER TABLE "Problem" ADD COLUMN "transferReservedBytes" bigint NOT NULL DEFAULT 0
  CHECK ("transferReservedBytes" >= 0 AND ("transferReservedBytes" = 0 OR "targetPendingTransferId" IS NOT NULL));
ALTER TABLE "PersonalLibraryUsage" ADD COLUMN "reservedBytes" bigint NOT NULL DEFAULT 0
  CHECK ("reservedBytes" >= 0 AND "reservedBytes"+"usedBytes" <= 268435456);
CREATE OR REPLACE FUNCTION oi_refresh_personal_library_usage(uid integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE total bigint; reserved bigint;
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
    SELECT coalesce(n."problemId",o."problemId") id,greatest(n.bytes,o.bytes) bytes FROM data_names n FULL JOIN objects o USING ("problemId",digest)
    UNION ALL SELECT p.id,f."fileSize" FROM personal p JOIN "File" f ON f."ownerType"='problem' AND f."ownerId"=p.id::text
    UNION ALL SELECT p.id,octet_length(concat(p.title,p.description,p."solutionMarkdown",p."judgeConfig")) FROM personal p
    UNION ALL SELECT p.id,octet_length(s.content) FROM personal p JOIN "ProblemStatement" s ON s."problemId"=p.id
    UNION ALL SELECT p.id,octet_length(v.source) FROM personal p JOIN "ProblemJudgeProgramVersion" v ON v."problemId"=p.id::text
    UNION ALL SELECT p.id,octet_length(concat(d.source,d.fixtures::text)) FROM personal p JOIN "ProblemJudgeProgramDraft" d ON d."problemId"=p.id
    UNION ALL SELECT p.id,octet_length(f.fixtures::text) FROM personal p JOIN "ProblemJudgeProgramFixtureSet" f ON f."problemId"=p.id
    UNION ALL SELECT p.id,octet_length(concat(v."generatedSource",v.spec::text)) FROM personal p JOIN "ValidatorSpec" v ON v."problemId"=p.id::text
    UNION ALL SELECT p.id,octet_length(concat(v."contentMarkdown",v."referenceCode")) FROM personal p JOIN "ProblemSolution" s ON s."problemId"=p.id JOIN "ProblemSolutionVersion" v ON v."solutionId"=s.id
  ), grouped AS (SELECT id,sum(bytes) bytes FROM charges GROUP BY id)
  SELECT coalesce(sum(g.bytes),0),coalesce(sum(greatest(0,p."transferReservedBytes"-coalesce(g.bytes,0))),0)
    INTO total,reserved FROM personal p LEFT JOIN grouped g ON g.id=p.id;
  IF total + reserved > 268435456 THEN RAISE EXCEPTION 'PERSONAL_STORAGE_LIMIT' USING ERRCODE='23514'; END IF;
  UPDATE "PersonalLibraryUsage" SET "usedBytes"=total,"reservedBytes"=reserved WHERE "userId"=uid;
END $$;

CREATE TRIGGER oi_personal_quota_reservation AFTER UPDATE OF "transferReservedBytes" ON "Problem"
  FOR EACH ROW WHEN (OLD."transferReservedBytes" <> NEW."transferReservedBytes") EXECUTE FUNCTION oi_personal_quota_after_asset();
