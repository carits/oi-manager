ALTER TABLE "Problem" ADD COLUMN "personalOwnerUserId" INTEGER;
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_personalOwnerUserId_fkey"
  FOREIGN KEY ("personalOwnerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Problem_personalOwnerUserId_status_idx" ON "Problem"("personalOwnerUserId", "status");
-- 历史教师/管理员仍是原题的维护责任人。个人归属只允许从新业务入口显式创建。
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_personal_ownership_check" CHECK (
  ("libraryScope" = 'personal' AND "personalOwnerUserId" IS NOT NULL
   AND "ownerId" = "personalOwnerUserId" AND "organizationId" IS NULL
   AND "libraryKey" = 'personal:' || "personalOwnerUserId"::text AND "visibility" = 'private'
   AND "status" IN ('draft','active','archived'))
  OR ("libraryScope" <> 'personal' AND "personalOwnerUserId" IS NULL)
);
