import { z } from 'zod';

export const nativeProjectRolloutVersion = '0.174.0';

const reasoningUpdate = z.strictObject({
  type: z.literal('configuration_update'),
  reasoning: z.strictObject({ effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) }),
});
const harnessConfiguration = z.strictObject({
  history_sequence: z.int().nonnegative(),
  sampled_through_sequence: z.int().nonnegative(),
  client_authored: z.literal(false),
  harness_authored_configuration: z.literal(true),
});

export function matchesReasoningUpdate(payload: unknown, metadata: unknown, effort: unknown) {
  const update = reasoningUpdate.safeParse(payload).data;
  return update !== undefined && update.reasoning.effort === effort && harnessConfiguration.safeParse(metadata).success;
}
