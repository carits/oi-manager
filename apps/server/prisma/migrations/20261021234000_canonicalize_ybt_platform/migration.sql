-- 统一题目平台存储键；平台注册表中的键是规范的小写值。
-- 兼容历史导入产生的 YBT 重复记录：保留 ybt 主记录并迁移其题面资源与测试数据。
BEGIN;
CREATE TEMP TABLE ybt_platform_map ON COMMIT DROP AS
SELECT old.id AS source_id, canonical.id AS target_id
FROM "Problem" old
JOIN "Problem" canonical
  ON canonical."libraryKey" = old."libraryKey"
 AND canonical."problemId" = old."problemId"
 AND canonical.platform = 'ybt'
WHERE old.platform = 'YBT';

-- Submission.problemInternalId is a historical text reference without an FK.
-- Move it before deleting duplicate Problem rows so the submission ledger keeps its history.
UPDATE "Submission" s
SET "problemInternalId" = m.target_id::text,
    oj = 'ybt'
FROM ybt_platform_map m
WHERE s."problemInternalId" = m.source_id::text;

DELETE FROM "ProblemStatement" s
USING ybt_platform_map m
WHERE s."problemId" = m.source_id;

UPDATE "Problem" p
SET "sourceProblemId" = m.target_id
FROM ybt_platform_map m
WHERE p."sourceProblemId" = m.source_id;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass::text AS rel, a.attname AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'f'
      AND c.confrelid = '"Problem"'::regclass
      AND c.conrelid <> '"Problem"'::regclass
      AND c.conrelid <> '"ProblemStatement"'::regclass
      AND cardinality(c.conkey) = 1
  LOOP
    EXECUTE format(
      'UPDATE %s t SET %I = m.target_id FROM ybt_platform_map m WHERE t.%I = m.source_id',
      r.rel, r.col, r.col
    );
  END LOOP;
END $$;

UPDATE "Problem" p
SET platform = 'ybt'
WHERE platform = 'YBT'
  AND NOT EXISTS (SELECT 1 FROM ybt_platform_map m WHERE m.source_id = p.id);

DELETE FROM "Problem" p
USING ybt_platform_map m
WHERE p.id = m.source_id;

UPDATE "Problem"
SET "ojBindings" = jsonb_build_array(jsonb_build_object(
  'platform', 'ybt',
  'problemId', "problemId",
  'url', 'https://ybt.ssoier.cn/problem_show.php?pid=' || "problemId"
))::text
WHERE platform = 'ybt' AND ("ojBindings" IS NULL OR btrim("ojBindings") = '');

ALTER TABLE "Problem" DROP CONSTRAINT IF EXISTS "Problem_platform_registered_check";
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_platform_registered_check" CHECK ("platform" IN (
  'carits','poj','zoj','uva','livearchive','sgu','ural','hust','spoj','hdu','hysbz','codeforces','gym','z-trening','aizu','lightoj','uestc','nbut','fzu','csu','scu','acdream','codechef','openj_bailian','openj_noi','openj_poj','kattis','hihocoder','hit','hrbust','eijudge','atcoder','hackerrank','51nod','topcoder','eolymp','jisuanke','libreoj','uoj','universaloj','darkbzoj','csg','csgdmoj','toph','luogu','baekjoon','qoj','cses','usaco','ojuz','yosupo','yukicoder','vnoj','tlx','bzoj','kilonova','szkopul','csacademy','nowcoder','krsu','codefun','dmoj','vijos','ybt'
));
COMMIT;