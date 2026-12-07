import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { rolloutTokenBreakdown, type ContextUsageReport } from './rollout-text.js';

type ContextScope = { projectId?: string; conversationId: string; threadId: string; turnId: string; model: string };
export type NativeContextUsage = ContextScope & { totalTokens: number; usedTokens?: number; windowTokens?: number; estimated?: true };
export type ObservedContextUsage = { report?: ContextUsageReport; compactions: Set<string>; compacting: Set<string> };

const rolloutContextEntry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('event_msg'), payload: z.discriminatedUnion('type', [
    z.object({ type: z.literal('task_started'), turn_id: z.string(), model_context_window: z.int().positive().nullish() }),
    z.object({ type: z.literal('token_count'), info: z.object({
      total_token_usage: rolloutTokenBreakdown, last_token_usage: rolloutTokenBreakdown,
      model_context_window: z.int().positive().nullable(),
      last_usage_includes_reasoning: z.boolean().nullish(),
    }).nullable() }),
  ]) }),
  z.object({ type: z.literal('token_usage_record'), payload: z.object({
    thread_id: z.string(), session_id: z.string(), turn_id: z.string(), root_turn_id: z.string(),
    response_id: z.string().startsWith('resp_'), model: z.string(), usage: rolloutTokenBreakdown,
  }) }),
  z.object({ type: z.literal('compacted') }),
]);

function precedingContextCount(bytes: Buffer, start: number) {
  for (let end = start - 1; end > 0;) {
    const begin = bytes.lastIndexOf(10, end - 1) + 1;
    const line = bytes.toString('utf8', begin, end);
    if (line.includes('"token_count"')) {
      const entry = rolloutContextEntry.safeParse(JSON.parse(line)).data;
      if (entry?.type === 'event_msg' && entry.payload.type === 'token_count' && entry.payload.info)
        return entry.payload.info.last_token_usage;
    }
    end = begin - 1;
  }
}

export function verifiedContextUsage(bytes: Buffer, start: number, scope: ContextScope, observed: ObservedContextUsage): NativeContextUsage | undefined {
  const { report } = observed;
  if (!report || observed.compacting.size) return;

  // A rate-limit update can re-emit the previous model's counters under the
  // new turn ID. Require the current turn's recorded response or compaction.
  let inTurn = false;
  let window: number | null | undefined;
  let compactions = 0;
  let response: z.infer<typeof rolloutTokenBreakdown> | undefined;
  let preCompactionCount: z.infer<typeof rolloutTokenBreakdown> | undefined;
  let lastCount: ContextUsageReport | undefined;
  let includesReasoning = false;
  let awaitingEstimate = false;
  let basis: 'response' | 'compaction' | undefined;
  const end = bytes.lastIndexOf(10);
  if (end < start) return;
  for (const line of bytes.toString('utf8', start, end).split('\n')) {
    const entry = rolloutContextEntry.safeParse(JSON.parse(line)).data;
    if (!entry) continue;
    if (entry.type === 'event_msg' && entry.payload.type === 'task_started') {
      if (inTurn) return;
      if (entry.payload.turn_id === scope.turnId) {
        inTurn = true;
        window = entry.payload.model_context_window;
      }
      continue;
    }
    if (!inTurn) continue;
    if (entry.type === 'compacted') {
      preCompactionCount = lastCount?.last ?? (compactions === 0 ? precedingContextCount(bytes, start) : preCompactionCount);
      compactions++;
      response = undefined;
      lastCount = undefined;
      basis = undefined;
      awaitingEstimate = true;
    } else if (entry.type === 'token_usage_record') {
      const { thread_id, session_id, turn_id, root_turn_id, model, usage } = entry.payload;
      response = thread_id === scope.threadId && session_id === scope.threadId && turn_id === scope.turnId &&
        root_turn_id === scope.turnId && model === scope.model ? usage : undefined;
    } else if (entry.payload.type === 'token_count') {
      const info = entry.payload.info;
      if (!info) continue;
      const next = { total: info.total_token_usage, last: info.last_token_usage, modelContextWindow: info.model_context_window };
      // Spending-only records don't describe occupancy. The compacted
      // history's recomputed size has a total and no per-response counters.
      const { total_tokens, ...breakdown } = next.last;
      if (response && isDeepStrictEqual(response, next.last)) {
        basis = 'response';
        response = undefined;
        awaitingEstimate = false;
      } else if (awaitingEstimate && info.last_usage_includes_reasoning === true && Object.values(breakdown).every(count => count === 0) &&
          !isDeepStrictEqual(preCompactionCount, next.last)) {
        basis = 'compaction';
        awaitingEstimate = false;
      } else if (!isDeepStrictEqual(lastCount?.last, next.last)) {
        basis = undefined;
      }
      lastCount = next;
      includesReasoning = info.last_usage_includes_reasoning === true;
    }
  }
  if (!basis || compactions !== observed.compactions.size || !isDeepStrictEqual(lastCount, report)) return;
  const { last, total, modelContextWindow } = report;
  return { ...scope, totalTokens: total.total_tokens,
    ...(includesReasoning && window && window === modelContextWindow && { usedTokens: last.total_tokens, windowTokens: window,
      ...(basis === 'compaction' && { estimated: true as const }) }) };
}
