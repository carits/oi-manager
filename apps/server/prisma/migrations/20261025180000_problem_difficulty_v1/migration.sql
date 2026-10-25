-- 旧值只作原始证据保留，不以三档或外部来源自动发布平台等级。
ALTER TABLE "Problem"
  ADD COLUMN "difficultyStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "difficultyRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "difficultyLegacy" TEXT,
  ADD COLUMN "difficultyExternalRatings" JSONB;
UPDATE "Problem" SET "difficultyLegacy" = "difficulty" WHERE "difficulty" IS NOT NULL;
UPDATE "Problem" SET "difficultyExternalRatings" = jsonb_build_object("platform", jsonb_build_object('value', "difficulty", 'source', "platform", 'observation', 'legacy-migration-v1'))
  WHERE "difficulty" IS NOT NULL AND "platform" <> 'carits';
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_difficulty_status_check" CHECK ("difficultyStatus" IN ('PENDING','SUGGESTED','CONFIRMED','REVIEW_REQUIRED')),
  ADD CONSTRAINT "Problem_difficulty_revision_check" CHECK ("difficultyRevision" >= 0),
  ADD CONSTRAINT "Problem_difficulty_confirmed_check" CHECK ("difficultyStatus" <> 'CONFIRMED' OR ("difficulty" IS NOT NULL AND "difficulty" ~ '^D([0-9]|1[0-4])$'));
CREATE INDEX "Problem_difficultyStatus_difficulty_idx" ON "Problem"("difficultyStatus", "difficulty");
CREATE TABLE "ProblemDifficultyStandard" (
  "version" TEXT PRIMARY KEY,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "definitionSnapshot" JSONB NOT NULL,
  "publicationEvidence" JSONB,
  "publishedAt" TIMESTAMP(3),
  "publishedBy" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProblemDifficultyStandard_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED')),
  CONSTRAINT "ProblemDifficultyStandard_publication_check" CHECK ("status" <> 'PUBLISHED' OR ("publishedAt" IS NOT NULL AND "publishedBy" IS NOT NULL AND "publicationEvidence" IS NOT NULL))
);
INSERT INTO "ProblemDifficultyStandard"("version", "definitionSnapshot") VALUES ('1.0', '[{"code":"D0","name":"入门预备","definition":"基本代码结构、固定输出、简单输入、变量与类型练习","boundary":"需要多步推理的题不应归入此级"},{"code":"D1","name":"入门","definition":"简单公式、表达式、直接数值计算","boundary":"不能仅因代码短就判为入门"},{"code":"D2","name":"入门进阶","definition":"多分支、循环计数、简单累加、直接模拟","boundary":"基础语法组合，不涉及复杂建模"},{"code":"D3","name":"普及−","definition":"线性扫描、简单枚举、基础数组与字符串处理","boundary":"从语法组合进入将题意转为明确算法过程"},{"code":"D4","name":"普及","definition":"常见基础算法、典型边界处理、基础数学、枚举与模拟组合","boundary":"主动选择常见方法并处理典型边界"},{"code":"D5","name":"普及+","definition":"基础递推、初级搜索、简单贪心、入门数据结构，需要一定推导","boundary":"由单一常见方法进入组合、优化或推导"},{"code":"D6","name":"提高−","definition":"识别算法适用条件、基础 DP、二分答案入门、图遍历及常见优化","boundary":"需要独立识别模型及适用条件，套模板不等于提高"},{"code":"D7","name":"提高","definition":"独立构造常见进阶模型，理解状态、转移或结构性质","boundary":"由模型应用进入独立构造，不仅看算法名称"},{"code":"D8","name":"提高+","definition":"多步骤推导、算法组合、复杂状态转移或非平凡优化","boundary":"由单个进阶模型进入复杂组合或非平凡优化"},{"code":"D9","name":"省选−","definition":"高级算法的标准应用，较复杂图论、数据结构或 DP","boundary":"提高综合设计之上具有高级算法门槛与更长证明链"},{"code":"D10","name":"省选","definition":"多个关键步骤的独立设计、复杂优化和严格论证","boundary":"由高级算法标准应用进入多个关键步骤的独立设计"},{"code":"D11","name":"省选+","definition":"抽象建模、关键性质发现、复杂证明与较长推理链","boundary":"复杂组合之上需要关键性质发现与高难度证明"},{"code":"D12","name":"NOI−","definition":"复杂约束下的高阶建模、算法组合和复杂度分析","boundary":"省选复杂设计之上需要更深层综合建模与约束分析"},{"code":"D13","name":"NOI","definition":"深层性质发现、非显然转化、多个关键引理与综合设计","boundary":"必须指出更难发现的核心突破与关键转化"},{"code":"D14","name":"NOI+/CTS","definition":"极高难度综合问题、深层结构、复杂理论推导或证明","boundary":"须有完整解法证据，推导、证明或理论综合难度明显更高"}]');
CREATE TABLE "ProblemDifficultyEvaluation" (
  "id" SERIAL PRIMARY KEY,
  "problemId" INTEGER NOT NULL REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorUsername" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "level" TEXT,
  "status" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "standardVersion" TEXT NOT NULL REFERENCES "ProblemDifficultyStandard"("version") ON DELETE RESTRICT ON UPDATE CASCADE,
  "reason" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "beforeSnapshot" JSONB NOT NULL,
  "afterSnapshot" JSONB NOT NULL,
  "requestHash" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProblemDifficultyEvaluation_level_check" CHECK ("level" IS NULL OR "level" ~ '^D([0-9]|1[0-4])$'),
  CONSTRAINT "ProblemDifficultyEvaluation_action_check" CHECK ("action" IN ('SUGGEST','CONFIRM','REVIEW_REQUIRED','CALIBRATE')),
  CONSTRAINT "ProblemDifficultyEvaluation_method_check" CHECK ("method" IN ('MANUAL','RULE','AI') AND ("action" = 'SUGGEST' OR "method" = 'MANUAL')),
  CONSTRAINT "ProblemDifficultyEvaluation_status_check" CHECK ("status" IN ('PENDING','SUGGESTED','CONFIRMED','REVIEW_REQUIRED')),
  CONSTRAINT "ProblemDifficultyEvaluation_reason_check" CHECK (length(btrim("reason")) > 0),
  CONSTRAINT "ProblemDifficultyEvaluation_target_check" CHECK ("action" = 'REVIEW_REQUIRED' OR "level" IS NOT NULL)
);
CREATE INDEX "ProblemDifficultyEvaluation_problemId_id_idx" ON "ProblemDifficultyEvaluation"("problemId", "id");
CREATE INDEX "ProblemDifficultyEvaluation_standardVersion_action_idx" ON "ProblemDifficultyEvaluation"("standardVersion", "action");
CREATE OR REPLACE FUNCTION "problem_difficulty_evaluation_immutable"() RETURNS TRIGGER AS $difficulty$
BEGIN RAISE EXCEPTION 'ProblemDifficultyEvaluation is append-only'; END;
$difficulty$ LANGUAGE plpgsql;
CREATE TRIGGER "ProblemDifficultyEvaluation_prevent_mutation" BEFORE UPDATE OR DELETE ON "ProblemDifficultyEvaluation"
  FOR EACH ROW EXECUTE FUNCTION "problem_difficulty_evaluation_immutable"();
CREATE OR REPLACE FUNCTION "problem_difficulty_standard_immutable"() RETURNS TRIGGER AS $difficulty$
BEGIN
  IF OLD."status" = 'PUBLISHED' THEN RAISE EXCEPTION 'Published difficulty standard is immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Difficulty standards cannot be deleted'; END IF;
  RETURN NEW;
END;
$difficulty$ LANGUAGE plpgsql;
CREATE TRIGGER "ProblemDifficultyStandard_prevent_mutation" BEFORE UPDATE OR DELETE ON "ProblemDifficultyStandard"
  FOR EACH ROW EXECUTE FUNCTION "problem_difficulty_standard_immutable"();
