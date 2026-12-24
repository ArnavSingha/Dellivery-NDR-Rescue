-- Custom PostgreSQL constraints beyond Prisma schema syntax

-- 1. Prevent multiple active rescue conversations for one NDR event
CREATE UNIQUE INDEX "uq_active_conversation_per_ndr"
ON "Conversation" ("ndrEventId")
WHERE "isActive" = true;

-- 2. Anti-spam guarantee: at most 1 reminder per conversation
ALTER TABLE "ConversationState"
ADD CONSTRAINT "chk_reminder_sent_max_one"
CHECK ("reminderSentCount" >= 0 AND "reminderSentCount" <= 1);

-- 3. Non-negative cost tracking
ALTER TABLE "Conversation"
ADD CONSTRAINT "chk_conversation_costs_non_negative"
CHECK ("llmCostInr" >= 0 AND "messagingCostInr" >= 0 AND "totalCostInr" >= 0);

-- 4. Prevent duplicate opt-out rows per (customerPhoneHash, awb)
CREATE UNIQUE INDEX "uq_optout_phone_awb"
ON "OptOut" ("customerPhoneHash", COALESCE("awb", ''));
