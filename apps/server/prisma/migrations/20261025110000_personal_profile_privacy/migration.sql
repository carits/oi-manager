-- 为个人主页保存可公开内容的开关，默认保持现有公开行为
ALTER TABLE "PersonalProfile"
  ADD COLUMN "privacySettings" JSONB NOT NULL DEFAULT '{}'::jsonb;