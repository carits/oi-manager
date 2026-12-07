-- 记录测试数据文件及测试点对应的贡献者用户，历史空值在查询层按贡献记录与题目创建者回退解析。
ALTER TABLE "TestdataFile" ADD COLUMN "contributorUserId" INTEGER;
ALTER TABLE "ProblemTestcase" ADD COLUMN "contributorUserId" INTEGER;

CREATE INDEX "TestdataFile_contributorUserId_idx" ON "TestdataFile"("contributorUserId");
CREATE INDEX "ProblemTestcase_contributorUserId_idx" ON "ProblemTestcase"("contributorUserId");

ALTER TABLE "TestdataFile"
  ADD CONSTRAINT "TestdataFile_contributorUserId_fkey"
  FOREIGN KEY ("contributorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProblemTestcase"
  ADD CONSTRAINT "ProblemTestcase_contributorUserId_fkey"
  FOREIGN KEY ("contributorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
