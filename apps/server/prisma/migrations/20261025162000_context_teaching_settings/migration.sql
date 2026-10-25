-- 教学用途是内容编辑者的设置，不冒充独立审核；历史记录保持不变。
ALTER TYPE "ProblemTagAssignmentSource" ADD VALUE 'TEACHER_SET';
ALTER TYPE "ProblemTagEvaluationDecision" ADD VALUE 'SET';
ALTER TYPE "ProblemTagEvaluationDecision" ADD VALUE 'REMOVED';
