import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";
import {
  CryptoVaultError,
  decryptSecret,
  deserializeEnvelope,
  encryptSecret,
  fingerprintApiKey,
  hmacPhoneHash,
  serializeEnvelope,
} from "@/modules/security/crypto";
import { createLogger, redactForLogs } from "@/modules/security/logger";
import {
  PiiRedactionError,
  redactPiiForLlm,
} from "@/modules/security/pii-redactor";

const TEST_KEY = randomBytes(32).toString("base64");
const OTHER_KEY = randomBytes(32).toString("base64");
const TEST_PEPPER = randomBytes(32).toString("base64");

describe("Credential Vault (AES-256-GCM)", () => {
  it("encrypts and decrypts secrets round-trip with unique IVs", () => {
    const secret = "tms_live_secret_token_abc123";
    const env1 = encryptSecret(secret, TEST_KEY, 1);
    const env2 = encryptSecret(secret, TEST_KEY, 1);

    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toContain(secret);
    expect(decryptSecret(env1, TEST_KEY)).toBe(secret);
    expect(decryptSecret(deserializeEnvelope(serializeEnvelope(env1)), TEST_KEY)).toBe(
      secret,
    );
  });

  it("rejects decryption with wrong key or tampered auth tag", () => {
    const env = encryptSecret("sensitive-api-key", TEST_KEY);
    expect(() => decryptSecret(env, OTHER_KEY)).toThrow(CryptoVaultError);

    const tamperedTag = Buffer.from(env.authTag, "base64");
    tamperedTag[0] = (tamperedTag[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptSecret({ ...env, authTag: tamperedTag.toString("base64") }, TEST_KEY),
    ).toThrow(CryptoVaultError);
  });

  it("rejects empty plaintext and invalid key length", () => {
    expect(() => encryptSecret("", TEST_KEY)).toThrow(CryptoVaultError);
    expect(() => encryptSecret("abc", "short")).toThrow(CryptoVaultError);
  });

  it("produces deterministic normalized phone hashes and API key fingerprints", () => {
    expect(hmacPhoneHash("+91 98765-43210", TEST_PEPPER)).toBe(
      hmacPhoneHash("9876543210", TEST_PEPPER),
    );
    expect(fingerprintApiKey("key-a")).toBe(fingerprintApiKey("key-a"));
    expect(fingerprintApiKey("key-a")).not.toBe(fingerprintApiKey("key-b"));
  });
});

describe("PII Redactor (fail-closed)", () => {
  it("masks known name, phone, address, landmark, emails, and bearer tokens", () => {
    const raw =
      "Hi I am Priya Sharma, phone +91 98765 43210, email priya@example.com, address Flat 302 Shanti Apt near SBI ATM, Bearer secretToken123456";
    const result = redactPiiForLlm(raw, {
      customerName: "Priya Sharma",
      customerPhone: "98765 43210",
      addressLine1: "Flat 302 Shanti Apt",
      landmark: "SBI ATM",
    });

    expect(result.maskedText).not.toContain("Priya Sharma");
    expect(result.maskedText).not.toContain("98765 43210");
    expect(result.maskedText).not.toContain("priya@example.com");
    expect(result.maskedText).not.toContain("Flat 302 Shanti Apt");
    expect(result.maskedText).not.toContain("SBI ATM");
    expect(result.maskedText).not.toContain("secretToken123456");
    expect(result.replacements).toBeGreaterThanOrEqual(5);
  });

  it("fails closed on invalid input type", () => {
    expect(() =>
      redactPiiForLlm(null as unknown as string),
    ).toThrow(PiiRedactionError);
  });
});

describe("PII-Safe Structured Logger", () => {
  it("redacts sensitive keys and scrubs inline phone numbers and tokens", () => {
    const lines: string[] = [];
    const log = createLogger("info", (line) => lines.push(line));

    log.info("customer.event", {
      awb: "DLV100",
      customerPhone: "9876543210",
      tms_api_key: "super-secret-key",
      authorization: "Bearer abcdefgh12345",
      nested: {
        addressLine1: "12 MG Road",
        note: "Call 9876543210 urgently",
      },
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(parsed.awb).toBe("DLV100");
    expect(parsed.customerPhone).toBe("[REDACTED]");
    expect(parsed.tms_api_key).toBe("[REDACTED]");
    expect(parsed.authorization).toBe("[REDACTED]");
    expect((parsed.nested as Record<string, unknown>).addressLine1).toBe(
      "[REDACTED]",
    );
    expect((parsed.nested as Record<string, unknown>).note).not.toContain(
      "9876543210",
    );
  });

  it("scrubs Error messages safely", () => {
    const out = redactForLogs(new Error("Failed with phone 9876543210")) as {
      message: string;
    };
    expect(out.message).not.toContain("9876543210");
    expect(out.message).toContain("[PHONE]");
  });
});

describe("Server Environment Validation", () => {
  it("accepts valid env and parses ENABLE_EVAL_ENDPOINTS boolean", () => {
    const env = parseServerEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test",
      CREDENTIAL_ENCRYPTION_KEY: TEST_KEY,
      PII_HASH_PEPPER: TEST_PEPPER,
      ENABLE_EVAL_ENDPOINTS: "true",
    });
    expect(env.ENABLE_EVAL_ENDPOINTS).toBe(true);
    expect(env.TMS_RATE_LIMIT_MAX_PER_MIN).toBe(30);
    expect(env.TMS_RATE_LIMIT_SUSTAINED_PER_MIN).toBe(25);
  });

  it("rejects missing or short encryption keys and >30 rpm limits", () => {
    expect(() =>
      parseServerEnv({
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test",
        CREDENTIAL_ENCRYPTION_KEY: "too-short",
        PII_HASH_PEPPER: TEST_PEPPER,
      }),
    ).toThrow(/Invalid server environment/);

    expect(() =>
      parseServerEnv({
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test",
        CREDENTIAL_ENCRYPTION_KEY: TEST_KEY,
        PII_HASH_PEPPER: TEST_PEPPER,
        TMS_RATE_LIMIT_MAX_PER_MIN: "50",
      }),
    ).toThrow(/Invalid server environment/);
  });
});
