import { z } from "zod";

export const BankingIntentSchema = z.enum([
  "CHECK_BALANCE",
  "INITIATE_TRANSFER",
  "FREEZE_CARD",
  "UNFREEZE_CARD",
]);

export type BankingIntent = z.infer<typeof BankingIntentSchema>;

export const WorkflowStateSchema = z.enum([
  "INITIATED",
  "VALIDATED",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
]);

export type WorkflowState = z.infer<typeof WorkflowStateSchema>;

export const ALLOWED_WORKFLOW_TRANSITIONS: Record<WorkflowState, readonly WorkflowState[]> = {
  INITIATED: ["VALIDATED", "FAILED"],
  VALIDATED: ["PROCESSING", "FAILED"],
  PROCESSING: ["COMPLETED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
};

export const AccountSummarySchema = z.object({
  accountId: z.string(),
  maskedAccountNumber: z.string(),
  ownerName: z.string(),
  currency: z.literal("USD"),
  balanceCents: z.number().int(),
  cardStatus: z.enum(["ACTIVE", "FROZEN"]),
  updatedAt: z.string(),
});

export type AccountSummary = z.infer<typeof AccountSummarySchema>;

// Tight discriminated union for conversational banking requests (no loose data bags)
export const ConversationalRequestSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("CHECK_BALANCE"),
    accountId: z.string().min(1),
    idempotencyKey: z.string().min(4).max(128),
    utterance: z.string().min(1).max(300).optional(),
  }),
  z.object({
    intent: z.literal("INITIATE_TRANSFER"),
    accountId: z.string().min(1),
    destinationAccountId: z.string().min(1),
    amountCents: z.number().int().positive(),
    idempotencyKey: z.string().min(4).max(128),
    utterance: z.string().min(1).max(300).optional(),
  }),
  z.object({
    intent: z.literal("FREEZE_CARD"),
    accountId: z.string().min(1),
    idempotencyKey: z.string().min(4).max(128),
    reason: z.string().min(2).max(200).default("customer_requested"),
    utterance: z.string().min(1).max(300).optional(),
  }),
  z.object({
    intent: z.literal("UNFREEZE_CARD"),
    accountId: z.string().min(1),
    idempotencyKey: z.string().min(4).max(128),
    utterance: z.string().min(1).max(300).optional(),
  }),
]);

export type ConversationalRequest = z.infer<typeof ConversationalRequestSchema>;

export const WorkflowTransitionRecordSchema = z.object({
  fromState: WorkflowStateSchema.nullable(),
  toState: WorkflowStateSchema,
  timestamp: z.string(),
  note: z.string(),
});

export type WorkflowTransitionRecord = z.infer<typeof WorkflowTransitionRecordSchema>;

export const BankingWorkflowSchema = z.object({
  workflowId: z.string(),
  idempotencyKey: z.string(),
  intent: BankingIntentSchema,
  accountId: z.string(),
  destinationAccountId: z.string().nullable(),
  amountCents: z.number().int().nullable(),
  state: WorkflowStateSchema,
  assistantReply: z.string(),
  failureReason: z.string().nullable(),
  correlationId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  transitions: z.array(WorkflowTransitionRecordSchema),
});

export type BankingWorkflow = z.infer<typeof BankingWorkflowSchema>;

export const ConversationalResponseSchema = z.object({
  workflow: BankingWorkflowSchema,
  replayedFromIdempotency: z.boolean(),
});

export type ConversationalResponse = z.infer<typeof ConversationalResponseSchema>;
