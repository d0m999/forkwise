import { isDeepStrictEqual as equal } from 'node:util';
import { z } from 'zod';
import { cardServer, type CardToolReceipt } from './card-mcp.js';
import type { RolloutRecord } from './rollout-text.js';

const natural = z.int().nonnegative();
const sequence = z.strictObject({ history_sequence: natural, sampled_through_sequence: natural,
  client_authored: z.literal(false), model_search_state: z.literal('unused') });
const callId = z.string().regex(/^call_(?:[0-9]{1,16}|[0-9a-f]{32})$/);
const call = z.strictObject({ type: z.literal('custom_tool_call'), id: z.string(), status: z.literal('completed'), call_id: callId,
  name: z.literal('exec'), namespace: z.literal('functions'), input: z.string(),
  internal_chat_message_metadata_passthrough: z.strictObject({ turn_id: z.string() }) });
const output = z.strictObject({ type: z.literal('custom_tool_call_output'), id: z.templateLiteral(['ctco_', z.uuidv7()]),
  call_id: callId, output: z.tuple([z.strictObject({ type: z.literal('input_text'),
    text: z.string().regex(/^Script completed\nWall time \d+(?:\.\d+)? seconds\nOutput:\n$/) }), z.strictObject({ type: z.literal('input_text'), text: z.string() })]),
  internal_chat_message_metadata_passthrough: z.strictObject({ turn_id: z.string(), create_time: z.number().positive() }) });
const attribution = z.strictObject({ status: z.literal('complete'), sources: z.array(z.strictObject({
  server_name: z.literal(cardServer), tool_name: z.string(), first_turn_id: z.string(),
})) });
const outputMeta = sequence.extend({ fallback_token_limit_override: z.literal(12000), mcp_attribution: attribution.optional() });
const finished = z.strictObject({ type: z.literal('item_completed'), thread_id: z.string(), turn_id: z.string(), started_at_ms: natural,
  completed_at_ms: natural, item: z.strictObject({ type: z.literal('McpToolCall'), id: z.string(), server: z.literal(cardServer),
    tool: z.string(), arguments: z.unknown(), readOnlyHint: z.literal(true), status: z.enum(['completed','failed']), result: z.unknown(),
    duration: z.strictObject({ secs: natural, nanos: natural.max(999999999) }) }) });

// Compare exact templates with the arguments witnessed by the read endpoint. Never evaluate model JavaScript.
function knownScript(input: string, row: CardToolReceipt) {
  const method = 'tools.mcp__' + cardServer + '__' + row.tool;
  const json = JSON.stringify(row.args);
  const invoke = method + '(' + json + ')';
  return input === 'text(await ' + invoke + ');' || input === 'const r = await ' + invoke + '; text(r);';
}

export function verifyCardToolRecords(threadId: string, turnId: string, receipts: CardToolReceipt[], priorSources: {server_name:string;tool_name:string;first_turn_id:string}[] = []) {
  const sources = [...priorSources];
  let index = 0, outerId: string | undefined, seenItem = false;
  const usedIds = new Set<string>();
  const accept = (line: RolloutRecord) => {
    const row = receipts[index];
    if (!row?.confirmed) return false;
    if (!outerId && line.type === 'response_item') {
      const entry = call.safeParse(line.payload), meta = sequence.safeParse(line.metadata);
      if (!entry.success || !meta.success || meta.data.history_sequence <= meta.data.sampled_through_sequence ||
        entry.data.internal_chat_message_metadata_passthrough.turn_id !== turnId || entry.data.id !== row.itemId ||
        !(row.itemId === 'fc_' + entry.data.call_id.slice('call_'.length) && /^fc_[0-9]{1,16}$/.test(row.itemId) ||
          /^ctc_[a-f0-9]{50}$/.test(row.itemId) && /^call_[0-9a-f]{32}$/.test(entry.data.call_id)) ||
        usedIds.has(entry.data.call_id) || !knownScript(entry.data.input, row)) return false;
      outerId = entry.data.call_id;
      usedIds.add(outerId);
      return true;
    }
    const nativeResult = row.result;
    if (outerId && !seenItem && line.type === 'event_msg' && line.metadata === undefined) {
      const item = finished.safeParse(line.payload);
      if (!item.success || item.data.thread_id !== threadId || item.data.turn_id !== turnId || item.data.item.id !== row.callId ||
        item.data.item.tool !== row.tool || item.data.item.status !== (row.result.isError ? 'failed' : 'completed') ||
        !equal(item.data.item.arguments, row.args) || !equal(item.data.item.result, nativeResult)) return false;
      seenItem = true;
      return true;
    }
    if (!outerId || !seenItem || line.type !== 'response_item') return false;
    const entry = output.safeParse(line.payload), meta = outputMeta.safeParse(line.metadata);
    if (!entry.success || !meta.success || meta.data.history_sequence <= meta.data.sampled_through_sequence ||
        entry.data.internal_chat_message_metadata_passthrough.turn_id !== turnId || entry.data.call_id !== outerId ||
        entry.data.output[1].text !== JSON.stringify(nativeResult)) return false;
    const firstUse = !sources.some(source => source.tool_name === row.tool);
    if (firstUse) {
      if (!meta.data.mcp_attribution) return false;
      sources.push({ server_name: cardServer, tool_name: row.tool, first_turn_id: turnId });
    }
    if (meta.data.mcp_attribution && !equal(meta.data.mcp_attribution.sources, sources)) return false;
    index++; outerId = undefined; seenItem = false;
    return true;
  };
  return Object.assign(accept, { complete: () => index === receipts.length && !outerId });
}
