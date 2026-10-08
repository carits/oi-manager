ALTER TABLE "TrainingRatingConfig" DROP CONSTRAINT "TrainingRatingConfig_pkey";
DROP INDEX "TrainingRatingConfig_contestId_key";
ALTER TABLE "TrainingRatingConfig" ADD CONSTRAINT "TrainingRatingConfig_pkey" PRIMARY KEY ("contestId");
ALTER TABLE "TrainingRatingConfig" DROP COLUMN "id";
