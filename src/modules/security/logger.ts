import { redactPiiForLlm } from "./pii-redactor";

const SENSITIVE_KEY_PATTERN =
  /phone|mobile|customer.?name|address|line1|landmark|authorization|api.?key|secret|token|cipher|password|cookie|email|auth.?tag|pepper|raw.?payload/i;

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function sanitizeString(value: string): string {
  try {
    return redactPiiForLlm(value).maskedText;
  } catch {
    return "[REDACTED_UNSAFE_TEXT]";
  }
}

export function redactForLogs(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLogs(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactForLogs(v, depth + 1);
      }
    }
    return out;
  }
  return "[UNSERIALIZABLE]";
}

export interface SafeLogger {
  debug(event: string, meta?: Record<string, unknown>): void;
  info(event: string, meta?: Record<string, unknown>): void;
  warn(event: string, meta?: Record<string, unknown>): void;
  error(event: string, meta?: Record<string, unknown>): void;
}

export function createLogger(
  minLevel: LogLevel = (process.env.LOG_LEVEL as LogLevel) || "info",
  sink: (line: string) => void = (line) => console.log(line),
): SafeLogger {
  const threshold = LEVEL_WEIGHT[minLevel] ?? LEVEL_WEIGHT.info;

  const emit = (
    level: LogLevel,
    event: string,
    meta?: Record<string, unknown>,
  ) => {
    if (LEVEL_WEIGHT[level] < threshold) return;
    const entry = {
      ts: new Date().toISOString(),
      level,
      event: sanitizeString(event),
      ...(meta ? (redactForLogs(meta) as Record<string, unknown>) : {}),
    };
    sink(JSON.stringify(entry));
  };

  return {
    debug: (event, meta) => emit("debug", event, meta),
    info: (event, meta) => emit("info", event, meta),
    warn: (event, meta) => emit("warn", event, meta),
    error: (event, meta) => emit("error", event, meta),
  };
}

export const logger = createLogger();
