-- CreateTable
CREATE TABLE IF NOT EXISTS "PlatformProblemAccessGrant" (
    "id" SERIAL NOT NULL,
    "problemId" INTEGER NOT NULL,
    "organizationId" INTEGER NOT NULL,
    "grantedById" INTEGER,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformProblemAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PlatformProblemAccessGrant_problemId_organizationId_key" ON "PlatformProblemAccessGrant"("problemId", "organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PlatformProblemAccessGrant_organizationId_problemId_idx" ON "PlatformProblemAccessGrant"("organizationId", "problemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PlatformProblemAccessGrant_problemId_idx" ON "PlatformProblemAccessGrant"("problemId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlatformProblemAccessGrant_problemId_fkey') THEN
        ALTER TABLE "PlatformProblemAccessGrant" ADD CONSTRAINT "PlatformProblemAccessGrant_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlatformProblemAccessGrant_organizationId_fkey') THEN
        ALTER TABLE "PlatformProblemAccessGrant" ADD CONSTRAINT "PlatformProblemAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlatformProblemAccessGrant_grantedById_fkey') THEN
        ALTER TABLE "PlatformProblemAccessGrant" ADD CONSTRAINT "PlatformProblemAccessGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
