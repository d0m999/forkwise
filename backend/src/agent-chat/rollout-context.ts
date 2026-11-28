import { createHash } from 'node:crypto';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { z } from 'zod';
import { codexChatModel, chatModelName, type ChatModel } from './codex.js';
import { normalizePriorAttribution, type PriorToolSource, type RolloutRecord } from './rollout-text.js';

// The read-only, stock Codex 0.172.0 bootstrap. These hashes cover complete
// contents, including tool parameters, skill descriptions and instructions.
const stock = {
  tools: 'c89ddf44323b2ec03b7af5cb34ec7bdd8f8ebfa6b8d606f9ea6955773e2a2d22',
  skills: '4cd32eea31892476d0d1c7d729233bacca9b0b5c384f255df322c4899d12303a',
  permissions: '70795d16a20d94f7c0859fa5e86b7e434d116e75324b3bb8a3e5a41f7448f215',
  collaboration: 'bec8e7b5358a20b4cd552dae768b3a65ebf4ea9fb2645220085b84d60ee3fe81',
};
// Codex 0.172.0's bundled Luna instructions and corresponding world state,
// excluding the environment and host skills that are checked separately.
const noPersonality = '574a0b1edc53d397e0611563645e1f9b2b0ec91a84246d44fc97c124a8cf960a';
const standardLuna = 'e52174f354e3970ad8de5935fff8d04ddf2890a35659283d163befb56490198c';
const standardTerra = '4ddce5803b638f01342f657002289d1307634c677df840eeefdd4bc5b451276d';
export const bundledInstructions: Record<ChatModel, readonly string[]> = {
  'gpt-6-luna': [standardLuna, noPersonality], 'gpt-6.1-terra': [standardTerra],
};
const bundledWorld = new Map([
  [standardLuna, '99686e9500a9ecaba7aac9e7333fb95b8802db85a9eea6e4d1782815bc0eeafb'],
  [noPersonality, '1d76bf8cec94bb38e54335999cc6d673e6aca86f8427756e5a5a30f7e0fc97c5'],
  [standardTerra, 'ebdbfddf86acb22be4055dfd16315103d3b3be8a9ea778b9de1b6720794215a0'],
]);
const bundledPlanWorld = new Map([
  [standardLuna, '3b173c59c8f2ee3f4950880b270cfb975caa4d0cd78bc58d82950faf0b7bf8f9'],
  [standardTerra, '1d54005faadffc9fa004139b68e6ab11d33b969939cd6029fe74ab3573830df2'],
]);
const planInstructions = 'd6d46c2d460a9d91ada2167605a8dfc56efde6b2ab61e101444c736c6fd6960a';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const effortName = z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
const openedThread = z.object({
  thread: z.object({ id: z.string(), cliVersion: z.literal('0.172.0'), path: z.string(),
    cwd: z.string(), model: chatModelName, modelProvider: z.string(), environments: z.unknown() }),
  model: chatModelName, modelProvider: z.string().min(1), cwd: z.string().min(1),
  reasoningEffort: effortName.nullable(), runtimeWorkspaceRoots: z.unknown(), instructionSources: z.tuple([]),
  disabledPluginIds: z.tuple([]), approvalPolicy: z.literal('on-request'), approvalsReviewer: z.literal('user'),
  sandbox: z.strictObject({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
  activePermissionProfile: z.strictObject({ id: z.string(), extends: z.null() }),
  collaborationMode: z.unknown().optional(),
});
// Keep only the observed settings for a possible retry. A resume response
// can also contain the entire conversation, which the verifier does not use.
export function rolloutOpenSettings(result: unknown, cwd: string, expected: ChatModel,
  scope?: { id: string; denied: string[]; helper: string }) {
  const opened = openedThread.safeParse(result);
  if (opened.success && opened.data.cwd === cwd && opened.data.model === expected && opened.data.thread.model === expected &&
      opened.data.activePermissionProfile.id === (scope?.id ?? ':read-only')) return { ...opened.data, scope };
}
export type RolloutOpenSettings = ReturnType<typeof rolloutOpenSettings>;

const stockTools = z.strictObject({
  type: z.literal('additional_tools'), id: z.templateLiteral(['at_', z.uuidv7()]),
  role: z.literal('developer'), tools: z.array(z.unknown()),
});
const stockMessage = z.strictObject({
  type: z.literal('message'), id: z.templateLiteral(['msg_', z.uuidv7()]), role: z.enum(['developer', 'user']),
  content: z.array(z.strictObject({ type: z.literal('input_text'), text: z.string() })),
  internal_chat_message_metadata_passthrough: z.strictObject({
    turn_id: z.string(), create_time: z.number().nonnegative(),
    content_item_kinds: z.array(z.string()), content_item_metadata: z.array(z.unknown()),
  }),
});
const worldState = z.strictObject({
  full: z.literal(true),
  // Keep every native key in the hashed remainder, including unknown JSON keys.
  state: z.custom<Record<string, unknown>>(state => typeof state === 'object' && state !== null && !Array.isArray(state)),
});
const permissionProfile = {
  type: 'managed', file_system: { type: 'restricted', entries: [
    { path: { type: 'special', value: { kind: 'root' } }, access: 'read' },
  ] }, network: 'restricted',
};
const collaboration = (model: ChatModel, effort: string | null, mode: 'default' | 'plan' = 'default') => ({
  mode, settings: { model, reasoning_effort: effort, developer_instructions: mode === 'plan' ? planInstructions : null },
});
const harness = { provenance: { type: 'harness', hook: false } };
const messageKinds = [
  ['model.base_instructions'],
  ['host_skills.instructions', 'permissions.instructions', 'collaboration_mode.instructions'],
  ['environments.environment_context'],
];
const provenances = [[harness], [{ provenance: { type: 'skills' } }, harness, harness], [harness]];

const fixedShellPaths = new Map([
  ['zsh', ['/bin/zsh']], ['bash', ['/bin/bash', '/usr/bin/bash']], ['sh', ['/bin/sh']],
  ['pwsh', ['/usr/local/bin/pwsh']], ['powershell', []], ['cmd', []],
]);

function loginShellPath() {
  try { return userInfo().shell ?? ''; } catch { return ''; } // Numeric UID without a passwd entry.
}

// Match Codex 0.172.0's Unix passwd lookup and shell fallback order.
export function nativeUnixShell(cwd: string, loginShell = loginShellPath(), platform = process.platform) {
  // Node looks up the effective UID. Codex looks up the real UID.
  if (process.getuid?.() !== process.geteuid?.()) return;
  const loginCommand = basename(loginShell).split('.', 1)[0];
  const loginKind = loginCommand === 'pwsh' ? 'powershell' : loginCommand;
  const pathEntries = process.env.PATH?.split(delimiter) ?? [];
  const isFile = (path: string, executable = false) => {
    try {
      if (executable) accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch { return false; }
  };
  const fallback = platform === 'darwin' ? ['zsh', 'bash'] : ['bash', 'zsh'];
  for (const kind of [...(loginKind ? [loginKind] : []), ...fallback]) {
    if (!fixedShellPaths.has(kind)) continue;
    if (kind === loginKind && isFile(resolve(cwd, loginShell))) return { kind, path: resolve(cwd, loginShell) };
    for (const command of kind === 'powershell' ? ['pwsh', 'powershell'] : [kind]) {
      for (const entry of pathEntries) {
        // Leave `..` and symlinks for the filesystem to resolve, as Codex's `which` does.
        const path = isAbsolute(entry) ? `${entry}/${command}` : `${cwd}/${entry}/${command}`;
        if (isFile(path, true)) return { kind, path };
      }
      const path = fixedShellPaths.get(command)?.find(candidate => isFile(candidate));
      if (path) return { kind, path };
    }
  }
  return { kind: 'sh', path: '/bin/sh' };
}

function localDate(timestamp: string) {
  let zone: string | undefined;
  try { zone = realpathSync('/etc/localtime').split('/zoneinfo/')[1]; } catch { /* zoneinfo link is optional */ }
  zone ??= process.env.TZ ? undefined : Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!zone) return;
  return { zone, date: new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit',
    day: '2-digit' }).format(new Date(timestamp)) };
}

// The caller has already verified the preceding scoped settings against the opened connection.
export function repeatsScopedPreamble(previous:RolloutRecord,current:RolloutRecord) {
  return previous.ordinal !== undefined && current.ordinal === previous.ordinal+1 &&
    current.type === 'event_msg' && current.metadata === undefined && equal(current.payload,previous.payload);
}
const unavailable = Object.assign(() => false, { complete: () => true });

// The caller binds open to its own no-project directory, checks every ordinal
// and keeps these records outside the submitted question and answer.
export function createRolloutContextVerifier(open: RolloutOpenSettings, threadId: string, turnId: string,
  effort: string | undefined, firstTurn: boolean, baseInstructions: string | undefined, plan: boolean, cardTools?: 'enabled' | 'removed', priorSources?:PriorToolSource[]) {
  if (!open) return unavailable;
  const { thread, cwd, model, modelProvider, reasoningEffort } = open;
  const roots = [cwd];
  if (thread.id !== threadId || thread.cwd !== cwd || thread.modelProvider !== modelProvider ||
      !equal(open.runtimeWorkspaceRoots, roots) ||
      !equal(thread.environments, [{ environmentId: 'local', cwd, runtimeWorkspaceRoots: roots }]) ||
      (open.collaborationMode !== undefined && !equal(open.collaborationMode, collaboration(model, reasoningEffort))) ||
      (effort !== undefined && !effortName.safeParse(effort).success)) return unavailable;

  const instructionDigest = baseInstructions && hash(baseInstructions);
  const turnEffort = plan ? null : effort ?? reasoningEffort;
  const scope = open.scope;
  const profile = scope ? { ...permissionProfile, file_system: { type: 'restricted', entries: [
    ...scope.denied.map(path => ({ path: {type: 'path', path}, access: 'deny' })),
    { path: {type: 'special', value: {kind: 'minimal'}}, access: 'read' },
    ...[cwd, scope.helper].map(path => ({ path: {type: 'path', path}, access: 'read' })),
  ] } } : permissionProfile;
  const common = { cwd, model, approval_policy: 'on-request', approvals_reviewer: 'user',
    permission_profile: profile, active_permission_profile: { id: open.activePermissionProfile.id }, disabled_plugin_ids: [] };
  const turnContext = { ...common, ...(scope ? { file_system_sandbox_policy: { kind: 'restricted', entries: profile.file_system.entries } } : {}), turn_id: turnId, root_turn_id: turnId,
    ...(turnEffort === null ? {} : { effort: turnEffort }), comp_hash: '3000',
    collaboration_mode: collaboration(model, plan ? null : turnEffort, plan ? 'plan' : 'default'), multi_agent_version: 'disabled', realtime_active: false,
    summary: 'none', sandbox_policy: { type: 'read-only' } };
  const settings = (settingsEffort: string | null) => ({ type: 'thread_settings_applied', thread_id: threadId,
    thread_settings: { ...common, model_provider_id: modelProvider, requested_approvals_reviewer: 'user',
      runtime_workspace_roots: roots, ...(settingsEffort === null ? {} : { reasoning_effort: settingsEffort }),
      ...(instructionDigest === noPersonality ? { personality: 'none' } : {}), collaboration_mode: collaboration(model, plan ? null : settingsEffort, plan ? 'plan' : 'default') } });
  const appliedSettings = settings(turnEffort);
  // A resumed writer can persist the opening settings or the settings applied by turn/start.
  const resumedSettings = !firstTurn && reasoningEffort !== turnEffort ? settings(reasoningEffort) : undefined;

  // The no-project root and installed system-skills root are the only paths
  // permitted in the stock instructions. Derive the latter from native open.
  const sessions = thread.path.match(/^(.*)\/sessions\/\d{4}\/\d\d\/\d\d\/rollout-[^/]+\.jsonl$/);
  const skillsRoot = sessions && thread.path.endsWith(`-${threadId}.jsonl`)
    ? join(sessions[1]!, 'skills', '.system') : undefined;
  const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
  const xmlCwd = xml(cwd);
  const acl = scope ? [
    ...scope.denied.map(path => `<entry access="deny" escalatable="false"><path>${xml(path)}</path></entry>`),
    '<entry access="read"><special>:minimal</special></entry>',
    ...[cwd, scope.helper].map(path => `<entry access="read"><path>${xml(path)}</path></entry>`),
  ].join('') : '<entry access="read"><special>:root</special></entry>';
  const filesystem = `<filesystem><workspace_roots><root>${xmlCwd}</root></workspace_roots>` +
    `<permission_profile type="managed"><file_system type="restricted">${acl}</file_system></permission_profile></filesystem>`;
  let scopedPermissions: { raw: string; stock: string } | undefined;
  let skillsBody: string | undefined;
  let environment: unknown;
  let setupCount = 0;
  let resumedEnvironment = false;
  let resumedWorld = false;
  let sawContext = false;
  let sawSettings = false;
  const messageIds = new Set<string>();

  const accept = ({ type, metadata, payload, timestamp }: RolloutRecord) => {
    if (plan && (type === 'turn_context' || type === 'event_msg')) {
      const original = payload as { thread_settings?: unknown; collaboration_mode?: unknown } | null;
      const settings = original && (type === 'event_msg' ? original.thread_settings : original) as
        { collaboration_mode?: { settings?: { developer_instructions?: unknown } } } | undefined;
      const mode = settings?.collaboration_mode;
      const text = mode?.settings?.developer_instructions;
      if (typeof text === 'string' && mode?.settings) {
        const normalized = { ...settings, collaboration_mode: { ...mode, settings: { ...mode.settings, developer_instructions: hash(text) } } };
        payload = type === 'event_msg' ? { ...original, thread_settings: normalized } : normalized;
      }
    }
    const cardNamespace = 'mcp__forkwise_cards';
    const toolProvenance = { provenance: { type: 'tool', namespace: 'tool_search' } };
    if (cardTools && !firstTurn && !sawContext) {
      if (type === 'response_item') {
        const item = stockMessage.safeParse(payload);
        const meta = z.strictObject({ history_sequence: z.int(), sampled_through_sequence: z.int(), client_authored: z.literal(false),
          mcp_attribution: z.strictObject({status: z.literal('none')}).optional(), model_search_state: z.literal('unused') }).safeParse(metadata);
        if (item.success && meta.success && item.data.role === 'developer' && meta.data.history_sequence > meta.data.sampled_through_sequence &&
          item.data.internal_chat_message_metadata_passthrough.turn_id === turnId &&
          equal(item.data.internal_chat_message_metadata_passthrough.content_item_kinds, ['tools.deferred_namespaces']) &&
          equal(item.data.internal_chat_message_metadata_passthrough.content_item_metadata, [toolProvenance]) &&
          (cardTools === 'enabled' ? ['Deferred tool namespaces:', 'Added deferred tool namespaces:'] : ['Removed deferred tool namespaces:'])
            .some(label => equal(item.data.content, [{type: 'input_text', text: '<tools>\n' + label + '\n- ' + cardNamespace + '\n</tools>'}]))) return true;
      }
      if (type === 'world_state' && metadata === undefined) {
        const expected = { [cardNamespace]: cardTools === 'enabled' ? '' : null };
        if (equal(payload, { full: false, state: { tools: expected } })) return true;
        if (resumedEnvironment && equal(payload, { full: false, state: { tools: expected, environments: { filesystem } } }))
          payload = { full: false, state: { environments: { filesystem } } };
      }
    }
    if (!firstTurn && scope && !sawContext) {
      // A fresh native process supplies a different helper path on resume.
      if (type === 'response_item' && !resumedEnvironment) {
        const message = stockMessage.safeParse(payload);
        const meta = z.strictObject({ history_sequence: z.int().nonnegative(), sampled_through_sequence: z.int().nonnegative(),
          client_authored: z.literal(false), mcp_attribution: z.strictObject({status: z.literal('none')}),
          model_search_state: z.literal('unused') }).safeParse(normalizePriorAttribution(metadata,priorSources));
        const clock = localDate(timestamp);
        if (!message.success || !meta.success || !clock) return false;
        const item = message.data.internal_chat_message_metadata_passthrough;
        const text = ['<environment_context>', `  <current_date>${clock.date}</current_date>`, `  <timezone>${clock.zone}</timezone>`,
          `  ${filesystem}`, '</environment_context>'].join('\n');
        if (message.data.role !== 'user' || item.turn_id !== turnId ||
            meta.data.sampled_through_sequence >= meta.data.history_sequence ||
            !equal(item.content_item_kinds, messageKinds[2]) || !equal(item.content_item_metadata, provenances[2]) ||
            !equal(message.data.content, [{type: 'input_text', text}])) return false;
        resumedEnvironment = true;
        return true;
      }
      if (type === 'world_state' && resumedEnvironment && !resumedWorld && metadata === undefined &&
          equal(payload, { full: false, state: { environments: { filesystem } } })) {
        resumedWorld = true;
        return true;
      }
    }
    if (type === 'turn_context') {
      if (metadata !== undefined || sawContext || (setupCount !== 0 && setupCount !== 5) || !equal(payload, turnContext))
        return false;
      sawContext = true;
      return true;
    }
    if (type === 'event_msg') {
      if (metadata !== undefined || sawSettings || sawContext !== firstTurn ||
          (!equal(payload, appliedSettings) && !(resumedSettings && equal(payload, resumedSettings)))) return false;
      sawSettings = true;
      return true;
    }
    if (!firstTurn || sawContext || sawSettings) return false;
    if (type === 'world_state') {
      if (metadata !== undefined || setupCount !== 4) return false;
      const world = worldState.safeParse(payload);
      if (!world.success) return false;
      const { host_skills, environments, ...fixed } = world.data.state;
      if (cardTools === 'enabled' && equal(fixed.tools, { [cardNamespace]: '' })) delete fixed.tools;
      if (scope) {
        if (!scopedPermissions || !equal(fixed.permissions, { instructions: scopedPermissions.raw, approved_command_prefixes: [] })) return false;
        fixed.permissions = { instructions: scopedPermissions.stock, approved_command_prefixes: [] };
      }
      if (!instructionDigest || hash(JSON.stringify(fixed)) !== (plan ? bundledPlanWorld : bundledWorld).get(instructionDigest) || !equal(environments, environment) ||
          !equal(host_skills, { body: skillsBody, includeInstructions: true })) return false;
      setupCount++;
      return true;
    }
    if (type !== 'response_item' || setupCount >= 4 || !equal(metadata, {
      history_sequence: setupCount + 1, sampled_through_sequence: 0, client_authored: false,
      ...(setupCount === 0 ? { mcp_attribution: { status: 'none' } } : {}), model_search_state: 'unused',
    })) return false;
    if (setupCount === 0) {
      const tools = stockTools.safeParse(payload);
      if (!tools.success || hash(JSON.stringify(tools.data.tools)) !== stock.tools) return false;
    } else {
      const message = stockMessage.safeParse(payload);
      if (!message.success) return false;
      const { role, content, id, internal_chat_message_metadata_passthrough: meta } = message.data;
      const kinds = messageKinds[setupCount - 1]!;
      if (setupCount === 2 && cardTools === 'enabled') {
        const at = meta.content_item_kinds.indexOf('tools.deferred_namespaces');
        if (at >= 0 && equal(meta.content_item_metadata[at], toolProvenance) &&
          equal(content[at], {type:'input_text', text:'<tools>\nDeferred tool namespaces:\n- ' + cardNamespace + '\n</tools>'})) {
          meta.content_item_kinds.splice(at, 1); meta.content_item_metadata.splice(at, 1); content.splice(at, 1);
        }
      }
      if (meta.turn_id !== turnId || role !== (setupCount === 3 ? 'user' : 'developer') || messageIds.has(id) ||
          !equal(meta.content_item_kinds, kinds) || !equal(meta.content_item_metadata, provenances[setupCount - 1]) ||
          content.length !== kinds.length) return false;
      const text = content[0]!.text;
      if (setupCount === 1 && text !== baseInstructions) return false;
      if (setupCount === 2) {
        let permissions = content[1]!.text;
        if (scope) {
          const block = '\n## Denied filesystem reads\nThe active permission profile denies reading these paths/globs. ' +
            'Do not request escalation or additional permissions to read them; these denials are policy restrictions.\n' +
            scope.denied.map(path => '- path `' + path + '`').join('\n');
          if (!permissions.endsWith(block + '\n</permissions instructions>')) return false;
          const stockText = permissions.slice(0, -block.length - '\n</permissions instructions>'.length) + '\n</permissions instructions>';
          const fragmentHash = (text: string) => {
            const digest = createHash('sha1').update('codex-world-state-fragment-v1\0');
            for (const part of ['developer', text]) {
              const bytes = Buffer.from(part.replaceAll('\r\n', '\n'));
              const size = Buffer.alloc(8);
              size.writeBigUInt64BE(BigInt(bytes.length));
              digest.update(size).update(bytes);
            }
            return digest.digest('hex');
          };
          scopedPermissions = { raw: fragmentHash(permissions), stock: fragmentHash(stockText) };
          permissions = stockText;
        }
        if (!skillsRoot || !text.includes(skillsRoot) || text.includes('[SYSTEM_SKILLS]') ||
            hash(text.replace(skillsRoot, '[SYSTEM_SKILLS]')) !== stock.skills ||
            hash(permissions) !== stock.permissions || hash(content[2]!.text) !== (plan ? 'c672d2e5d764ef24e6c1bf13499f8a2cbc677544c29fd310353332cdc6afa6fe'
              : model === codexChatModel ? stock.collaboration : '7f45d7d6986a761101d46d185824ce65c321ca0f02cea7497fc46d60ffae417b')) return false;
        skillsBody = text.slice('<skills_instructions>'.length, -'</skills_instructions>'.length);
      }
      if (setupCount === 3) {
        const shell = nativeUnixShell(cwd)?.kind;
        if (!shell) return false;
        // The native app-server does not inherit the workbench's TZ override.
        const clock = localDate(timestamp);
        if (!clock) return false;
        const { date, zone } = clock;
        const expected = ['<environment_context>', `  <cwd>${xmlCwd}</cwd>`, `  <shell>${shell}</shell>`,
          `  <current_date>${date}</current_date>`, `  <timezone>${zone}</timezone>`,
          `  ${filesystem}`, '</environment_context>'].join('\n');
        if (text !== expected) return false;
        environment = { environments: { local: { cwd, status: 'available', shell } },
          current_date: date, timezone: zone, filesystem };
      }
      messageIds.add(id);
    }
    setupCount++;
    return true;
  };
  return Object.assign(accept, { complete: () => (!resumedEnvironment || (resumedWorld && sawContext)) && (setupCount === 0 || (setupCount === 5 && sawContext && sawSettings)) });
}
