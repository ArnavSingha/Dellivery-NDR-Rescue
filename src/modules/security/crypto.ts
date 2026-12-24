import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

export class CryptoVaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoVaultError";
  }
}

function decodeKey32(base64Key: string, label: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new CryptoVaultError(`${label} must decode to exactly 32 bytes`);
  }
  return key;
}

export function encryptSecret(
  plaintext: string,
  base64Key: string,
  keyVersion = 1,
): EncryptedEnvelope {
  if (!plaintext) {
    throw new CryptoVaultError("Cannot encrypt empty plaintext");
  }
  const key = decodeKey32(base64Key, "CREDENTIAL_ENCRYPTION_KEY");
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

export function decryptSecret(
  envelope: EncryptedEnvelope,
  base64Key: string,
): string {
  const key = decodeKey32(base64Key, "CREDENTIAL_ENCRYPTION_KEY");
  const iv = Buffer.from(envelope.iv, "base64");
  const authTag = Buffer.from(envelope.authTag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new CryptoVaultError("Invalid encrypted envelope parameters");
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    throw new CryptoVaultError("Failed to decrypt credential envelope");
  }
}

export function serializeEnvelope(envelope: EncryptedEnvelope): string {
  return JSON.stringify(envelope);
}

export function deserializeEnvelope(serialized: string): EncryptedEnvelope {
  const parsed: unknown = JSON.parse(serialized);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as EncryptedEnvelope).ciphertext !== "string" ||
    typeof (parsed as EncryptedEnvelope).iv !== "string" ||
    typeof (parsed as EncryptedEnvelope).authTag !== "string" ||
    typeof (parsed as EncryptedEnvelope).keyVersion !== "number"
  ) {
    throw new CryptoVaultError("Malformed serialized encrypted envelope");
  }
  return parsed as EncryptedEnvelope;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacPhoneHash(phone: string, base64Pepper: string): string {
  const pepper = decodeKey32(base64Pepper, "PII_HASH_PEPPER");
  const normalizedDigits = phone.replace(/\D/g, "");
  const canonical =
    normalizedDigits.length > 10
      ? normalizedDigits.slice(-10)
      : normalizedDigits;
  return createHmac("sha256", pepper).update(canonical, "utf8").digest("hex");
}

export function fingerprintApiKey(apiKey: string): string {
  return sha256Hex(apiKey).slice(0, 24);
}
