import { z } from "zod";

export const FeatureKeySchema = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/, "Feature key must be snake_case starting with a letter");

export const FeatureConfigSchema = z.object({
  key: FeatureKeySchema,
  name: z.string().min(2).max(120),
  description: z.string().max(400),
  enabled: z.boolean(),
  maxTransactionLimitCents: z.number().int().nonnegative().nullable(),
  version: z.number().int().positive(),
  updatedAt: z.string(),
  updatedBy: z.string().min(1).max(80),
});

export type FeatureConfig = z.infer<typeof FeatureConfigSchema>;

export const UpdateFeatureRequestSchema = z.object({
  enabled: z.boolean().optional(),
  description: z.string().max(400).optional(),
  maxTransactionLimitCents: z.number().int().nonnegative().nullable().optional(),
  expectedVersion: z.number().int().positive(),
  updatedBy: z.string().min(1).max(80).default("operator"),
});

export type UpdateFeatureRequest = z.infer<typeof UpdateFeatureRequestSchema>;

export const FeatureListResponseSchema = z.object({
  features: z.array(FeatureConfigSchema),
  cacheStatus: z.enum(["HIT", "MISS"]),
});

export type FeatureListResponse = z.infer<typeof FeatureListResponseSchema>;
