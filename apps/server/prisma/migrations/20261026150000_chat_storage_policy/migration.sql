CREATE TABLE "ChatStoragePolicy" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "globalLimitBytes" INTEGER NOT NULL DEFAULT 104857600,
    "perUserLimitBytes" INTEGER NOT NULL DEFAULT 10485760,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatStoragePolicy_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ChatStoragePolicy_singleton" CHECK ("id" = 1),
    CONSTRAINT "ChatStoragePolicy_limits" CHECK (
      "perUserLimitBytes" >= 1024 AND
      "globalLimitBytes" >= "perUserLimitBytes" AND
      "globalLimitBytes" <= 1073741824 AND "revision" > 0
    )
);
INSERT INTO "ChatStoragePolicy" ("id") VALUES (1);
CREATE TABLE "ChatMessageTombstone" (
    "conversationId" INTEGER NOT NULL,
    "senderUserId" INTEGER NOT NULL,
    "clientMessageId" TEXT NOT NULL,
    CONSTRAINT "ChatMessageTombstone_pkey" PRIMARY KEY ("conversationId", "senderUserId", "clientMessageId"),
    CONSTRAINT "ChatMessageTombstone_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "DirectConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ChatMessageTombstone_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DirectMessage_createdAt_id_idx" ON "DirectMessage" ("createdAt", "id");
