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
