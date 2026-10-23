-- 组织内学员主教练与协作教练关系。保留旧 headTeacherMembershipId 作为过渡投影。
ALTER TABLE "OrganizationStudentProfile"
  ADD COLUMN "coachAssignmentVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "OrganizationLearnerCoachAssignment" (
  "id" SERIAL NOT NULL,
  "organizationId" INTEGER NOT NULL,
  "learnerMembershipId" INTEGER NOT NULL,
  "coachMembershipId" INTEGER NOT NULL,
  "assignmentType" TEXT NOT NULL DEFAULT 'primary',
  "status" TEXT NOT NULL DEFAULT 'active',
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validTo" TIMESTAMP(3),
  "assignedByMembershipId" INTEGER NOT NULL,
  "reason" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationLearnerCoachAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganizationLearnerCoachAssignment_assignmentType_check" CHECK ("assignmentType" IN ('primary', 'collaborator')),
  CONSTRAINT "OrganizationLearnerCoachAssignment_status_check" CHECK ("status" IN ('active', 'ended')),
  CONSTRAINT "OrganizationLearnerCoachAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizationLearnerCoachAssignment_learnerMembershipId_fkey" FOREIGN KEY ("learnerMembershipId") REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizationLearnerCoachAssignment_coachMembershipId_fkey" FOREIGN KEY ("coachMembershipId") REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganizationLearnerCoachAssignment_assignedByMembershipId_fkey" FOREIGN KEY ("assignedByMembershipId") REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OrganizationLearnerCoachAssignment_organizationId_learnerMembershipId_status_idx" ON "OrganizationLearnerCoachAssignment"("organizationId", "learnerMembershipId", "status");
CREATE INDEX "OrganizationLearnerCoachAssignment_organizationId_coachMembershipId_status_idx" ON "OrganizationLearnerCoachAssignment"("organizationId", "coachMembershipId", "status");
CREATE INDEX "OrganizationLearnerCoachAssignment_assignedByMembershipId_idx" ON "OrganizationLearnerCoachAssignment"("assignedByMembershipId");
CREATE UNIQUE INDEX "OrganizationLearnerCoachAssignment_active_primary_unique" ON "OrganizationLearnerCoachAssignment"("organizationId", "learnerMembershipId") WHERE "status" = 'active' AND "assignmentType" = 'primary';
CREATE UNIQUE INDEX "OrganizationLearnerCoachAssignment_active_coach_unique" ON "OrganizationLearnerCoachAssignment"("organizationId", "learnerMembershipId", "coachMembershipId", "assignmentType") WHERE "status" = 'active';

-- 将仍能解析到同组织有效教师的历史主教练关系回填为 active primary。
-- 无法解析的旧值保持原样，交由离线审计报告处理，不猜测归属。
INSERT INTO "OrganizationLearnerCoachAssignment" ("organizationId", "learnerMembershipId", "coachMembershipId", "assignmentType", "status", "assignedByMembershipId", "reason")
SELECT spm."organizationId", sp."membershipId", sp."headTeacherMembershipId", 'primary', 'active', sp."headTeacherMembershipId", '历史主教练字段回填'
FROM "OrganizationStudentProfile" sp
JOIN "OrganizationMembership" spm ON spm."id" = sp."membershipId"
JOIN "OrganizationMembership" coach ON coach."id" = sp."headTeacherMembershipId"
WHERE sp."headTeacherMembershipId" IS NOT NULL
  AND spm."organizationId" = coach."organizationId"
  AND coach."status" = 'active'
  AND coach."memberRole" IN ('teacher', 'school_principal', 'organization_admin')
  AND EXISTS (SELECT 1 FROM "OrganizationTeacherProfile" tp WHERE tp."membershipId" = coach."id" AND tp."status" = 'active')
ON CONFLICT DO NOTHING;

UPDATE "OrganizationStudentProfile" sp
SET "coachAssignmentVersion" = 1
WHERE "headTeacherMembershipId" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "OrganizationLearnerCoachAssignment" a WHERE a."learnerMembershipId" = sp."membershipId" AND a."assignmentType" = 'primary' AND a."status" = 'active');
