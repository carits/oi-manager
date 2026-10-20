CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationMembershipRole_one_base_role_idx"
ON "OrganizationMembershipRole" ("membershipId")
WHERE "roleKey" IN ('student', 'teacher', 'school_principal');
