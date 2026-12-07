import { isDeepStrictEqual as equal } from 'node:util';
import { z } from 'zod';
import type { RolloutRecord } from './rollout-text.js';
import type { TurnControls } from './turn-controls.js';
import { questionFingerprint } from './tool-activity.js';

const count = z.int().nonnegative();
const sequence = z.strictObject({
  history_sequence: count, sampled_through_sequence: count, client_authored: z.literal(false),
  user_input_order: count.optional(), model_search_state: z.literal('unused'),
});
const nativeQuestion = z.strictObject({
  id: z.string(), header: z.string(), question: z.string(), isOther: z.boolean().default(true),
  isSecret: z.boolean().default(false), options: z.array(z.strictObject({label: z.string(), description: z.string()})).nullish(),
});
const called = z.strictObject({ type: z.literal('function_call'), status: z.literal('completed'),
  id: z.string().regex(/^fc_[A-Za-z0-9_-]{1,128}$/), call_id: z.string().min(1), name: z.literal('request_user_input'), namespace: z.literal('functions').optional(),
  arguments: z.string(), internal_chat_message_metadata_passthrough: z.strictObject({ turn_id: z.string(), create_time: z.number().positive().optional() }) });
const retained = z.strictObject({ type: z.literal('verified_answer'), turn_id: z.string(), call_id: z.string(),
  questions: z.array(z.strictObject({question: z.string(), answer: z.string()})), acceptance_order: count });
const output = z.strictObject({ type: z.literal('function_call_output'), id: z.templateLiteral(['fco_', z.uuidv7()]), call_id: z.string(),
  output: z.string(), internal_chat_message_metadata_passthrough: z.strictObject({turn_id: z.string(), create_time: z.number().positive()}) });
const outputSequence = sequence.extend({ fallback_token_limit_override: z.literal(12000) });
const activitySequence = sequence.partial({ model_search_state: true });
const activityOutputSequence = activitySequence.extend({ fallback_token_limit_override: z.literal(12000) });
const answerOutput = z.strictObject({ answers: z.record(z.string(), z.strictObject({ answers: z.tuple([z.string()]) })) });

// Replay only the questions actually delivered on this connection and the
// replies it sent. A matching call ID without that content is insufficient.
export function verifyQuestionRecords(turnId: string, responses: TurnControls['answeredQuestions']) {
  let offset = 0;
  let callId: string | undefined;
  let seenRetained = false;
  const used = new Set<string>();
  const accept = (record: RolloutRecord) => {
    const expected = responses[offset];
    if (!expected) return false;
    if (record.type === 'retained_context' && !seenRetained && callId && record.metadata === undefined) {
      const entry = retained.safeParse(record.payload);
      if (!entry.success || entry.data.turn_id !== turnId || entry.data.call_id !== callId) return false;
      const questions = expected.questions.map(q => {
        const answer = expected.answers[q.id];
        const option = q.options?.find(x => x.label === answer);
        return { question: option ? `${q.question}\n${option.label}: ${option.description}` : q.question, answer };
      });
      if (!equal(entry.data.questions, questions)) return false;
      seenRetained = true;
      return true;
    }
    if (record.type !== 'response_item') return false;
    if (!callId) {
      const call = called.safeParse(record.payload);
      const meta = sequence.safeParse(record.metadata);
      if (!call.success || !meta.success || meta.data.history_sequence <= meta.data.sampled_through_sequence ||
          call.data.internal_chat_message_metadata_passthrough.turn_id !== turnId || call.data.call_id !== expected.itemId || used.has(call.data.call_id)) return false;
      let parsed: unknown;
      try { parsed = JSON.parse(call.data.arguments); } catch { return false; }
      // Exclude duplicate JSON keys while allowing the model's formatting whitespace.
      const compact = call.data.arguments.replace(/"(?:\\.|[^"\\])*"|\s+/g, token => token[0] === '"' ? token : '');
      if (JSON.stringify(parsed) !== compact) return false;
      const args = z.strictObject({ questions: z.array(nativeQuestion) }).safeParse(parsed);
      if (!args.success || !equal(args.data.questions, expected.questions)) return false;
      callId = call.data.call_id;
      used.add(callId);
      return true;
    }
    const result = output.safeParse(record.payload);
    const meta = outputSequence.safeParse(record.metadata);
    if (!seenRetained || !result.success || !meta.success || meta.data.history_sequence <= meta.data.sampled_through_sequence ||
        result.data.call_id !== callId || result.data.internal_chat_message_metadata_passthrough.turn_id !== turnId) return false;
    const expectedOutput = { answers: Object.fromEntries(Object.entries(expected.answers).map(([key, text]) => [key, { answers: [text] }])) };
    if (result.data.output !== JSON.stringify(expectedOutput)) return false;
    offset++;
    callId = undefined;
    seenRetained = false;
    return true;
  };
  return Object.assign(accept, { complete: () => offset === responses.length && !callId });
}

// This read-only witness is for displaying a question receipt. The material
// authorization verifier above still requires the exact input that our writer sent.
export function observedQuestionResults(turnId: string,
  inputs: readonly { itemId: string; questionFingerprint?: string | undefined }[]) {
  const expected = new Map(inputs.map(input => [input.itemId, input.questionFingerprint]));
  const calls = new Map<string, { questions: z.infer<typeof nativeQuestion>[]; retained?: z.infer<typeof retained>['questions']; proven?: true } | null>();
  function observe(record: RolloutRecord & { payload: { call_id?: unknown; type?: unknown } }) {
    const itemId = record.payload.call_id;
    if (typeof itemId !== 'string' || !expected.has(itemId)) return;
    if (record.type === 'response_item' && record.payload.type === 'function_call') {
      const call = called.safeParse(record.payload).data;
      const meta = activitySequence.safeParse(record.metadata).data;
      if (calls.has(itemId) || !call || !meta || meta.history_sequence <= meta.sampled_through_sequence ||
          call.internal_chat_message_metadata_passthrough.turn_id !== turnId) {
        calls.set(itemId, null);
        return;
      }
      const args = z.strictObject({ questions: z.array(nativeQuestion) }).safeParse(JSON.parse(call.arguments)).data;
      // Codex 0.174 normalizes every synchronous question to allow "Other" before emitting the request.
      const deliveredShape = args?.questions.map(question => ({ ...question, isOther: true }));
      calls.set(itemId, args && deliveredShape && questionFingerprint(deliveredShape) === expected.get(itemId) &&
          new Set(args.questions.map(q => q.id)).size === args.questions.length
        ? { questions: args.questions } : null);
      return;
    }
    const call = calls.get(itemId);
    if (!call) return;
    if (record.type === 'retained_context') {
      const retainedAnswer = retained.safeParse(record.payload).data;
      if (record.metadata !== undefined || !retainedAnswer || retainedAnswer.turn_id !== turnId || call.retained || call.proven)
        calls.set(itemId, null);
      else call.retained = retainedAnswer.questions;
    } else if (record.type === 'response_item' && record.payload.type === 'function_call_output') {
      const result = output.safeParse(record.payload).data;
      const meta = activityOutputSequence.safeParse(record.metadata).data;
      if (!result || !meta || meta.history_sequence <= meta.sampled_through_sequence ||
          result.internal_chat_message_metadata_passthrough.turn_id !== turnId || !call.retained || call.proven) {
        calls.set(itemId, null);
        return;
      }
      const response = answerOutput.safeParse(JSON.parse(result.output)).data;
      if (!response || Object.keys(response.answers).length !== call.questions.length ||
          call.questions.some(question => !Object.hasOwn(response.answers, question.id))) {
        calls.set(itemId, null);
        return;
      }
      const witnessed = call.questions.map(question => {
        const answer = response.answers[question.id]!.answers[0];
        const option = question.options?.find(value => value.label === answer);
        return { question: option ? `${question.question}\n${option.label}: ${option.description}` : question.question, answer };
      });
      if (equal(call.retained, witnessed)) call.proven = true;
      else calls.set(itemId, null);
    }
  }
  return { observe, confirmed: (itemId: string) => calls.get(itemId)?.proven === true };
}
