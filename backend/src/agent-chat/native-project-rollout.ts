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

const announcementMetadata = z.strictObject({
  history_sequence: z.int().nonnegative(),
  sampled_through_sequence: z.int().nonnegative(),
  client_authored: z.literal(false),
});
const removalAnnouncement = z.strictObject({
  id: z.string().min(1),
  type: z.literal('message'),
  role: z.literal('developer'),
  content: z.tuple([z.strictObject({ type: z.literal('input_text'), text: z.string() })]),
  internal_chat_message_metadata_passthrough: z.strictObject({
    turn_id: z.string(),
    create_time: z.number().optional(),
    content_item_kinds: z.tuple([z.literal('tools.deferred_namespaces')]),
    content_item_metadata: z.tuple([z.strictObject({
      provenance: z.strictObject({ type: z.literal('tool'), namespace: z.literal('tool_search') }),
    })]),
  }),
});
const deferredToolState = z.record(z.string(), z.string().min(1).nullable());
const statePatch = z.strictObject({ full: z.boolean(), state: z.record(z.string(), z.unknown()) });
const toolTombstone = statePatch.extend({ full: z.literal(false), state: z.strictObject({ tools: deferredToolState }) });

export function declaredToolRemoval(payload: unknown, metadata: unknown, turnId: string) {
  const message = removalAnnouncement.safeParse(payload).data;
  if (!message || message.internal_chat_message_metadata_passthrough.turn_id !== turnId ||
      !announcementMetadata.safeParse(metadata).success) return;
  const text = message.content[0].text;
  const match = /^<tools>\nRemoved deferred tool namespaces:\n- (mcp__[a-zA-Z0-9_-]+): ([^\r\n]+)\n<\/tools>$/.exec(text);
  if (match) return { name: match[1]!, description: match[2]! };
}

export function matchesToolTombstone(payload: unknown, metadata: unknown, name: string) {
  const tools = toolTombstone.safeParse(payload).data?.state.tools;
  return metadata === undefined && tools && Object.keys(tools).length === 1 && tools[name] === null;
}

export function applyVerifiedToolState(tools: Map<string, string>, payload: unknown) {
  const snapshot = statePatch.safeParse(payload).data;
  if (!snapshot) return;
  if (snapshot.full) tools.clear();
  const patch = deferredToolState.safeParse(snapshot.state.tools).data;
  for (const [name, description] of Object.entries(patch ?? {})) {
    if (description === null) tools.delete(name);
    else tools.set(name, description);
  }
}

const filesystemState = z.object({ environments: z.object({ filesystem: z.string() }) });
const filesystemPatch = z.strictObject({ environments: z.strictObject({ filesystem: z.string() }) });
const projectInstructionPatch = z.strictObject({ agents_md: z.strictObject({ text: z.string().min(1) }) });

export function verifiedProjectFilesystem(state: unknown) {
  return filesystemState.safeParse(state).data?.environments.filesystem;
}

export function matchesResumedProjectWorldState(state: unknown, priorFilesystem: string | undefined, verifiedInstructions: boolean) {
  if (verifiedInstructions && projectInstructionPatch.safeParse(state).success) return true;
  const filesystem = filesystemPatch.safeParse(state).data?.environments.filesystem;
  if (filesystem === undefined || priorFilesystem === undefined) return false;
  const stable = (value: string) =>
    value.replace(/(\/tmp\/arg0-macos\/codex-arg0)[a-zA-Z0-9]{6}(?=<\/path>)/gu, '$1');
  return stable(filesystem) === stable(priorFilesystem);
}
