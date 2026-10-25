-- 有效内容变更只撤下当前正式展示，保留历史等级和不可变人工评价。
-- 数据库守卫覆盖普通编辑、外部同步、AI 和文件/评测配置等全部写入路径。
CREATE FUNCTION "problem_difficulty_basis_changed"() RETURNS trigger AS $$
BEGIN
  IF OLD."difficultyStatus" = 'CONFIRMED' AND ROW(
    NEW.title, NEW.description, NEW."statementType", NEW."statementPdfUrl",
    NEW."solutionType", NEW."solutionMarkdown", NEW."solutionPdfUrl",
    NEW."timeLimit", NEW."memoryLimit", NEW."judgeConfig"
  ) IS DISTINCT FROM ROW(
    OLD.title, OLD.description, OLD."statementType", OLD."statementPdfUrl",
    OLD."solutionType", OLD."solutionMarkdown", OLD."solutionPdfUrl",
    OLD."timeLimit", OLD."memoryLimit", OLD."judgeConfig"
  ) THEN
    NEW."difficultyStatus" := 'REVIEW_REQUIRED';
    NEW."difficultyRevision" := OLD."difficultyRevision" + 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Problem_difficulty_basis_changed"
BEFORE UPDATE ON "Problem"
FOR EACH ROW EXECUTE FUNCTION "problem_difficulty_basis_changed"();

CREATE FUNCTION "problem_statement_difficulty_basis_changed"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW."problemId", NEW.type, NEW.format, NEW.language, NEW.content, NEW."fileUrl", NEW."isVisible")
      IS NOT DISTINCT FROM
      ROW(OLD."problemId", OLD.type, OLD.format, OLD.language, OLD.content, OLD."fileUrl", OLD."isVisible") THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD."isVisible" THEN
      UPDATE "Problem" SET "difficultyStatus" = 'REVIEW_REQUIRED',
        "difficultyRevision" = "difficultyRevision" + 1
      WHERE id = OLD."problemId" AND "difficultyStatus" = 'CONFIRMED';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW."isVisible" THEN
      UPDATE "Problem" SET "difficultyStatus" = 'REVIEW_REQUIRED',
        "difficultyRevision" = "difficultyRevision" + 1
      WHERE id = NEW."problemId" AND "difficultyStatus" = 'CONFIRMED';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ProblemStatement_difficulty_basis_changed"
AFTER INSERT OR UPDATE OR DELETE ON "ProblemStatement"
FOR EACH ROW EXECUTE FUNCTION "problem_statement_difficulty_basis_changed"();
