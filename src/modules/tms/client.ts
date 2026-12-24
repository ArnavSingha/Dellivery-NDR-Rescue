import { fingerprintApiKey } from "@/modules/security/crypto";
import { logger } from "@/modules/security/logger";
import {
  classifyHttpStatus,
  parseRetryAfterMs,
  TmsError,
} from "./errors";
import type { TmsRateLimiter } from "./rate-limiter";
import {
  addressUpdateRequestSchema,
  type AddressUpdateRequest,
  fetchHttpTransport,
  type HttpTransport,
  ndrPageSchema,
  optOutRequestSchema,
  paymentModeRequestSchema,
  reattemptRequestSchema,
  type ReattemptRequest,
  rtoRequestSchema,
  type RtoRequest,
  type TmsNdrPage,
  type TmsRawObject,
} from "./types";

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  rateLimiter: TmsRateLimiter;
  transport?: HttpTransport;
  timeoutMs?: number;
  maxTransientRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface TmsWriteResult {
  status: number;
  body: TmsRawObject;
  attempts: number;
}

export interface ListNdrParams {
  status?: "open" | "closed";
  page?: number;
  perPage?: number;
  awb?: string;
}

function parseJsonSafe(rawText: string): TmsRawObject {
  if (!rawText.trim()) return {};
  const parsed: unknown = JSON.parse(rawText);
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    return parsed as TmsRawObject;
  }
  return { raw: parsed };
}

export function computeBackoffWithJitter(
  attempt: number,
  baseMs: number,
  maxMs: number,
  random: () => number = Math.random,
): number {
  const cap = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  return Math.ceil(cap * (0.5 + random() * 0.5));
}

export class TmsClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly keyHash: string;
  private readonly rateLimiter: TmsRateLimiter;
  private readonly transport: HttpTransport;
  private readonly timeoutMs: number;
  private readonly maxTransientRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(options: TmsClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.keyHash = fingerprintApiKey(options.apiKey);
    this.rateLimiter = options.rateLimiter;
    this.transport = options.transport ?? fetchHttpTransport;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxTransientRetries = options.maxTransientRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 400;
    this.maxBackoffMs = options.maxBackoffMs ?? 8_000;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = options.random ?? Math.random;
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    opts: {
      body?: Record<string, unknown>;
      idempotencyKey?: string;
      maxRetries?: number;
      allowRetryOnAmbiguous?: boolean;
    } = {},
  ): Promise<TmsWriteResult> {
    if (method === "POST" && !opts.idempotencyKey) {
      throw new TmsError({
        kind: "CLIENT_VALIDATION",
        message: "Idempotency-Key is mandatory for TMS write requests",
        retryable: false,
        ambiguous: false,
      });
    }

    const maxRetries = opts.maxRetries ?? this.maxTransientRetries;
    let attempt = 0;

    while (true) {
      attempt += 1;
      await this.rateLimiter.acquire(this.keyHash);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
      };
      if (method === "POST") {
        headers["Content-Type"] = "application/json";
        if (opts.idempotencyKey) {
          headers["Idempotency-Key"] = opts.idempotencyKey;
        }
      }

      try {
        const res = await this.transport({
          url: `${this.baseUrl}${path}`,
          method,
          headers,
          body: opts.body ? JSON.stringify(opts.body) : undefined,
          timeoutMs: this.timeoutMs,
        });

        const rawText = await res.text();

        if (res.status >= 200 && res.status < 300) {
          let body: TmsRawObject;
          try {
            body = parseJsonSafe(rawText);
          } catch (cause) {
            throw new TmsError({
              kind: "UNKNOWN_RESPONSE",
              message: "TMS returned non-JSON response on 2xx",
              httpStatus: res.status,
              retryable: false,
              ambiguous: method === "POST",
              cause,
            });
          }
          return { status: res.status, body, attempts: attempt };
        }

        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        const err = classifyHttpStatus(res.status, retryAfterMs);

        if (err.kind === "RATE_LIMITED") {
          const cooldown = retryAfterMs ?? 2_000;
          await this.rateLimiter.applyCooldown(this.keyHash, cooldown);
        }

        logger.warn("tms.request.error", {
          method,
          path,
          status: res.status,
          kind: err.kind,
          attempt,
          keyHash: this.keyHash,
          idempotencyKey: opts.idempotencyKey,
        });

        if (
          !err.retryable ||
          attempt > maxRetries ||
          (method === "POST" && err.ambiguous && !opts.allowRetryOnAmbiguous)
        ) {
          throw err;
        }

        const waitMs =
          err.kind === "RATE_LIMITED" && retryAfterMs !== undefined
            ? retryAfterMs
            : computeBackoffWithJitter(
                attempt,
                this.baseBackoffMs,
                this.maxBackoffMs,
                this.random,
              );
        await this.sleep(waitMs);
      } catch (err) {
        if (err instanceof TmsError) throw err;

        const isAbort =
          err instanceof Error &&
          (err.name === "AbortError" ||
            err.message.toLowerCase().includes("timeout"));

        const classified = new TmsError({
          kind: isAbort ? "AMBIGUOUS_TIMEOUT" : "NETWORK_ERROR",
          message: isAbort
            ? "TMS request timed out"
            : "TMS network transport error",
          retryable: true,
          ambiguous: method === "POST",
          cause: err,
        });

        logger.warn("tms.request.transport_error", {
          method,
          path,
          kind: classified.kind,
          attempt,
          keyHash: this.keyHash,
          idempotencyKey: opts.idempotencyKey,
        });

        if (
          attempt > maxRetries ||
          (method === "POST" && classified.ambiguous && !opts.allowRetryOnAmbiguous)
        ) {
          throw classified;
        }

        const waitMs = computeBackoffWithJitter(
          attempt,
          this.baseBackoffMs,
          this.maxBackoffMs,
          this.random,
        );
        await this.sleep(waitMs);
      }
    }
  }

  // ─── Read Endpoints ────────────────────────────────────────────────────────

  async listNdr(params: ListNdrParams = {}): Promise<TmsNdrPage> {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.page !== undefined) query.set("page", String(params.page));
    if (params.perPage !== undefined) query.set("per_page", String(params.perPage));
    if (params.awb) query.set("awb", params.awb);
    const qs = query.toString();
    const res = await this.request("GET", `/v1/ndr${qs ? `?${qs}` : ""}`);
    return ndrPageSchema.parse(res.body);
  }

  /**
   * Walks paginated GET /v1/ndr until `next_page` is null/undefined.
   * Uses `per_page=50` by default per TMS docs.
   */
  async listAllNdrPages(
    options: {
      status?: "open" | "closed";
      perPage?: number;
      startPage?: number;
      maxPages?: number;
      onPage?: (page: number, data: TmsNdrPage) => Promise<void> | void;
    } = {},
  ): Promise<TmsNdrPage[]> {
    const perPage = options.perPage ?? 50;
    let currentPage = options.startPage ?? 1;
    const maxPages = options.maxPages ?? 200;
    const pages: TmsNdrPage[] = [];

    for (let i = 0; i < maxPages; i += 1) {
      const data = await this.listNdr({
        status: options.status,
        page: currentPage,
        perPage,
      });
      pages.push(data);
      if (options.onPage) {
        await options.onPage(currentPage, data);
      }
      if (data.next_page === null || data.next_page === undefined) {
        break;
      }
      const nextNum = Number(data.next_page);
      if (!Number.isInteger(nextNum) || nextNum <= currentPage) {
        break;
      }
      currentPage = nextNum;
    }

    return pages;
  }

  async getShipment(awb: string): Promise<TmsRawObject> {
    const res = await this.request(
      "GET",
      `/v1/shipments/${encodeURIComponent(awb)}`,
    );
    return res.body;
  }

  async checkPincode(pincode: string): Promise<TmsRawObject> {
    if (!/^\d{6}$/.test(pincode)) {
      throw new TmsError({
        kind: "CLIENT_VALIDATION",
        message: "Pincode must be exactly 6 numeric digits",
        retryable: false,
        ambiguous: false,
      });
    }
    const res = await this.request("GET", `/v1/pincodes/${pincode}`);
    return res.body;
  }

  // ─── Write Endpoints (Idempotency-Key mandatory) ───────────────────────────

  async executeWrite(
    endpointPath: string,
    payload: Record<string, unknown>,
    idempotencyKey: string,
    opts?: { allowRetryOnAmbiguous?: boolean; maxRetries?: number },
  ): Promise<TmsWriteResult> {
    return this.request("POST", endpointPath, {
      body: payload,
      idempotencyKey,
      allowRetryOnAmbiguous: opts?.allowRetryOnAmbiguous,
      maxRetries: opts?.maxRetries,
    });
  }

  async reattempt(
    awb: string,
    payload: ReattemptRequest,
    idempotencyKey: string,
  ): Promise<TmsWriteResult> {
    const validated = reattemptRequestSchema.parse(payload);
    return this.executeWrite(
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      validated,
      idempotencyKey,
    );
  }

  async updateAddress(
    awb: string,
    payload: AddressUpdateRequest,
    idempotencyKey: string,
  ): Promise<TmsWriteResult> {
    const validated = addressUpdateRequestSchema.parse(payload);
    return this.executeWrite(
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      validated,
      idempotencyKey,
    );
  }

  async switchToPrepaid(
    awb: string,
    idempotencyKey: string,
  ): Promise<TmsWriteResult> {
    const validated = paymentModeRequestSchema.parse({ mode: "prepaid" });
    return this.executeWrite(
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      validated,
      idempotencyKey,
    );
  }

  async markRto(
    awb: string,
    payload: RtoRequest,
    idempotencyKey: string,
  ): Promise<TmsWriteResult> {
    const validated = rtoRequestSchema.parse(payload);
    return this.executeWrite(
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      validated,
      idempotencyKey,
    );
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsWriteResult> {
    const validated = optOutRequestSchema.parse({});
    return this.executeWrite(
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      validated,
      idempotencyKey,
    );
  }
}
