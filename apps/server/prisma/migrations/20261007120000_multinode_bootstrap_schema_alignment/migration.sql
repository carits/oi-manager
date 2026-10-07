-- 对齐历史迁移完成后的结构与当前 Prisma 模型；不修改业务数据。
ALTER TABLE "ContestInvitation" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER INDEX "TrainingRoundProblemAccess_roundId_participantId_sessionProblem"
  RENAME TO "TrainingRoundProblemAccess_roundId_participantId_sessionPro_key";
