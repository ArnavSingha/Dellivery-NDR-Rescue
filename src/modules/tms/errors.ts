export type TmsErrorKind =
  | "RATE_LIMITED"
  | "TRANSIENT_SERVER"
  | "CLIENT_VALIDATION"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "AMBIGUOUS_TIMEOUT"
  | "NETWORK_ERROR"
  | "UNKNOWN_RESPONSE";

export interface TmsErrorOptions {
  kind: TmsErrorKind;
  message: string;
  httpStatus?: number;
  retryAfterMs?: number;
  retryable: boolean;
  ambiguous: boolean;
  cause?: unknown;
}

export class TmsError extends Error {
  public readonly kind: TmsErrorKind;
  public readonly httpStatus?: number;
  public readonly retryAfterMs?: number;
  public readonly retryable: boolean;
  public readonly ambiguous: boolean;

  constructor(options: TmsErrorOptions) {
    super(options.message, { cause: options.cause });
    this.name = "TmsError";
    this.kind = options.kind;
    this.httpStatus = options.httpStatus;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable = options.retryable;
    this.ambiguous = options.ambiguous;
  }
}

export function classifyHttpStatus(
  status: number,
  retryAfterMs?: number,
): TmsError {
  if (status === 429) {
    return new TmsError({
      kind: "RATE_LIMITED",
      message: "TMS rate limit exceeded (429)",
      httpStatus: 429,
      retryAfterMs,
      retryable: true,
      ambiguous: false,
    });
  }
  if (status === 401 || status === 403) {
    return new TmsError({
      kind: "UNAUTHORIZED",
      message: `TMS authentication failed (${status})`,
      httpStatus: status,
      retryable: false,
      ambiguous: false,
    });
  }
  if (status === 404) {
    return new TmsError({
      kind: "NOT_FOUND",
      message: "TMS resource not found (404)",
      httpStatus: 404,
      retryable: false,
      ambiguous: false,
    });
  }
  if (status === 408) {
    return new TmsError({
      kind: "AMBIGUOUS_TIMEOUT",
      message: "TMS request timed out (408)",
      httpStatus: 408,
      retryable: true,
      ambiguous: true,
    });
  }
  if (status >= 500) {
    return new TmsError({
      kind: "TRANSIENT_SERVER",
      message: `TMS server error (${status})`,
      httpStatus: status,
      retryable: true,
      ambiguous: status === 502 || status === 504,
    });
  }
  return new TmsError({
    kind: "CLIENT_VALIDATION",
    message: `TMS rejected request (${status})`,
    httpStatus: status,
    retryable: false,
    ambiguous: false,
  });
}

export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}
