import { z } from "zod";

// ─── Documented Request Contracts (verbatim from TMS docs at /) ──────────────

export const deliverySlotSchema = z.enum(["morning", "afternoon", "evening"]);
export type DeliverySlot = z.infer<typeof deliverySlotSchema>;

export const reattemptRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  slot: deliverySlotSchema,
  note: z.string().max(500).optional(),
});
export type ReattemptRequest = z.infer<typeof reattemptRequestSchema>;

export const addressUpdateRequestSchema = z.object({
  line1: z.string().min(3).max(300),
  landmark: z.string().min(2).max(200),
  city: z.string().min(2).max(100),
  pincode: z.string().regex(/^\d{6}$/, "Pincode must be exactly 6 digits"),
});
export type AddressUpdateRequest = z.infer<typeof addressUpdateRequestSchema>;

export const paymentModeRequestSchema = z.object({
  mode: z.literal("prepaid"),
});
export type PaymentModeRequest = z.infer<typeof paymentModeRequestSchema>;

export const rtoRequestSchema = z.object({
  reason: z.string().min(2).max(300),
});
export type RtoRequest = z.infer<typeof rtoRequestSchema>;

export const optOutRequestSchema = z.object({});
export type OptOutRequest = z.infer<typeof optOutRequestSchema>;

export const webhookRegisterRequestSchema = z.object({
  url: z.string().url(),
});
export type WebhookRegisterRequest = z.infer<typeof webhookRegisterRequestSchema>;

export const sandboxNdrRequestSchema = z.object({
  reason_code: z.enum([
    "CUSTOMER_NOT_REACHABLE",
    "ADDRESS_ISSUE",
    "FUTURE_DELIVERY_REQUESTED",
    "CUSTOMER_REFUSED",
    "COD_NOT_READY",
  ]),
  language: z.enum(["en", "hi", "ta"]).optional(),
  customer_name: z.string().min(1).max(100),
});
export type SandboxNdrRequest = z.infer<typeof sandboxNdrRequestSchema>;

// ─── Tolerant Response Types (do NOT invent undocumented fields) ─────────────

export const ndrPageSchema = z
  .object({
    next_page: z.union([z.number().int(), z.string(), z.null()]).optional(),
  })
  .passthrough();

export type TmsNdrPage = z.infer<typeof ndrPageSchema> & Record<string, unknown>;
export type TmsRawObject = Record<string, unknown>;

// ─── Injectable HTTP Transport ───────────────────────────────────────────────

export interface HttpRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface HttpResponse {
  status: number;
  headers: {
    get(name: string): string | null;
  };
  text(): Promise<string>;
}

export type HttpTransport = (req: HttpRequest) => Promise<HttpResponse>;

export const fetchHttpTransport: HttpTransport = async (req) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    });
    return {
      status: res.status,
      headers: res.headers,
      text: () => res.text(),
    };
  } finally {
    clearTimeout(timer);
  }
};
