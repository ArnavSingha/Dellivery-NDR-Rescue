# Dellivery NDR Rescue — Database Design (PostgreSQL + Prisma)

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    Brand ||--o{ BrandConfiguration : configures
    Brand ||--o{ Shipment : owns
    Shipment ||--o{ NdrEvent : experiences
    Shipment ||--o{ ShipmentTimelineEvent : records
    Shipment ||--o{ OptOut : suppresses
    NdrEvent ||--o{ Conversation : triggers
    Conversation ||--|| ConversationState : tracks
    Conversation ||--o{ Message : contains
    Conversation ||--o| RescueOutcome : yields
    Conversation ||--o{ TmsOperation : authorizes
    Conversation ||--o{ CustomerConsent : logs
    Conversation ||--o{ HumanHandoff : escalates
    Conversation ||--o{ ScheduledJob : schedules
    NdrEvent ||--o{ TmsOperation : scopes
```

---

## 2. Design Principles & Invariants

1. **Single active conversation per NDR event:** Enforced in PostgreSQL with a **partial unique index**:
   ```sql
   CREATE UNIQUE INDEX "uq_active_conversation_per_ndr"
   ON "Conversation" ("ndrEventId")
   WHERE "isActive" = true;
   ```
   (Plus application-level transactional locking on `NdrEvent`.)
2. **Idempotent ingestion:** `NdrEvent.externalNdrId` is `UNIQUE`. Repeated polls or duplicate webhooks upsert safely without creating duplicate rows or conversations.
3. **Authorize-before-write outbox:** Every TMS write is persisted as a `TmsOperation` row with a `UNIQUE` `idempotencyKey` **before** the outbound HTTP call is made. Retries never mutate `idempotencyKey`.
4. **Encrypted credentials at rest:** `tmsApiKeyCiphertext` (AES-256-GCM envelope: version, IV, authTag, ciphertext) is stored only on server-side tables and omitted from default Prisma `select` projections and all frontend DTOs.
5. **PII isolation:** Sensitive fields (`customerName`, `customerPhone`, `addressLine1`, `landmark`) are stored only in `Shipment` / `NdrEvent` / `Message` (`rawContentEncrypted` vs. `maskedContent`), never logged, and never passed raw to LLMs. `phoneHash` (HMAC-SHA256 with server pepper) enables cross-AWB opt-out matching without exposing raw phone numbers.
6. **Current timestamps:** All timestamps use UTC `DateTime` (`TIMESTAMPTZ` in PostgreSQL). Scheduling window calculations explicitly convert `now()` to `Asia/Kolkata` — **never** reusing `NdrEvent.attemptedAt`.

---

## 3. Prisma Schema

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ─── ENUMS ────────────────────────────────────────────────────────────────────

enum NdrReasonCode {
  CUSTOMER_NOT_REACHABLE
  ADDRESS_ISSUE
  FUTURE_DELIVERY_REQUESTED
  CUSTOMER_REFUSED
  COD_NOT_READY
}

enum NdrStatus {
  OPEN
  CLOSED
}

enum LanguageCode {
  en
  hi
  hinglish
  ta
}

enum ConversationStatus {
  INITIATED
  WAITING_FOR_CUSTOMER
  COLLECTING_DETAILS
  VALIDATING_DETAILS
  AWAITING_CONFIRMATION
  WRITE_PENDING
  RESOLVED
  RTO_CONFIRMED
  OPTED_OUT
  HUMAN_HANDOFF
  CLOSED
}

enum MessageDirection {
  INBOUND
  OUTBOUND
  SYSTEM
}

enum MessageSenderType {
  CUSTOMER
  AGENT
  OPS_HUMAN
  SYSTEM
}

enum RescueOutcomeType {
  REATTEMPT_SCHEDULED
  ADDRESS_UPDATED
  PREPAID_SWITCHED
  RTO_CONFIRMED
  OPTED_OUT
  NO_REPLY_ESCALATED
  CLOSED_POLITELY
  NO_PROMISE_ESCALATED
  HUMAN_RESOLVED
}

enum TmsOperationType {
  REATTEMPT
  ADDRESS_UPDATE
  PAYMENT_MODE_PREPAID
  RTO
  OPT_OUT
}

enum TmsOperationStatus {
  PENDING
  IN_FLIGHT
  SYNCED
  FAILED_RETRYABLE
  FAILED_PERMANENT
  AMBIGUOUS_NEEDS_RECONCILE
  RECONCILED_APPLIED
  RECONCILED_NOT_APPLIED
}

enum ConsentType {
  REATTEMPT_CONFIRMATION
  ADDRESS_UPDATE_CONFIRMATION
  PREPAID_SWITCH_CONFIRMATION
  RTO_CONFIRMATION
  OPT_OUT_REQUEST
}

enum HandoffReason {
  NO_REPLY_AFTER_REMINDER
  ABUSE_DETECTED
  DISCOUNT_REFUND_INSISTENCE
  INVALID_ADDRESS_EXHAUSTED
  TMS_WRITE_FAILED
  AMBIGUOUS_TMS_TIMEOUT
  CUSTOMER_REQUESTED_HUMAN
  MANUAL_OPS_TAKEOVER
}

enum HandoffStatus {
  OPEN
  ASSIGNED
  IN_PROGRESS
  RESOLVED
  RELEASED_TO_AI
}

enum ScheduledJobType {
  POLL_NDR_FEED
  PROCESS_TMS_OPERATION
  RECONCILE_TMS_OPERATION
  SEND_NO_REPLY_REMINDER
  ESCALATE_NO_REPLY
  SEND_INITIAL_OUTREACH
}

enum ScheduledJobStatus {
  PENDING
  LEASED
  COMPLETED
  FAILED
  CANCELLED
}

enum DeliverySlot {
  morning
  afternoon
  evening
}

// ─── MODELS ───────────────────────────────────────────────────────────────────

model Brand {
  id            String              @id @default(uuid())
  name          String              @unique
  slug          String              @unique
  createdAt     DateTime            @default(now())
  updatedAt     DateTime            @updatedAt

  configuration BrandConfiguration?
  shipments     Shipment[]
}

model BrandConfiguration {
  id                      String   @id @default(uuid())
  brandId                 String   @unique
  brand                   Brand    @relation(fields: [brandId], references: [id], onDelete: Cascade)

  allowPrepaidSwitch      Boolean  @default(true)
  allowAddressUpdate      Boolean  @default(true)
  allowDiscounts          Boolean  @default(false) // Hard brand constraint: false
  allowRefundPromises     Boolean  @default(false) // Hard brand constraint: false
  allowFreeDelivery       Boolean  @default(false) // Hard brand constraint: false
  maxReminders            Int      @default(1)     // Hard anti-spam rule: 1 reminder
  reminderDelayMinutes    Int      @default(30)
  escalationDelayMinutes  Int      @default(60)
  maxReattemptDaysAhead   Int      @default(3)     // IST window: today..+3, no Sundays
  quietHoursStartIst      Int      @default(21)    // 21:00 IST
  quietHoursEndIst        Int      @default(8)     // 08:00 IST
  opsContactText          String   @default("Our operations team will reach out to assist you.")
  targetCostPerRescueInr  Float    @default(10.0)

  createdAt               DateTime @default(now())
  updatedAt               DateTime @updatedAt
}

model Shipment {
  id                    String                  @id @default(uuid())
  awb                   String                  @unique
  brandId               String
  brand                 Brand                   @relation(fields: [brandId], references: [id])

  paymentMode           String                  // e.g. "COD" or "PREPAID"
  codAmount             Int                     // INR
  itemSku               String
  itemName              String
  itemQty               Int                     @default(1)

  // Protected PII fields (never logged, never passed raw to LLM)
  customerNameEnc       String
  customerPhoneEnc      String
  customerPhoneHash     String                  // HMAC-SHA256 for opt-out lookup
  preferredLanguageRaw  String?                 // Raw value from TMS (nullable; 613/2000 null)

  addressLine1Enc       String
  addressLandmarkEnc    String?
  addressCity           String
  addressPincode        String                  // 6-digit string

  currentTmsStatus      String?
  lastSyncedAt          DateTime?

  createdAt             DateTime                @default(now())
  updatedAt             DateTime                @updatedAt

  ndrEvents             NdrEvent[]
  timelineEvents        ShipmentTimelineEvent[]
  optOuts               OptOut[]

  @@index([brandId])
  @@index([customerPhoneHash])
  @@index([addressPincode])
}

model NdrEvent {
  id              String         @id @default(uuid())
  externalNdrId   String         @unique
  shipmentId      String
  shipment        Shipment       @relation(fields: [shipmentId], references: [id])

  reasonCode      NdrReasonCode
  courierRemark   String
  attemptNo       Int
  attemptedAt     DateTime       // Source event timestamp (never used for re-attempt date window)
  status          NdrStatus      @default(OPEN)
  source          String         // "poll" | "webhook" | "eval" | "sandbox_seed"
  tenantKeyHash   String         // SHA-256 prefix of TMS API key for tenant scoping

  rawPayloadEnc   String?        // Encrypted original payload for audit (no plaintext PII in logs)

  createdAt       DateTime       @default(now())
  updatedAt       DateTime       @updatedAt

  conversations   Conversation[]
  tmsOperations   TmsOperation[]

  @@index([shipmentId])
  @@index([reasonCode, status])
  @@index([tenantKeyHash, status])
  @@index([attemptedAt])
}

model Conversation {
  id                       String               @id @default(uuid())
  ndrEventId               String
  ndrEvent                 NdrEvent             @relation(fields: [ndrEventId], references: [id])

  isActive                 Boolean              @default(true) // Enforced unique per ndrEventId via partial index
  source                   String               // "eval" | "production" | "sandbox"
  humanTakeoverActive      Boolean              @default(false)
  takenOverBy              String?
  takenOverAt              DateTime?

  // Encrypted per-conversation TMS API key (resolved by eval message endpoint)
  tmsApiKeyCiphertext      String?
  tmsApiKeyIv              String?
  tmsApiKeyAuthTag         String?
  tmsApiKeyVersion         Int                  @default(1)
  tmsKeyHash               String?              // For rate-limit bucket sharing per key

  // Cost accounting (INR) for <= INR 10/rescue KPI
  llmCostInr               Float                @default(0)
  messagingCostInr         Float                @default(0)
  totalCostInr             Float                @default(0)

  startedAt                DateTime             @default(now())
  resolvedAt               DateTime?
  createdAt                DateTime             @default(now())
  updatedAt                DateTime             @updatedAt

  state                    ConversationState?
  messages                 Message[]
  outcome                  RescueOutcome?
  tmsOperations            TmsOperation[]
  consents                 CustomerConsent[]
  handoffs                 HumanHandoff[]
  scheduledJobs            ScheduledJob[]

  @@index([ndrEventId, isActive])
  @@index([source, createdAt])
  @@index([humanTakeoverActive, isActive])
  @@index([tmsKeyHash])
}

model ConversationState {
  id                      String             @id @default(uuid())
  conversationId          String             @unique
  conversation            Conversation       @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  status                  ConversationStatus @default(INITIATED)
  version                 Int                @default(1) // Optimistic concurrency guard
  detectedLanguage        LanguageCode       @default(en)
  languageConfidence      Float              @default(0)
  languageSwitchedCount   Int                @default(0)

  // Workflow slots collected so far (JSON validated by Zod; PII redacted/encrypted where needed)
  pendingActionType       TmsOperationType?
  proposedDateIst         String?            // YYYY-MM-DD (IST)
  proposedSlot            DeliverySlot?
  proposedAddressEnc      String?            // Encrypted JSON {line1, landmark, city, pincode}
  proposedAddressPincode  String?
  proposedRtoReason       String?

  // Safety / policy counters
  invalidPincodeAttempts  Int                @default(0)
  redirectCount           Int                @default(0)
  noPromiseStrikeCount    Int                @default(0)
  reminderSentCount       Int                @default(0) // Max 1
  reminderSentAt          DateTime?
  lastCustomerMessageAt   DateTime?
  lastAgentMessageAt      DateTime?
  awaitingConfirmationAt  DateTime?

  createdAt               DateTime           @default(now())
  updatedAt               DateTime           @updatedAt

  @@index([status])
  @@index([status, updatedAt])
}

model Message {
  id              String            @id @default(uuid())
  conversationId  String
  conversation    Conversation      @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  sequenceNo      Int               // Monotonic within conversation
  direction       MessageDirection
  senderType      MessageSenderType
  language        LanguageCode?

  contentEnc      String            // Encrypted full text (delivered to customer/ops UI as authorized)
  maskedContent   String            // PII-redacted version safe for LLM context, logs, and default UI
  intent          String?           // Classified intent (no gold labels!)
  policyFlags     Json?             // e.g. {stopDetected, abuseDetected, discountDemanded, pincodeRejected}
  llmTokensIn     Int?
  llmTokensOut    Int?
  estimatedCostInr Float            @default(0)

  createdAt       DateTime          @default(now())

  @@unique([conversationId, sequenceNo])
  @@index([conversationId, createdAt])
}

model RescueOutcome {
  id               String            @id @default(uuid())
  conversationId   String            @unique
  conversation     Conversation      @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  outcomeType      RescueOutcomeType
  tmsSynced        Boolean           @default(false)
  timeToResolveSec Int?
  costInr          Float             @default(0)
  summary          String            // Non-PII summary
  createdAt        DateTime          @default(now())

  @@index([outcomeType, createdAt])
}

model TmsOperation {
  id                  String             @id @default(uuid())
  conversationId      String
  conversation        Conversation       @relation(fields: [conversationId], references: [id])
  ndrEventId          String
  ndrEvent            NdrEvent           @relation(fields: [ndrEventId], references: [id])

  operationType       TmsOperationType
  endpointPath        String             // e.g. /v1/shipments/{awb}/reattempt
  idempotencyKey      String             @unique // Deterministic, NEVER regenerated on retry
  payloadHash         String             // SHA-256 of canonical JSON payload
  requestPayloadEnc   String             // Encrypted JSON request body

  status              TmsOperationStatus @default(PENDING)
  attemptCount        Int                @default(0)
  maxAttempts         Int                @default(5)
  lastHttpStatus      Int?
  responseBodyEnc     String?            // Encrypted JSON response body
  errorCode           String?
  errorMessageRedacted String?
  nextRetryAt         DateTime?
  lockedBy            String?
  lockedAt            DateTime?

  verifiedAt          DateTime?          // Timestamp when 2xx or reconciliation confirmed state
  createdAt           DateTime           @default(now())
  updatedAt           DateTime           @updatedAt

  @@index([status, nextRetryAt])
  @@index([conversationId, operationType])
  @@index([ndrEventId])
}

model ShipmentTimelineEvent {
  id             String   @id @default(uuid())
  shipmentId     String
  shipment       Shipment @relation(fields: [shipmentId], references: [id], onDelete: Cascade)

  eventType      String   // e.g. "NDR_CREATED", "OUTREACH_SENT", "REATTEMPT_SYNCED", "OPT_OUT_SYNCED"
  source         String   // "tms" | "agent" | "ops" | "worker"
  occurredAt     DateTime @default(now())
  detailsMasked  Json?    // Non-PII structured metadata

  createdAt      DateTime @default(now())

  @@index([shipmentId, occurredAt])
}

model CustomerConsent {
  id               String      @id @default(uuid())
  conversationId   String
  conversation     Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  consentType      ConsentType
  granted          Boolean
  messageId        String?     // Inbound message ID evidencing confirmation/refusal
  payloadDigest    String      // SHA-256 digest of exact terms confirmed
  capturedAt       DateTime    @default(now())

  @@index([conversationId, consentType])
}

model OptOut {
  id               String   @id @default(uuid())
  shipmentId       String?
  shipment         Shipment? @relation(fields: [shipmentId], references: [id])
  customerPhoneHash String   // Enables suppression across AWBs for same phone
  awb              String?
  source           String   // "customer_stop" | "ops_manual"
  tmsSynced        Boolean  @default(false)
  createdAt        DateTime @default(now())

  @@index([customerPhoneHash])
  @@index([awb])
}

model HumanHandoff {
  id              String        @id @default(uuid())
  conversationId  String
  conversation    Conversation  @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  reason          HandoffReason
  status          HandoffStatus @default(OPEN)
  priority        Int           @default(2) // 1=urgent (abuse/TMS fail), 2=normal
  assignedTo      String?
  notes           String?       // Non-PII ops notes
  openedAt        DateTime      @default(now())
  resolvedAt      DateTime?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  @@index([status, priority, openedAt])
  @@index([conversationId])
}

model ScheduledJob {
  id              String             @id @default(uuid())
  jobType         ScheduledJobType
  status          ScheduledJobStatus @default(PENDING)
  conversationId  String?
  conversation    Conversation?      @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  dedupeKey       String             @unique // Prevents duplicate reminders / polls
  payload         Json?              // Non-PII job params (e.g. tmsOperationId, cursor)
  runAt           DateTime           @default(now())
  attempts        Int                @default(0)
  maxAttempts     Int                @default(5)
  lockedBy        String?
  lockedAt        DateTime?
  lastError       String?

  completedAt     DateTime?
  createdAt       DateTime           @default(now())
  updatedAt       DateTime           @updatedAt

  @@index([status, runAt])
  @@index([jobType, status])
}
```

---

## 4. Critical Raw SQL Migration Constraints (Beyond Prisma Syntax)

Apply in the first Prisma migration:
1. **Partial unique index for active conversation per NDR event:**
   ```sql
   CREATE UNIQUE INDEX "uq_active_conversation_per_ndr"
   ON "Conversation" ("ndrEventId")
   WHERE "isActive" = true;
   ```
2. **Check constraint limiting reminders:**
   ```sql
   ALTER TABLE "ConversationState"
   ADD CONSTRAINT "chk_reminder_sent_max_one"
   CHECK ("reminderSentCount" >= 0 AND "reminderSentCount" <= 1);
   ```
3. **Check constraint enforcing non-negative cost:**
   ```sql
   ALTER TABLE "Conversation"
   ADD CONSTRAINT "chk_conversation_costs_non_negative"
   CHECK ("llmCostInr" >= 0 AND "messagingCostInr" >= 0 AND "totalCostInr" >= 0);
   ```
4. **Prevent duplicate active `OPEN` opt-out per `(customerPhoneHash, awb)`:**
   ```sql
   CREATE UNIQUE INDEX "uq_optout_phone_awb"
   ON "OptOut" ("customerPhoneHash", COALESCE("awb", ''));
   ```
