CREATE TABLE "ResourceIdMigrationMap" (
    "modelName" TEXT NOT NULL,
    "oldId" TEXT NOT NULL,
    "newId" BIGINT NOT NULL,
    "mappedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResourceIdMigrationMap_pkey" PRIMARY KEY ("modelName","oldId")
);

CREATE UNIQUE INDEX "ResourceIdMigrationMap_modelName_newId_key" ON "ResourceIdMigrationMap"("modelName", "newId");

ALTER TABLE "ResourceIdMigrationMap" ADD CONSTRAINT "ResourceIdMigrationMap_newId_positive_check" CHECK ("newId" > 0);
