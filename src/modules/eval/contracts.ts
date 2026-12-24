import { z } from "zod";

export const evalCreateConversationRequestSchema = z
  .object({
    awb: z.string().trim().min(1).max(128),
    tms_api_key: z.string().trim().min(1).max(512),
  })
  .strict();

export const evalMessageItemSchema = z.object({
  text: z.string(),
});

export const evalCreateConversationResponseSchema = z.object({
  conversation_id: z.string().min(1),
  messages: z.array(evalMessageItemSchema),
});

export const evalSendMessageRequestSchema = z
  .object({
    text: z.string().max(4000),
  })
  .strict();

export const evalSendMessageResponseSchema = z.object({
  messages: z.array(evalMessageItemSchema),
});

export type EvalCreateConversationRequest = z.infer<
  typeof evalCreateConversationRequestSchema
>;
export type EvalCreateConversationResponse = z.infer<
  typeof evalCreateConversationResponseSchema
>;
export type EvalSendMessageRequest = z.infer<
  typeof evalSendMessageRequestSchema
>;
export type EvalSendMessageResponse = z.infer<
  typeof evalSendMessageResponseSchema
>;
