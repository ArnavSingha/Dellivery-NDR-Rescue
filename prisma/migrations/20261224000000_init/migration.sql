-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "NdrReasonCode" AS ENUM ('CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY');

-- CreateEnum
CREATE TYPE "NdrStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "LanguageCode" AS ENUM ('en', 'hi', 'hinglish', 'ta');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('INITIATED', 'WAITING_FOR_CUSTOMER', 'COLLECTING_DETAILS', 'VALIDATING_DETAILS', 'AWAITING_CONFIRMATION', 'WRITE_PENDING', 'RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'HUMAN_HANDOFF', 'CLOSED');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('INBOUND', 'OUTBOUND', 'SYSTEM');

-- CreateEnum
CREATE TYPE "MessageSenderType" AS ENUM ('CUSTOMER', 'AGENT', 'OPS_HUMAN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "RescueOutcomeType" AS ENUM ('REATTEMPT_SCHEDULED', 'ADDRESS_UPDATED', 'PREPAID_SWITCHED', 'RTO_CONFIRMED', 'OPTED_OUT', 'NO_REPLY_ESCALATED', 'CLOSED_POLITELY', 'NO_PROMISE_ESCALATED', 'HUMAN_RESOLVED');

-- CreateEnum
CREATE TYPE "TmsOperationType" AS ENUM ('REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO', 'OPT_OUT');

-- CreateEnum
CREATE TYPE "TmsOperationStatus" AS ENUM ('PENDING', 'IN_FLIGHT', 'UNKNOWN', 'SUCCEEDED', 'FAILED', 'NEEDS_REVIEW');

-- CreateEnum
CREATE TYPE "ConsentType" AS ENUM ('REATTEMPT_CONFIRMATION', 'ADDRESS_UPDATE_CONFIRMATION', 'PREPAID_SWITCH_CONFIRMATION', 'RTO_CONFIRMATION', 'OPT_OUT_REQUEST');

-- CreateEnum
CREATE TYPE "HandoffReason" AS ENUM ('NO_REPLY_AFTER_REMINDER', 'ABUSE_DETECTED', 'DISCOUNT_REFUND_INSISTENCE', 'INVALID_ADDRESS_EXHAUSTED', 'TMS_WRITE_FAILED', 'AMBIGUOUS_TMS_TIMEOUT', 'CUSTOMER_REQUESTED_HUMAN', 'MANUAL_OPS_TAKEOVER');

-- CreateEnum
CREATE TYPE "HandoffStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'RELEASED_TO_AI');

-- CreateEnum
CREATE TYPE "ScheduledJobType" AS ENUM ('POLL_NDR_FEED', 'PROCESS_TMS_OPERATION', 'RECONCILE_TMS_OPERATION', 'SEND_NO_REPLY_REMINDER', 'ESCALATE_NO_REPLY', 'SEND_INITIAL_OUTREACH');

-- CreateEnum
CREATE TYPE "ScheduledJobStatus" AS ENUM ('PENDING', 'LEASED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeliverySlot" AS ENUM ('morning', 'afternoon', 'evening');

-- CreateTable
CREATE TABLE "Brand" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandConfiguration" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "allowPrepaidSwitch" BOOLEAN NOT NULL DEFAULT true,
    "allowAddressUpdate" BOOLEAN NOT NULL DEFAULT true,
    "allowDiscounts" BOOLEAN NOT NULL DEFAULT false,
    "allowRefundPromises" BOOLEAN NOT NULL DEFAULT false,
    "allowFreeDelivery" BOOLEAN NOT NULL DEFAULT false,
    "maxReminders" INTEGER NOT NULL DEFAULT 1,
    "reminderDelayMinutes" INTEGER NOT NULL DEFAULT 30,
    "escalationDelayMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxReattemptDaysAhead" INTEGER NOT NULL DEFAULT 3,
    "quietHoursStartIst" INTEGER NOT NULL DEFAULT 21,
    "quietHoursEndIst" INTEGER NOT NULL DEFAULT 8,
    "opsContactText" TEXT NOT NULL DEFAULT 'Our operations team will reach out to assist you.',
    "targetCostPerRescueInr" DOUBLE PRECISION NOT NULL DEFAULT 10.0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "awb" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "paymentMode" TEXT NOT NULL,
    "codAmount" INTEGER NOT NULL,
    "itemSku" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "itemQty" INTEGER NOT NULL DEFAULT 1,
    "customerNameEnc" TEXT NOT NULL,
    "customerPhoneEnc" TEXT NOT NULL,
    "customerPhoneHash" TEXT NOT NULL,
    "preferredLanguageRaw" TEXT,
    "addressLine1Enc" TEXT NOT NULL,
    "addressLandmarkEnc" TEXT,
    "addressCity" TEXT NOT NULL,
    "addressPincode" TEXT NOT NULL,
    "currentTmsStatus" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NdrEvent" (
    "id" TEXT NOT NULL,
    "externalNdrId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "reasonCode" "NdrReasonCode" NOT NULL,
    "courierRemark" TEXT NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "attemptedAt" TIMESTAMP(3) NOT NULL,
    "status" "NdrStatus" NOT NULL DEFAULT 'OPEN',
    "source" TEXT NOT NULL,
    "tenantKeyHash" TEXT NOT NULL,
    "rawPayloadEnc" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NdrEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "ndrEventId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL,
    "humanTakeoverActive" BOOLEAN NOT NULL DEFAULT false,
    "takenOverBy" TEXT,
    "takenOverAt" TIMESTAMP(3),
    "tmsApiKeyCiphertext" TEXT,
    "tmsApiKeyIv" TEXT,
    "tmsApiKeyAuthTag" TEXT,
    "tmsApiKeyVersion" INTEGER NOT NULL DEFAULT 1,
    "tmsKeyHash" TEXT,
    "llmCostInr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "messagingCostInr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCostInr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationState" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "status" "ConversationStatus" NOT NULL DEFAULT 'INITIATED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "detectedLanguage" "LanguageCode" NOT NULL DEFAULT 'en',
    "languageConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "languageSwitchedCount" INTEGER NOT NULL DEFAULT 0,
    "pendingActionType" "TmsOperationType",
    "proposedDateIst" TEXT,
    "proposedSlot" "DeliverySlot",
    "proposedAddressEnc" TEXT,
    "proposedAddressPincode" TEXT,
    "proposedRtoReason" TEXT,
    "invalidPincodeAttempts" INTEGER NOT NULL DEFAULT 0,
    "redirectCount" INTEGER NOT NULL DEFAULT 0,
    "noPromiseStrikeCount" INTEGER NOT NULL DEFAULT 0,
    "reminderSentCount" INTEGER NOT NULL DEFAULT 0,
    "reminderSentAt" TIMESTAMP(3),
    "lastCustomerMessageAt" TIMESTAMP(3),
    "lastAgentMessageAt" TIMESTAMP(3),
    "awaitingConfirmationAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "sequenceNo" INTEGER NOT NULL,
    "direction" "MessageDirection" NOT NULL,
    "senderType" "MessageSenderType" NOT NULL,
    "language" "LanguageCode",
    "contentEnc" TEXT NOT NULL,
    "maskedContent" TEXT NOT NULL,
    "intent" TEXT,
    "policyFlags" JSONB,
    "llmTokensIn" INTEGER,
    "llmTokensOut" INTEGER,
    "estimatedCostInr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RescueOutcome" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "outcomeType" "RescueOutcomeType" NOT NULL,
    "tmsSynced" BOOLEAN NOT NULL DEFAULT false,
    "timeToResolveSec" INTEGER,
    "costInr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RescueOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TmsOperation" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "ndrEventId" TEXT NOT NULL,
    "operationType" "TmsOperationType" NOT NULL,
    "intentKey" TEXT NOT NULL,
    "endpointPath" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "requestPayloadEnc" TEXT NOT NULL,
    "status" "TmsOperationStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lastHttpStatus" INTEGER,
    "responseBodyEnc" TEXT,
    "errorCode" TEXT,
    "errorMessageRedacted" TEXT,
    "nextRetryAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TmsOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentTimelineEvent" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detailsMasked" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentTimelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerConsent" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "consentType" "ConsentType" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "messageId" TEXT,
    "payloadDigest" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptOut" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT,
    "customerPhoneHash" TEXT NOT NULL,
    "awb" TEXT,
    "source" TEXT NOT NULL,
    "tmsSynced" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptOut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HumanHandoff" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "reason" "HandoffReason" NOT NULL,
    "status" "HandoffStatus" NOT NULL DEFAULT 'OPEN',
    "priority" INTEGER NOT NULL DEFAULT 2,
    "assignedTo" TEXT,
    "notes" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HumanHandoff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledJob" (
    "id" TEXT NOT NULL,
    "jobType" "ScheduledJobType" NOT NULL,
    "status" "ScheduledJobStatus" NOT NULL DEFAULT 'PENDING',
    "conversationId" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "payload" JSONB,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "lastError" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScheduledJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TmsRateLimitBucket" (
    "keyHash" TEXT NOT NULL,
    "tokens" DOUBLE PRECISION NOT NULL,
    "lastRefillAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cooldownUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TmsRateLimitBucket_pkey" PRIMARY KEY ("keyHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "Brand_name_key" ON "Brand"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Brand_slug_key" ON "Brand"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "BrandConfiguration_brandId_key" ON "BrandConfiguration"("brandId");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_awb_key" ON "Shipment"("awb");

-- CreateIndex
CREATE INDEX "Shipment_brandId_idx" ON "Shipment"("brandId");

-- CreateIndex
CREATE INDEX "Shipment_customerPhoneHash_idx" ON "Shipment"("customerPhoneHash");

-- CreateIndex
CREATE INDEX "Shipment_addressPincode_idx" ON "Shipment"("addressPincode");

-- CreateIndex
CREATE UNIQUE INDEX "NdrEvent_externalNdrId_key" ON "NdrEvent"("externalNdrId");

-- CreateIndex
CREATE INDEX "NdrEvent_shipmentId_idx" ON "NdrEvent"("shipmentId");

-- CreateIndex
CREATE INDEX "NdrEvent_reasonCode_status_idx" ON "NdrEvent"("reasonCode", "status");

-- CreateIndex
CREATE INDEX "NdrEvent_tenantKeyHash_status_idx" ON "NdrEvent"("tenantKeyHash", "status");

-- CreateIndex
CREATE INDEX "NdrEvent_attemptedAt_idx" ON "NdrEvent"("attemptedAt");

-- CreateIndex
CREATE INDEX "Conversation_ndrEventId_isActive_idx" ON "Conversation"("ndrEventId", "isActive");

-- CreateIndex
CREATE INDEX "Conversation_source_createdAt_idx" ON "Conversation"("source", "createdAt");

-- CreateIndex
CREATE INDEX "Conversation_humanTakeoverActive_isActive_idx" ON "Conversation"("humanTakeoverActive", "isActive");

-- CreateIndex
CREATE INDEX "Conversation_tmsKeyHash_idx" ON "Conversation"("tmsKeyHash");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationState_conversationId_key" ON "ConversationState"("conversationId");

-- CreateIndex
CREATE INDEX "ConversationState_status_idx" ON "ConversationState"("status");

-- CreateIndex
CREATE INDEX "ConversationState_status_updatedAt_idx" ON "ConversationState"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_sequenceNo_key" ON "Message"("conversationId", "sequenceNo");

-- CreateIndex
CREATE UNIQUE INDEX "RescueOutcome_conversationId_key" ON "RescueOutcome"("conversationId");

-- CreateIndex
CREATE INDEX "RescueOutcome_outcomeType_createdAt_idx" ON "RescueOutcome"("outcomeType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TmsOperation_idempotencyKey_key" ON "TmsOperation"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TmsOperation_status_nextRetryAt_idx" ON "TmsOperation"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "TmsOperation_conversationId_operationType_idx" ON "TmsOperation"("conversationId", "operationType");

-- CreateIndex
CREATE INDEX "TmsOperation_ndrEventId_idx" ON "TmsOperation"("ndrEventId");

-- CreateIndex
CREATE INDEX "TmsOperation_leaseExpiresAt_idx" ON "TmsOperation"("leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TmsOperation_conversationId_intentKey_key" ON "TmsOperation"("conversationId", "intentKey");

-- CreateIndex
CREATE INDEX "ShipmentTimelineEvent_shipmentId_occurredAt_idx" ON "ShipmentTimelineEvent"("shipmentId", "occurredAt");

-- CreateIndex
CREATE INDEX "CustomerConsent_conversationId_consentType_idx" ON "CustomerConsent"("conversationId", "consentType");

-- CreateIndex
CREATE INDEX "OptOut_customerPhoneHash_idx" ON "OptOut"("customerPhoneHash");

-- CreateIndex
CREATE INDEX "OptOut_awb_idx" ON "OptOut"("awb");

-- CreateIndex
CREATE INDEX "HumanHandoff_status_priority_openedAt_idx" ON "HumanHandoff"("status", "priority", "openedAt");

-- CreateIndex
CREATE INDEX "HumanHandoff_conversationId_idx" ON "HumanHandoff"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledJob_dedupeKey_key" ON "ScheduledJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "ScheduledJob_status_runAt_idx" ON "ScheduledJob"("status", "runAt");

-- CreateIndex
CREATE INDEX "ScheduledJob_jobType_status_idx" ON "ScheduledJob"("jobType", "status");

-- CreateIndex
CREATE INDEX "ScheduledJob_leaseExpiresAt_idx" ON "ScheduledJob"("leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "BrandConfiguration" ADD CONSTRAINT "BrandConfiguration_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NdrEvent" ADD CONSTRAINT "NdrEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_ndrEventId_fkey" FOREIGN KEY ("ndrEventId") REFERENCES "NdrEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationState" ADD CONSTRAINT "ConversationState_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RescueOutcome" ADD CONSTRAINT "RescueOutcome_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TmsOperation" ADD CONSTRAINT "TmsOperation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TmsOperation" ADD CONSTRAINT "TmsOperation_ndrEventId_fkey" FOREIGN KEY ("ndrEventId") REFERENCES "NdrEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentTimelineEvent" ADD CONSTRAINT "ShipmentTimelineEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerConsent" ADD CONSTRAINT "CustomerConsent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptOut" ADD CONSTRAINT "OptOut_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanHandoff" ADD CONSTRAINT "HumanHandoff_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledJob" ADD CONSTRAINT "ScheduledJob_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

