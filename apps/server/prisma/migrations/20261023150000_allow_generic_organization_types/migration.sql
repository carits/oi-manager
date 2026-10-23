-- 组织 V3：创建申请支持学校、培训机构和教练工作室三类组织。
-- 历史基线中的约束只允许 school；在不改写历史迁移的前提下追加收口迁移。
ALTER TABLE "OrganizationCreationApplication"
  DROP CONSTRAINT IF EXISTS "OrganizationCreationApplication_type_check";

ALTER TABLE "OrganizationCreationApplication"
  ADD CONSTRAINT "OrganizationCreationApplication_type_check"
  CHECK ("organizationType" IN ('school', 'training_institution', 'coach_studio'));
