-- 题目主平台必须来自平台注册表；未知值（包括 other）直接阻止迁移。
-- 兼容历史上仅大小写不同的信奥一本通平台值，不改变题目身份或题号。
UPDATE "Problem" SET "platform" = 'ybt' WHERE "platform" = 'YBT';

DO $$
DECLARE
  invalid_count bigint;
BEGIN
  SELECT count(*) INTO invalid_count
  FROM "Problem"
  WHERE "platform" NOT IN (
    'carits', 'poj', 'zoj', 'uva', 'livearchive', 'sgu', 'ural', 'hust',
    'spoj', 'hdu', 'hysbz', 'codeforces', 'gym', 'z-trening', 'aizu',
    'lightoj', 'uestc', 'nbut', 'fzu', 'csu', 'scu', 'acdream', 'codechef',
    'openj_bailian', 'openj_noi', 'openj_poj', 'kattis', 'hihocoder', 'hit',
    'hrbust', 'eijudge', 'atcoder', 'hackerrank', '51nod', 'topcoder',
    'eolymp', 'jisuanke', 'libreoj', 'uoj', 'universaloj', 'darkbzoj',
    'csg', 'csgdmoj', 'toph', 'luogu', 'baekjoon', 'qoj', 'cses', 'usaco',
    'ojuz', 'yosupo', 'yukicoder', 'vnoj', 'tlx', 'bzoj', 'kilonova',
    'szkopul', 'csacademy', 'nowcoder', 'krsu', 'codefun', 'dmoj', 'vijos',
    'ybt'
  );

  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'Problem.platform 存在 % 个未注册值；请先按来源回填为正式平台（不能使用 other）', invalid_count;
  END IF;
END $$;

ALTER TABLE "Problem"
  ADD CONSTRAINT "Problem_platform_registered_check"
  CHECK ("platform" IN (
    'carits', 'poj', 'zoj', 'uva', 'livearchive', 'sgu', 'ural', 'hust',
    'spoj', 'hdu', 'hysbz', 'codeforces', 'gym', 'z-trening', 'aizu',
    'lightoj', 'uestc', 'nbut', 'fzu', 'csu', 'scu', 'acdream', 'codechef',
    'openj_bailian', 'openj_noi', 'openj_poj', 'kattis', 'hihocoder', 'hit',
    'hrbust', 'eijudge', 'atcoder', 'hackerrank', '51nod', 'topcoder',
    'eolymp', 'jisuanke', 'libreoj', 'uoj', 'universaloj', 'darkbzoj',
    'csg', 'csgdmoj', 'toph', 'luogu', 'baekjoon', 'qoj', 'cses', 'usaco',
    'ojuz', 'yosupo', 'yukicoder', 'vnoj', 'tlx', 'bzoj', 'kilonova',
    'szkopul', 'csacademy', 'nowcoder', 'krsu', 'codefun', 'dmoj', 'vijos',
    'ybt'
  ));
