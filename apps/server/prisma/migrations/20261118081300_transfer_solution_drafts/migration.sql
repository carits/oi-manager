CREATE TRIGGER oi_transfer_contribution_reference
  BEFORE INSERT OR UPDATE OF "problemId", status ON "SolutionContribution"
  FOR EACH ROW WHEN (NEW.status NOT IN ('PUBLISHED', 'REJECTED'))
  EXECUTE FUNCTION oi_problem_reference_guard();
