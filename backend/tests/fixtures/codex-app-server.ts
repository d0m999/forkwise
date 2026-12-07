import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function installCodexAppServerFixture(executable: string, nativeHome: string, model = 'gpt-6-luna') {
  const modelSettings = join(nativeHome, 'fixture-models.json');
  const nativeRequests = join(nativeHome, 'fixture-requests');
  const rerouteSignal = join(nativeHome, 'fixture-reroute');
  const resultSignal = join(nativeHome, 'fixture-result');
  writeFileSync(executable, `#!${process.execPath}
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const nativeArgs = process.argv.slice(2);
const nativeProjectPlan = nativeArgs.includes('chatgpt_base_url="https://chatgpt.com/backend-api/"');
const profile = 'forkwise-native-project';
const fileConfig = 'permissions.' + profile + '={ filesystem = { ';
let planFilesystem;
const integrationOverrides = [];
if (nativeProjectPlan) {
  const defaultIndex = nativeArgs.indexOf('default_permissions=' + JSON.stringify(profile));
  const overrides = nativeArgs.splice(defaultIndex + 1);
  for (let index = 0; index < overrides.length; index += 2) {
    assert.equal(overrides[index], '-c');
    integrationOverrides.push(overrides[index + 1]);
  }
  const [option, filesystem, defaultOption, defaultValue] = nativeArgs.splice(-4);
  assert.equal(option, '-c');
  assert.ok(filesystem.startsWith(fileConfig) && filesystem.endsWith(' } }'));
  assert.deepEqual([defaultOption, defaultValue], ['-c', 'default_permissions=' + JSON.stringify(profile)]);
  planFilesystem = Object.fromEntries(filesystem.slice(fileConfig.length, -4).split(', ')
    .map(entry => entry.split(' = ').map(value => JSON.parse(value))));
  assert.equal(planFilesystem[':minimal'], 'read');
  assert.equal(planFilesystem[':workspace_roots'], 'read');
}
if (process.env.FORKWISE_TURN_CARD_TOKEN) {
  assert.equal(nativeArgs.at(-2), '-c');
  assert.match(nativeArgs.at(-1), /^mcp_servers[.]forkwise_cards=/);
  assert.ok(!nativeArgs.at(-1).includes(process.env.FORKWISE_TURN_CARD_TOKEN));
  nativeArgs.splice(-2);
}
assert.deepEqual(nativeArgs, [
  'app-server', '--listen', 'stdio://', '-c', 'agents.enabled=false', '-c', 'features.multi_agent_v2=false',
  ...(nativeProjectPlan ? ['-c', 'model_provider="openai"', '-c', 'chatgpt_base_url="https://chatgpt.com/backend-api/"',
    '-c', 'features.hooks=false', '-c', 'features.plugins=false', '-c', 'features.apps=false', '-c', 'web_search="disabled"'] : []),
]);
assert.equal(process.env.CODEX_HOME, ${JSON.stringify(nativeHome)});
assert.equal(process.env.ACCESS_TOKEN, undefined);
assert.equal(process.env.OPENAI_API_KEY, undefined);
const accountPath = join(process.env.CODEX_HOME, 'native-account.json');

const { models, startId, inheritedTurn, recordsDirectory = process.cwd(), reportedCwd = process.cwd(), omitResumeCwd, nextModelPage, modelListError, openedModel, reroutedModel, completedModel, interruptOutcome, holdClose, holdReaderClose, omitRecordedTurn,
  terminalSettings, restrictReopenedTerminal, failModelAfterResume, holdTurn, disconnectAfterAcceptedTurn, preview, streaming, abortBeforeMessage,
  holdResume, holdStartResponse, loseNativeStartReply, firstNativeBootstrap, hiddenNativeOutput, overbroadNativeTurnContext, nativeStartRejection, omitNativeCompletion, legacyProjectedCommand, verifiedNativeWriter, nativeResumeAppend, ownedRolloutTelemetry, holdPreflight, holdHistoryRead, failSecondResultRead, nativeOpenApprovalMismatch, nativeTurnPermission, nativePermissionRollout,
  startReplyAfterReroute, onlyUnrelatedCompletion, recordedTurnStatus, notifiedTurnStatus, delayedRecordedTurn, externalTurnModel, failedTurn, nativeFailureReason, nativeWriterBusy, invalidPrompt,
  rolloutMessages, requireNoCardTools, nativeReadPaths, changedNativeInput, changedNativeProfile, unchangedNativeIntegrations, unchangedNativeHooks,
  nativeInstructionSource, nativeProjectInstructions, nativeConfigurationUpdate, nativeToolDelta,
  answerWithMissingReference, lifecycleMetadata, firstSessionHeader, textRollout, expectedEffort, expectedModel, plan, interactive, approvalAfterPreview,
  commandApproval, blockedCommand, contextUsage, inputRecord, toolStartBeforeApproval, retainInterruptedToolItems,
  approvalFilePath = 'synthetic-marker', legacyNamedReadOnly,
  cancelApprovalUnapplied } = JSON.parse(readFileSync(${JSON.stringify(modelSettings)}, 'utf8'));
if (requireNoCardTools) assert.equal(process.env.FORKWISE_TURN_CARD_TOKEN, undefined);
const model = expectedModel ?? ${JSON.stringify(model)};
const nativeDefault = models.find(candidate => candidate.isDefault)?.model;
const print = event => process.stdout.write(JSON.stringify(event) + '\\n');
const load = id => JSON.parse(readFileSync(join(recordsDirectory, id + '.json'), 'utf8'));
const eventLine = (timestamp, payload) => JSON.stringify({timestamp, type: 'event_msg', payload}) + '\\n';
const historyMode = textRollout || firstSessionHeader && rolloutMessages === 'pagedItems' ? 'paginated' : 'legacy';
const cwd = process.cwd();
const openSettings = { cwd, modelProvider: 'openai', runtimeWorkspaceRoots: [cwd], disabledPluginIds: [], instructionSources: [],
  approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'readOnly', networkAccess: false },
  activePermissionProfile: { id: ':read-only', extends: null }, reasoningEffort: 'low' };
const nativePlanOpen = { ...openSettings, activePermissionProfile: { id: profile, extends: null },
  instructionSources: nativeProjectInstructions === 'missing-source' ? [] :
    [join(process.env.CODEX_HOME, 'AGENTS.md'), nativeInstructionSource ?? join(cwd, 'AGENTS.md')] };
const nativePlanParams = { modelProvider: 'openai', permissions: profile, approvalPolicy: 'on-request', approvalsReviewer: 'user' };
let nativeApprovalPolicy = 'on-request';
const mcpOverride = 'mcp_servers.fixture_mcp.enabled=false';
const pluginOverride = 'plugins.fixture-plugin@catalog.enabled=false';
const integrationsDisabled = [mcpOverride, pluginOverride].every(name => integrationOverrides.includes(name));
const environments = [{ environmentId: 'local', cwd, runtimeWorkspaceRoots: [cwd] }];
const settings = (threadId, approvalPolicy = 'never') => ({ type: 'thread_settings_applied', thread_id: threadId,
  thread_settings: { model, approval_policy: approvalPolicy } });
const recordedHome = realpathSync(process.env.CODEX_HOME);
const appliedPlanSettings = { cwd, model, model_provider_id: 'openai', runtime_workspace_roots: [cwd],
  approval_policy: 'on-request', approvals_reviewer: 'user', active_permission_profile: { id: profile },
  permission_profile: { type: 'managed', network: 'restricted', file_system: {
    type: 'restricted', entries: [
      ...(nativeProjectPlan ? Object.entries(planFilesystem).filter(([, access]) => access === 'deny')
        .map(([path, access]) => ({ path: { type: 'path', path }, access })) : []),
      { path: { type: 'special', value: { kind: 'minimal' } }, access: 'read' },
      ...[cwd, join(recordedHome, 'tmp', 'arg0-macos', 'codex-arg0aBc123'),
        join(recordedHome, 'memories')].map(path => ({ path: { type: 'path', path }, access: 'read' })),
    ],
  } } };
const flushSettings = (thread, change) => {
  const timestamp = '2026-11-27T08:01:00.111222333Z';
  if (nativeProjectPlan) {
    const { ordinal } = JSON.parse(readFileSync(thread.path, 'utf8').trimEnd().split('\\n').at(-1));
    const payload = change === 'nativeHidden' ? { type: 'fixture_unknown_context', text: '未核验材料占位' }
      : { type: 'thread_settings_applied', thread_id: thread.id, thread_settings: { ...appliedPlanSettings, approval_policy: nativeApprovalPolicy },
        ...(change === 'hiddenSettings' && { injected_messages: ['未核验材料占位'] }) };
    if (change === 'missingFilesystemDeny' || change === 'addedFilesystemRead') {
      const profile = appliedPlanSettings.permission_profile;
      const entries = [...profile.file_system.entries];
      if (change === 'missingFilesystemDeny') entries.splice(entries.findIndex(entry => entry.access === 'deny'), 1);
      else entries.push({ path: { type: 'path', path: dirname(process.env.CODEX_HOME) }, access: 'read' });
      payload.thread_settings = { ...appliedPlanSettings, permission_profile: {
        ...profile, file_system: { ...profile.file_system, entries },
      } };
    }
    appendFileSync(thread.path, JSON.stringify({ timestamp, ordinal: ordinal + 1, type: 'event_msg', payload }) + '\\n');
  } else {
    appendFileSync(thread.path, eventLine(timestamp, change === 'unknown' ? { type: 'fixture_unknown_context', text: '未核验材料占位' }
      : settings(thread.id, change === 'changed' ? 'on-request' : 'never')));
  }
};
async function waitForSignal(path) {
  while (!existsSync(path)) await new Promise(resolve => setTimeout(resolve, 10));
}
let authenticated = false;
let reroutedTurn;
let verifyingResult = false;
let resumedForTerminal;
let resumedNativeThread;
let heldTurn;
let pendingRecordedTurn;
let resultReads;
let answerNative;
let inputTurnFinished = false;
for await (const line of createInterface({input: process.stdin})) {
  const {id, method, params, result: nativeReply} = JSON.parse(line);
  if (id === 0 && !method && nativeReply && answerNative) {
    answerNative(nativeReply);
    continue;
  }
  if (method) appendFileSync(${JSON.stringify(nativeRequests)}, method + '\\n', { mode: 0o600 });
  const respond = result => print({id, result});
  if (method === 'initialize') {
    writeFileSync(join(process.env.CODEX_HOME, 'started'), '');
    respond(verifiedNativeWriter ? { userAgent: 'forkwise/0.174.0 (Mac OS; arm64)', platformOs: 'macos' } : {});
  } else if (method === 'config/read' && nativeProjectPlan) {
    assert.deepEqual(params, { cwd, includeLayers: false });
    respond({ config: { features: { plugins: false, apps: false, hooks: unchangedNativeHooks === true }, web_search: 'disabled',
      mcp_servers: { fixture_mcp: { enabled: unchangedNativeIntegrations || !integrationOverrides.includes(mcpOverride) } },
      plugins: { 'fixture-plugin@catalog': { enabled: !integrationOverrides.includes(pluginOverride) } },
      default_permissions: profile, permissions: { [profile]: {
      description: null, extends: null, workspace_roots: null, credentials: null,
      filesystem: { ...planFilesystem, glob_scan_max_depth: null }, network: changedNativeProfile ? { enabled: true } : null,
    } } } });
  } else if (method === 'config/read' && legacyNamedReadOnly) {
    assert.deepEqual(params, { cwd, includeLayers: false });
    respond({ config: { default_permissions: 'fixture-read-only', permissions: { 'fixture-read-only': { filesystem: {
      ':minimal': 'read', ':workspace_roots': 'read', '/Users': 'deny', '/Volumes': 'deny', '/private/tmp': 'deny', '/private/var/folders': 'deny',
    } } } } });
  } else if (method === 'account/read') {
    assert.deepEqual(params, { refreshToken: false });
    const savedAccount = existsSync(accountPath) && JSON.parse(readFileSync(accountPath, 'utf8'));
    authenticated = savedAccount && savedAccount.expiresAt > Date.now();
    respond({ account: authenticated ? { type: savedAccount.type ?? 'chatgpt', email: 'fixture@example.com', planType: 'plus' } : null });
  } else if (method === 'collaborationMode/list') {
    respond({ data: [{ name: 'Plan', mode: 'plan' }] });
  } else if (method === 'model/list') {
    assert.equal(authenticated, true);
    if (modelListError || (failModelAfterResume && resumedForTerminal))
      print({ id, error: { code: -32603, message: 'model list unavailable' } });
    else respond(params.cursor === 'next-models'
      ? { data: nextModelPage, nextCursor: null }
      : { data: models, nextCursor: nextModelPage ? 'next-models' : null });
  } else if (method === 'thread/start') {
    assert.equal(authenticated, true);
    if (nativeProjectPlan) assert.equal(integrationsDisabled, true);
    const { model: requested, ...openParams } = params;
    assert.equal(requested, model);
    if (nativeProjectPlan) {
      assert.ok(['on-request', 'never'].includes(openParams.approvalPolicy));
      nativeApprovalPolicy = openParams.approvalPolicy;
    }
    assert.deepEqual(openParams, { cwd, ...(nativeProjectPlan ? { ...nativePlanParams, approvalPolicy: nativeApprovalPolicy } : {}) });
    const id = startId ?? randomUUID();
    if (delayedRecordedTurn) {
      const path = join(recordsDirectory, id + '.json');
      writeFileSync(path, JSON.stringify({id, path: path + 'l', turns: [], status: {type: 'idle'}, model}), {mode: 0o600});
    }
    respond({thread: {id, path: firstSessionHeader ? join(recordsDirectory, id + '.jsonl') : null, turns: inheritedTurn ? [{ id: 'existing', status: 'completed', items: [] }] : [],
      status: {type: 'idle'}, source: 'vscode', originator: 'codex_cli_rs', cliVersion: '0.172.0', historyMode,
      ...(textRollout || legacyNamedReadOnly ? { cwd, model, modelProvider: 'openai', environments } : {})},
      ...(textRollout ? openSettings : {}), cwd: reportedCwd, modelProvider: 'openai', model: openedModel ?? requested ?? nativeDefault,
      ...(nativeProjectPlan ? { ...nativePlanOpen, cwd: reportedCwd, approvalPolicy: nativeOpenApprovalMismatch ? 'on-request' : nativeApprovalPolicy } : {}),
      ...(legacyNamedReadOnly ? { ...openSettings, activePermissionProfile: { id: 'fixture-read-only', extends: null } } : {})});
  } else if (method === 'thread/resume') {
    assert.equal(authenticated, true);
    if (nativeProjectPlan) assert.equal(integrationsDisabled, true);
    const { model: requested, excludeTurns, ...openParams } = params;
    assert.equal(requested, model);
    assert.ok(excludeTurns === undefined || excludeTurns === true);
    if (nativeProjectPlan) {
      assert.ok(['on-request', 'never'].includes(openParams.approvalPolicy));
      nativeApprovalPolicy = openParams.approvalPolicy;
    }
    assert.deepEqual(openParams, { threadId: params.threadId, cwd, ...(nativeProjectPlan ? { ...nativePlanParams, approvalPolicy: nativeApprovalPolicy } : {}) });
    if (nativeWriterBusy) {
      print({ id, error: { code: -32600, message: 'thread ' + params.threadId + ' already has an active writer' } });
      continue;
    }
    const thread = load(params.threadId);
    if (nativeProjectPlan) resumedNativeThread = params.threadId;
    if (excludeTurns && nativeResumeAppend) flushSettings(thread, nativeResumeAppend === 'hidden' ? 'nativeHidden' : nativeResumeAppend);
    if (holdResume === 'all' || !excludeTurns && holdResume) await waitForSignal(${JSON.stringify(resultSignal)});
    if (!excludeTurns) {
      if (terminalSettings && terminalSettings !== 'onClose') flushSettings(thread, terminalSettings);
    }
    if (!excludeTurns || restrictReopenedTerminal) resumedForTerminal = thread;
    respond({...(omitResumeCwd ? {} : { cwd: reportedCwd }), thread: {...thread, preview: thread.turns.at(-1)?.items[0]?.content?.[0]?.text ?? '',
      ...(nativeProjectPlan ? { environments, ...(excludeTurns ? { turns: [] } : {}) } : {}) },
      model: openedModel ?? requested ?? nativeDefault, approvalPolicy: restrictReopenedTerminal ? 'never' : 'on-request',
      approvalsReviewer: 'user',
      sandbox: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
      reasoningEffort: 'medium', ...(nativeProjectPlan ? { ...nativePlanOpen, approvalPolicy: nativeOpenApprovalMismatch ? 'on-request' : nativeApprovalPolicy } : {}) });
  } else if (method === 'thread/list') {
    assert.deepEqual(params.sourceKinds, ['cli']);
    assert.equal(params.archived, false);
    const rows = readdirSync(recordsDirectory).filter(name => /^[a-f0-9-]{36}\\.json$/.test(name))
      .map(name => JSON.parse(readFileSync(join(recordsDirectory, name), 'utf8'))).filter(row => row.source === 'cli' && !row.archived && (!params.includedThreadIds || params.includedThreadIds.includes(row.id)));
    const offset = params.cursor ? Number(params.cursor) : 0;
    respond({ data: rows.slice(offset, offset + 1), nextCursor: rows.length > offset + 1 ? String(offset + 1) : null });
  } else if (method === 'thread/read') {
    if (['readDisconnect', 'unansweredReadDisconnect'].includes(inputRecord) && inputTurnFinished) process.exit(0);
    if (failSecondResultRead && resultReads !== undefined && ++resultReads === 2) {
      print({ id, error: { code: -32000, message: 'synthetic thread/read failure' } });
      continue;
    }
    const previewHold = join(process.env.CODEX_HOME, 'fixture-hold-preview');
    if (streaming && params.includeTurns === false && existsSync(join(process.env.CODEX_HOME, 'fixture-reject-preview-read'))) {
      print({ id, error: { code: -32000, message: 'synthetic preview thread/read failure' } });
      continue;
    }
    if (streaming && params.includeTurns === false && existsSync(previewHold)) {
      writeFileSync(join(process.env.CODEX_HOME, 'fixture-preview-held'), '');
      await waitForSignal(join(process.env.CODEX_HOME, 'fixture-release-preview'));
    }
    if (params.includeTurns === false && !existsSync(join(recordsDirectory, params.threadId + '.json'))) {
      print({ id, error: { code: -32600, message: 'thread has no readable history yet' } });
      continue;
    }
    if (verifyingResult || holdHistoryRead || (holdPreflight && resumedForTerminal)) await waitForSignal(${JSON.stringify(resultSignal)});
    const thread = load(params.threadId);
    if (pendingRecordedTurn?.threadId === params.threadId) {
      if (delayedRecordedTurn === 'inProgress') {
        thread.turns.push({ ...pendingRecordedTurn.turn, status: 'inProgress' });
        thread.model = completedModel ?? model;
      }
      if (delayedRecordedTurn === 'hiddenBeforeFlush') flushSettings(thread, 'unknown');
      if (['projectionOnly', 'hiddenBeforeNotice'].includes(delayedRecordedTurn)) thread.turns.pop();
      else pendingRecordedTurn.saveTurn();
      pendingRecordedTurn = undefined;
      if (delayedRecordedTurn === 'missingThenExtraTurn') {
        const updated = load(params.threadId);
        updated.model = externalTurnModel ?? model;
        updated.turns.push({ id: 'external-turn', status: 'completed', items: [
          { id: 'external-message', type: 'agentMessage', text: '其他来源的合成回答' },
        ] });
        writeFileSync(join(recordsDirectory, params.threadId + '.json'), JSON.stringify(updated));
      }
    }
    respond({thread: { ...thread, ...(resumedNativeThread === thread.id && { cwd }),
      ...(contextUsage !== undefined && thread.status.type === 'idle' && heldTurn?.threadId !== thread.id && resumedNativeThread !== thread.id &&
        { status: { type: 'notLoaded' } }),
      ...(params.includeTurns === false && { turns: [] }) }});
  } else if (method === 'thread/turns/list') {
    if (params.itemsView === 'notLoaded' && !existsSync(join(recordsDirectory, params.threadId + '.json'))) {
      respond({ data: [], nextCursor: null });
      continue;
    }
    const { turns } = load(params.threadId);
    if (params.itemsView === 'notLoaded') {
      assert.deepEqual(params, { threadId: params.threadId, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' });
      respond({ data: turns.slice(-1).map(({ id, status }) => ({ id, status, items: [] })), nextCursor: null });
    } else respond({ data: turns, nextCursor: null });
  } else if (method === 'thread/items/list') {
    const turns = load(params.threadId).turns.filter(turn => !params.turnId || turn.id === params.turnId);
    respond({ data: turns.flatMap(turn => turn.items.map(item => ({ ...item, turnId: turn.id }))), nextCursor: null });
  } else if (method === 'turn/start') {
    assert.equal(params.model, model);
    const { clientUserMessageId, effort, collaborationMode, ...turnParams } = params;
    assert.deepEqual(collaborationMode, plan ? { mode: 'plan', settings: { model, reasoning_effort: null, developer_instructions: null } } : undefined);
    if (clientUserMessageId !== undefined) assert.equal(typeof clientUserMessageId, 'string');
    assert.equal(effort, expectedEffort);
    assert.deepEqual(Object.keys(turnParams).sort(), ['input', 'model', 'threadId']);
    assert.equal(turnParams.input.length, 1);
    assert.equal(turnParams.input[0].type, 'text');
    const threadId = params.threadId;
    const path = join(recordsDirectory, threadId + '.json');
    let turns = [];
    try { turns = load(threadId).turns; } catch {}
    const turnId = randomUUID();
    const itemId = randomUUID();
    const missing = answerWithMissingReference && /\\[\\[fw-missing:[0-9a-f-]{36}\\]\\]/.exec(params.input[0].text)?.[0];
    const streamLabel = /^(甲|乙)的合成问题$/.exec(params.input[0].text)?.[1] ?? '';
    const prefix = '正在生成的合成片段' + streamLabel;
    const firstChunk = missing ? prefix + missing.slice(0, 24) : prefix;
    const secondChunk = (missing ? missing.slice(24) : '') + '，第二段。';
    const answer = streaming ? firstChunk + secondChunk : reroutedModel || completedModel ? '错误模型的合成回答' : missing ? '财报段。\\n\\n缺少'+missing+'，无法核对。' : '合成回答';
    const status = failedTurn ? 'failed' : reroutedModel && interruptOutcome !== 'completed' ? 'interrupted' : 'completed';
    const turn = {id: turnId, status, ...(failedTurn ? {error: {message: '合成失败',
      codexErrorInfo: nativeFailureReason ?? (invalidPrompt ? 'other' : lifecycleMetadata ? { httpConnectionFailed: { httpStatusCode: 503 } } : null)}} : {}), items: [
      {id: randomUUID(), type: 'userMessage', content: params.input, ...(clientUserMessageId ? {clientId:clientUserMessageId} : {})},
      {id: itemId, type: 'agentMessage', text: answer}
    ]};
    if (legacyProjectedCommand && turns.length === 1) {
      turn.items.push({ id: randomUUID(), type: 'commandExecution', cwd, command: '/bin/pwd', aggregatedOutput: null, exitCode: 0 });
    }
    if (nativeProjectPlan && nativeReadPaths) {
      const definitions = ['-D', 'WORKSPACE=' + cwd, '-D', 'FIXTURE=' + dirname(process.env.CODEX_HOME)];
      const rules = ['(require-all (subpath (param "FIXTURE")) (require-not (subpath (param "WORKSPACE"))))'];
      for (const [path, access] of Object.entries(planFilesystem)) if (access === 'deny') {
        const name = 'DENIED' + rules.length;
        definitions.push('-D', name + '=' + path);
        rules.push('(subpath (param "' + name + '"))');
      }
      const seatbelt = '(version 1)(allow default)(deny file-read* file-write* ' + rules.join(' ') + ')';
      for (const path of nativeReadPaths) {
        let output = '读取被拒绝';
        try {
          output = execFileSync('/usr/bin/sandbox-exec', [...definitions, '-p', seatbelt, '/bin/cat', path],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        } catch {}
        turn.items.push({ id: randomUUID(), type: 'commandExecution', command: 'cat ' + path, aggregatedOutput: output });
      }
    }
    const delta = {method: 'item/agentMessage/delta', params: {threadId, turnId, itemId, delta: answer}};
    const inputQuestions = inputRecord
      ? [{ id: 'which', header: '合成私密选择', question: '请输入合成回答', isSecret: inputRecord !== 'verified', isOther: true,
        options: [{ label: '甲', description: '合成选项甲' }] }]
      : [{ id: 'which', header: '合成选择', question: '选择一个合成值', options: [{ label: 'A', description: '选项 A' }] }];
    let inputResult;
    const taskStarted = { type: 'task_started', turn_id: turnId, root_turn_id: turnId,
      model_context_window: contextUsage ?? null, collaboration_mode_kind: 'default' };
    const broadProfile = { type: 'managed', file_system: { type: 'restricted', entries: [
      { path: { type: 'special', value: { kind: 'root' } }, access: 'read' },
    ] }, network: 'restricted' };
    const permission_profile = nativeProjectPlan && firstNativeBootstrap !== 'overbroadFilesystem'
      ? appliedPlanSettings.permission_profile : broadProfile;
    const shared = { cwd: textRollout === 'foreignRoot' ? '/other-project' : cwd, model, approval_policy: nativeApprovalPolicy,
      approvals_reviewer: 'user', permission_profile, active_permission_profile: { id: nativeProjectPlan ? profile : ':read-only' },
      disabled_plugin_ids: [], collaboration_mode: { mode: 'default', settings: { model, reasoning_effort: 'low',
        developer_instructions: textRollout === 'foreignInstructions' ? '其他材料' : null } } };
    const permissionContext = { ...shared, turn_id: turnId, root_turn_id: turnId, comp_hash: '3000',
      ...(nativeTurnPermission === 'mismatch' && { approval_policy: 'on-request' }),
      ...(overbroadNativeTurnContext && { permission_profile: broadProfile }),
      multi_agent_version: 'disabled', realtime_active: false, effort: 'low', summary: 'none', sandbox_policy: { type: 'read-only' } };
    const recordPermissionDuringTurn = nativeProjectPlan && nativePermissionRollout &&
      !nativeStartRejection && !loseNativeStartReply && !abortBeforeMessage;
    if (recordPermissionDuringTurn) {
      const rollout = path + 'l';
      const timestamp = '2026-11-27T08:00:00.000Z';
      const first = !existsSync(rollout);
      let ordinal = first ? 0 : JSON.parse(readFileSync(rollout, 'utf8').trimEnd().split('\\n').at(-1)).ordinal + 1;
      const rows = [];
      const record = (type, payload) => rows.push(JSON.stringify({ timestamp, ordinal: ordinal++, type, payload }));
      if (first) record('session_meta', { id: threadId, session_id: threadId, timestamp, cwd, cli_version: '0.174.0',
        model_provider: 'openai', source: 'vscode', originator: 'codex_cli_rs', history_mode: historyMode,
        base_instructions: { text: '', provenance: { type: 'model', model } } });
      record('event_msg', taskStarted);
      if (nativeTurnPermission !== 'missing') record('turn_context', permissionContext);
      appendFileSync(rollout, rows.join('\\n') + '\\n', { mode: 0o600 });
    }
    const saveTurn = () => {
      if (!omitRecordedTurn) turns.push({ ...turn, status: recordedTurnStatus ?? turn.status });
      else if (existsSync(path)) return;
      const recording = path + 'l';
      const firstDelayedTurn = (delayedRecordedTurn || nativeProjectPlan) && turns.length === 1 && !existsSync(recording);
      const lastOrdinal = existsSync(recording) ? JSON.parse(readFileSync(recording, 'utf8').trimEnd().split('\\n').at(-1)).ordinal : undefined;
      let ordinal = lastOrdinal !== undefined ? lastOrdinal + 1 : historyMode === 'paginated' ? 0 : undefined;
      const appendRecord = (timestamp, type, payload, metadata) => appendFileSync(recording, JSON.stringify({ timestamp,
        ...(ordinal !== undefined ? { ordinal: ordinal++ } : {}), type, payload, ...(metadata ? { metadata } : {}),
      }) + '\\n', {mode: 0o600});
      if (firstDelayedTurn && firstSessionHeader) {
        const timestamp = '2026-11-27T08:00:00.000Z';
        appendRecord(timestamp, 'session_meta', {
          id: firstSessionHeader === 'foreignThread' ? randomUUID() : threadId, session_id: threadId, timestamp,
          cwd: process.cwd(), originator: 'codex_cli_rs', cli_version: nativeConfigurationUpdate || nativeToolDelta ? '0.174.0' : '0.172.0', source: 'vscode', model_provider: 'openai',
          base_instructions: { text: firstSessionHeader === 'foreignModelInstructions' ? '额外的合成初始指令' : '',
            provenance: firstSessionHeader === 'customInstructions'
            ? { type: 'custom' } : { type: 'model', model } }, history_mode: historyMode,
        });
      }
      if (!existsSync(recording) && !firstDelayedTurn)
        writeFileSync(recording, eventLine('2026-11-27T08:00:00.111222333Z', settings(threadId)), {mode: 0o600});
      if (!recordPermissionDuringTurn && contextUsage === undefined && (firstDelayedTurn || rolloutMessages || lifecycleMetadata || abortBeforeMessage)) {
        const started = { ...taskStarted };
        if (lifecycleMetadata) Object.assign(started, {
          trace_id: 'a'.repeat(32), turn_attribution: { turn_id: turn.id, root_turn_id: turn.id, turn_trigger: null,
            parent_turn_id: lifecycleMetadata === 'foreignAttribution' ? 'other-turn' : null, initiating_agent_path: null },
        });
        appendRecord('2026-11-27T08:00:00Z', 'event_msg', started);
      }
      if (textRollout && !(nativeProjectPlan && abortBeforeMessage)) {
        // Codex 0.172.0 paginated text turn. The response message ID and the
        // completed UserMessage item ID are separate native identifiers.
        const timestamp = '2026-11-27T08:00:00.000Z';
        if (!recordPermissionDuringTurn && nativeTurnPermission !== 'missing' &&
            (turns.length !== 1 || !firstNativeBootstrap || nativeTurnPermission === 'verified'))
          appendRecord(timestamp, 'turn_context', permissionContext);
        if (turns.length !== 1 || firstNativeBootstrap !== 'missingInlineSettings')
          appendRecord(timestamp, 'event_msg', { type: 'thread_settings_applied', thread_id: threadId, thread_settings: {
            ...shared, model_provider_id: 'openai', requested_approvals_reviewer: 'user', runtime_workspace_roots: [cwd], reasoning_effort: 'low',
          } });
        if (turns.length === 1 && firstNativeBootstrap === 'developerText') appendRecord(timestamp, 'response_item', {
          type: 'message', role: 'developer', content: [{ type: 'input_text', text: '未核实开发者上下文' }],
          internal_chat_message_metadata_passthrough: { turn_id: turnId },
        });
        if (turns.length === 1 && firstNativeBootstrap === 'worldState') appendRecord(timestamp, 'world_state', {
          full: true, state: { additional_context: '未核实世界状态内容' },
        });
        if (nativeProjectInstructions) {
          const instructions = '本项目原生指令';
          const environmentCwd = nativeProjectInstructions === 'foreign-directory' ? '/other-project' : cwd;
          const heading = '# AGENTS.md instructions' + (nativeProjectInstructions === 'project-combined' ? ' for ' + cwd : '');
          appendRecord(timestamp, 'response_item', { type: 'message', role: 'user',
            content: [{ type: 'input_text', text: heading + '\\n\\n<INSTRUCTIONS>\\n' + instructions + '\\n</INSTRUCTIONS>' },
              { type: 'input_text', text: '<environment_context>\\n<cwd>' + environmentCwd + '</cwd>\\n</environment_context>' }],
            internal_chat_message_metadata_passthrough: { turn_id: turnId,
              content_item_kinds: ['agents_md.instructions', 'environments.environment_context'],
              content_item_metadata: [{ provenance: { type: nativeProjectInstructions === 'wrong-source' ? 'user' : 'agents_md' } },
                { provenance: { type: 'harness', hook: false } }],
            },
          }, { client_authored: false });
          appendRecord(timestamp, 'world_state', { full: true, state: { agents_md: {
            text: nativeProjectInstructions === 'different-snapshot' ? '不同的指令快照' : instructions,
          } } });
        }
        if (nativeToolDelta && turns.length === 1) {
          appendRecord(timestamp, 'world_state', { full: true, state: { tools: { mcp__fixture__search: '合成说明。' } } });
        }
        if (nativeToolDelta === 'preInputTool' && turns.length === 2) appendRecord(timestamp, 'response_item', {
          type: 'additional_tools', role: 'developer', tools: [{ name: 'not-a-native-tool' }],
        });
        if (nativeToolDelta === 'hiddenWorld' && turns.length === 2) appendRecord(timestamp, 'world_state', {
          full: false, state: { additional_context: '不在项目授权范围内的隐藏内容' },
        });
        const id = 'msg_01900000-0000-7000-8000-000000000001';
        appendRecord(timestamp, 'response_item', { type: 'message', id, role: 'user',
          content: [{ type: 'input_text', text: params.input[0].text }],
          internal_chat_message_metadata_passthrough: { turn_id: turnId, create_time: 1795766400.001,
            content_item_kinds: ['user.text'], content_item_metadata: [{ provenance: { type: 'user' } }] },
        }, { history_sequence: 5, sampled_through_sequence: 0, retained_source: { id: {
          message_id: id, turn_id: textRollout === 'foreignMetadata' ? randomUUID() : turnId, role: 'user',
        }, revision: 'retained_01900000-0000-7000-8000-000000000002', complete: true }, client_authored: false, user_input_order: 0,
          mcp_attribution: { status: 'none' }, model_search_state: 'unused' });
        if (changedNativeInput) appendRecord(timestamp, 'response_item', { type: 'message', role: 'user',
          content: [{ type: 'input_text', text: '非本轮问题' }],
          internal_chat_message_metadata_passthrough: { turn_id: turnId, content_item_kinds: ['user.text'] },
        });
      }
      if (abortBeforeMessage) {
        if (abortBeforeMessage !== 'missingMarker') appendRecord('2026-11-27T08:00:01Z', 'response_item', {
          type: 'message', id: 'msg_01900000-0000-7000-8000-000000000001', role: 'user',
          content: [{ type: 'input_text', text: '<turn_aborted>\\n' +
            'The user interrupted the previous turn on purpose. Any running unified exec processes may still be running in the background. ' +
            'If any tools/commands were aborted, they may have partially executed.\\n</turn_aborted>' }],
          internal_chat_message_metadata_passthrough: {
            turn_id: turnId, create_time: 1795737601, content_item_kinds: ['generic.turn_aborted'],
            content_item_metadata: [{ provenance: { type: 'harness', hook: false } }],
          },
        }, { history_sequence: 7, sampled_through_sequence: 5, client_authored: false,
          mcp_attribution: abortBeforeMessage === 'native' ? { status: 'none' } : { status: 'none', source: '未核验材料占位' },
          model_search_state: 'unused' });
      } else if (rolloutMessages === 'legacy') {
        appendRecord('2026-11-27T08:00:00Z', 'event_msg', { type: 'user_message', message: params.input[0].text,
          local_images: [], local_audio: [], text_elements: [] });
        appendRecord('2026-11-27T08:00:01Z', 'event_msg', { type: 'agent_message', message: answer,
          phase: null, memory_citation: null });
      } else if (rolloutMessages === 'pagedItems') {
        appendRecord('2026-11-27T08:00:00Z', 'event_msg', { type: 'item_completed',
          thread_id: threadId, turn_id: turnId, completed_at_ms: 1795766400000,
          item: { type: 'UserMessage', id: turn.items[0].id, content: params.input,
            ...(clientUserMessageId ? {client_id:clientUserMessageId} : {}) } });
        if (nativeConfigurationUpdate && turns.length === 2) {
          appendRecord('2026-11-27T08:00:00Z', 'response_item',
            { type: 'configuration_update', reasoning: { effort: nativeConfigurationUpdate === 'foreignEffort' ? 'high' : 'low' },
              ...(nativeConfigurationUpdate === 'foreignSetting' ? { tools: ['foreign-context'] } : {}) },
            { history_sequence: 9, sampled_through_sequence: 5, client_authored: false, harness_authored_configuration: true });
        }
        if (nativeToolDelta && !['preInputTool', 'hiddenWorld'].includes(nativeToolDelta) && turns.length === 2) {
          const tool = nativeToolDelta === 'wrongKey' ? 'mcp__fixture__other' : 'mcp__fixture__search';
          appendRecord('2026-11-27T08:00:00Z', 'response_item', { type: 'message', id: randomUUID(), role: 'developer',
            content: [{ type: 'input_text', text: '<tools>\\nRemoved deferred tool namespaces:\\n- mcp__fixture__search: ' +
              (nativeToolDelta === 'foreignText' ? '新增外部指令。' : '合成说明。') + '\\n</tools>' }],
            internal_chat_message_metadata_passthrough: { turn_id: turnId,
              content_item_kinds: ['tools.deferred_namespaces'], content_item_metadata: [{ provenance: { type: 'tool', namespace: 'tool_search' } }] },
          }, { history_sequence: 9, sampled_through_sequence: 5, client_authored: false });
          if (nativeToolDelta !== 'unpaired') appendRecord('2026-11-27T08:00:00Z', 'world_state', {
            full: false, state: { tools: { [tool]: nativeToolDelta === 'newTool' ? '新增工具' : null } },
          });
        }
        appendRecord('2026-11-27T08:00:01Z', 'event_msg', { type: 'item_completed',
          thread_id: threadId, turn_id: turnId, completed_at_ms: 1795766401000,
          item: { type: 'AgentMessage', id: itemId, content: [{ type: 'Text', text: answer }] } });
      } else if (rolloutMessages) {
        const response = (role, type, text) => JSON.stringify({timestamp: '2026-11-27T08:00:00Z',
          type: 'response_item', payload: { type: 'message', role, ...(role === 'assistant' ? { id: itemId, status: 'completed' } : {}),
            content: [{ type, text, ...(role === 'assistant' ? { annotations: [], logprobs: [] } : {}) }] }}) + '\\n';
        const input = response('user', 'input_text', rolloutMessages === 'foreignUser' ? '来源未知的合成输入' : params.input[0].text);
        appendFileSync(recording, rolloutMessages === 'duplicateUser' ? input + input : input);
        if (rolloutMessages === 'both' || rolloutMessages === 'foreignAssistant')
          appendFileSync(recording, response('assistant', 'output_text', rolloutMessages === 'foreignAssistant' ? '来源未知的合成回答' : answer));
      }
      const timing = { root_turn_id: turn.id, turn_id: turn.id, started_at: 1795737600, completed_at: 1795737601, duration_ms: 1000 };
      if (nativeProjectPlan && nativeReadPaths) {
        for (const item of turn.items.filter(item => item.type === 'commandExecution')) {
          const identity = { call_id: item.id, internal_chat_message_metadata_passthrough: { turn_id: turnId } };
          appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'custom_tool_call', name: 'exec', input: item.command });
          appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'custom_tool_call_output', output: item.aggregatedOutput });
        }
      }
      if (legacyProjectedCommand && turns.length === 2) {
        const item = turn.items.find(item => item.type === 'commandExecution');
        const callId = randomUUID();
        const identity = { call_id: callId, internal_chat_message_metadata_passthrough: { turn_id: turnId } };
        appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'custom_tool_call', name: 'exec', input: '/bin/pwd' });
        appendRecord('2026-11-27T08:00:01Z', 'event_msg', { type: 'item_completed', thread_id: threadId, turn_id: turnId,
          item: { type: 'CommandExecution', id: item.id, cwd: pathToFileURL(cwd).href, command: ['/bin/pwd'], aggregated_output: '', exit_code: 0 },
        });
        appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'custom_tool_call_output', output: '' });
      }
      if (ownedRolloutTelemetry) appendRecord('2026-11-27T08:00:01Z', 'event_msg', {
        type: 'new_fixture_telemetry', turn_id: turnId,
      });
      if (inputRecord && inputResult) {
        const callId = 'interactive-tool';
        const questions = inputRecord === 'wrongShape' ? [{ ...inputQuestions[0], id: 'different',
          options: [{ label: '乙', description: '合成选项乙' }] }] : inputQuestions;
        const result = inputRecord === 'wrongShape' ? { answers: { different: { answers: ['乙'] } } } : inputResult;
        const question = questions[0];
        const answer = result.answers[question.id].answers[0];
        const option = question.options.find(value => value.label === answer);
        const metadata = { history_sequence: 20, sampled_through_sequence: 15, client_authored: false,
          ...(inputRecord === 'searchUsed' ? { model_search_state: 'used' } : {}) };
        const identity = { call_id: callId, internal_chat_message_metadata_passthrough: { turn_id: turnId, create_time: 1795766400.1 } };
        appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'function_call', status: 'completed',
          id: 'fc_synthetic', name: 'request_user_input', arguments: JSON.stringify({
            questions: questions.map(({ isSecret, isOther, ...question }) => ({ ...question, ...(isSecret ? { isSecret } : {}) })),
          }) }, metadata);
        appendRecord('2026-11-27T08:00:01Z', 'retained_context', { type: 'verified_answer', turn_id: turnId, call_id: callId,
          questions: [{ question: option ? question.question + '\\n' + option.label + ': ' + option.description : question.question, answer }], acceptance_order: 0 });
        appendRecord('2026-11-27T08:00:01Z', 'response_item', { ...identity, type: 'function_call_output',
          id: 'fco_01900000-0000-7000-8000-000000000001', output: JSON.stringify(result),
          ...(inputRecord === 'wrongItem' ? { call_id: 'another-item' } : {}) },
          { ...metadata, history_sequence: 22, fallback_token_limit_override: 12000 });
      }
      if (hiddenNativeOutput) {
        const identity = { internal_chat_message_metadata_passthrough: { turn_id: turnId } };
        if (hiddenNativeOutput === 'reasoning') appendRecord('2026-11-27T08:00:01Z', 'response_item', {
          ...identity, type: 'reasoning', summary: [{ type: 'summary_text', text: '未核实的推理记录' }],
        });
        else {
          const call_id = randomUUID();
          appendRecord('2026-11-27T08:00:01Z', 'response_item', {
            ...identity, type: 'custom_tool_call', call_id, name: 'exec', input: '/bin/pwd',
          });
          appendRecord('2026-11-27T08:00:01Z', 'response_item', {
            ...identity, type: 'custom_tool_call_output', call_id, output: '官方工具列表不可见的内容',
          });
        }
      }
      const codexErrorInfo = nativeFailureReason ? 'usage_limit_exceeded' : invalidPrompt ? 'invalid_prompt' : !lifecycleMetadata ? null : { http_connection_failed: {
        http_status_code: lifecycleMetadata === 'foreignErrorCode' ? 502 : 503,
      } };
      const finished = turn.status === 'interrupted' ? { type: 'turn_aborted', ...timing, reason: 'interrupted' }
        : { type: 'task_complete', ...timing, last_agent_message: delayedRecordedTurn === 'foreignCompletionText' ? '未核验的合成文本' : answer, ...(failedTurn ? { error: { message: turn.error.message, codex_error_info: codexErrorInfo } } : {}) };
      appendRecord('2026-11-27T08:00:01.111222333Z', 'event_msg', finished);
      const previous = existsSync(path) ? load(threadId) : undefined;
      writeFileSync(path, JSON.stringify({id: threadId, path: recording, turns, status: {type: 'idle'}, model: completedModel ?? model,
        source: previous?.source ?? 'vscode', cwd: nativeProjectPlan ? cwd : previous?.cwd ?? cwd }), {mode: 0o600});
    };
    const complete = () => {
      if (!abortBeforeMessage && !streaming) print(delta);
      if (delayedRecordedTurn) pendingRecordedTurn = { threadId, turn, saveTurn };
      if (delayedRecordedTurn === 'hiddenBeforeNotice') flushSettings(load(threadId), 'unknown');
      if (['projectionOnly', 'partialFlush', 'hiddenBeforeNotice'].includes(delayedRecordedTurn))
        appendFileSync(path + 'l', eventLine('2026-11-27T08:00:00Z', { type: 'task_started', turn_id: turn.id,
          model_context_window: null, collaboration_mode_kind: 'default' }));
      if (!delayedRecordedTurn || ['projectionOnly', 'hiddenBeforeNotice'].includes(delayedRecordedTurn)) saveTurn();
      if (rolloutMessages === 'pagedItems') print({method: 'item/completed', params: {threadId, turnId, item: turn.items[0]}});
      if (turn.items[1]) print({method: 'item/completed', params: {threadId, turnId, item: turn.items[1]}});
      verifyingResult = !!completedModel;
      inputTurnFinished = interactive === 'input';
      resultReads = 0;
      if (!omitNativeCompletion) print({method: 'turn/completed', params: {threadId, turn: notifiedTurnStatus ? { ...turn, status: notifiedTurnStatus } : turn}});
    };
    const continueStreaming = () => {
      let second = false;
      let contextEventsRead = 0;
      const contextEventsPath = join(process.env.CODEX_HOME, threadId + '-context-events');
      const timestamp = '2026-11-27T08:00:01Z';
      const rollout = path + 'l';
      let ordinal;
      const contextRecord = (type, payload) => appendFileSync(rollout, JSON.stringify({ timestamp,
        ...(ordinal !== undefined ? { ordinal: ordinal++ } : {}), type, payload }) + '\\n', {mode: 0o600});
      if (contextUsage !== undefined) {
        if (!existsSync(rollout)) {
          if (historyMode === 'paginated') ordinal = 0;
          contextRecord('session_meta', { id: threadId, session_id: threadId, timestamp, cwd, cli_version: '0.174.0',
            model_provider: 'openai', source: 'vscode', originator: 'codex_cli_rs', history_mode: historyMode });
        } else if (historyMode === 'paginated') {
          ordinal = JSON.parse(readFileSync(rollout, 'utf8').trimEnd().split('\\n').at(-1)).ordinal + 1;
        }
        if (!recordPermissionDuringTurn) contextRecord('event_msg', taskStarted);
      }
      const waitForTest = setInterval(() => {
        if (contextUsage !== undefined && existsSync(contextEventsPath)) {
          const events = JSON.parse(readFileSync(contextEventsPath, 'utf8'));
          for (const { method, params, record, count, compacted, persist } of events.slice(contextEventsRead)) {
            if (record) contextRecord('token_usage_record', {
              thread_id: threadId, session_id: threadId, turn_id: turnId, root_turn_id: turnId, model, ...record,
            });
            if (compacted) contextRecord('compacted', { message: '', replacement_history: [] });
            if (count) contextRecord('event_msg', { type: 'token_count', info: count });
            if (method === 'item/completed' && params.item?.type === 'contextCompaction') turn.items.push(params.item);
            if (persist && !params.threadId && !params.turnId) turn.items.push(params.item);
            print({ method, params: { threadId, turnId, ...params } });
          }
          if (contextEventsRead !== events.length) {
            contextEventsRead = events.length;
            writeFileSync(contextEventsPath + '-read', String(contextEventsRead), {mode: 0o600});
          }
        }
        if (!second && existsSync(join(process.env.CODEX_HOME, threadId + '-second'))) {
          second = true;
          print({ ...delta, params: { ...delta.params, delta: secondChunk } });
        }
        if (!second || !existsSync(join(process.env.CODEX_HOME, threadId + '-finish'))) return;
        clearInterval(waitForTest);
        complete();
      }, 10);
      heldTurn = { threadId, turn, complete, waitForTest };
      waitForTest.unref();
    };
    if (preview || streaming) {
      // An in-flight thread/read contains the user item. The assistant item is announced on this writer.
      writeFileSync(path, JSON.stringify({ id: threadId, path: path + 'l', model, status: { type: 'active' },
        turns: [...turns, { id: turnId, status: 'inProgress', items: [turn.items[0]] }] }));
      print({ method: 'item/started', params: { threadId, turnId, item: { type: 'agentMessage', id: itemId } } });
      for (const wrong of [{ threadId: randomUUID() }, { turnId: randomUUID() }, { itemId: randomUUID() }])
        print({ ...delta, params: { ...delta.params, ...wrong, delta: '其他来源' } });
      if (!streaming || !interactive || approvalAfterPreview || inputRecord === 'readDisconnect')
        print({ ...delta, params: { ...delta.params, delta: streaming ? firstChunk : '正在生成的合成片段' } });
    }
    if (startReplyAfterReroute) {
      reroutedTurn = {threadId, turn};
      saveTurn();
      print({method: 'model/rerouted', params: {threadId, turnId, fromModel: model, toModel: reroutedModel}});
      if (startReplyAfterReroute === 'invalid') {
        void waitForSignal(${JSON.stringify(rerouteSignal)}).then(() => respond({turn: null}));
      }
      continue;
    }
    if (blockedCommand) {
      turn.items.push({ id: 'blocked-tool', type: 'commandExecution', command: 'create synthetic marker', status: 'declined' });
      respond({ turn: { id: turnId, status: 'inProgress', items: [] } });
      complete();
      continue;
    }
    if (interactive) {
      const toolId = 'interactive-tool';
      const command = 'create synthetic marker';
      const scope = { threadId, turnId, itemId: toolId };
      if (inputRecord === 'readDisconnect') {
        const item = { id: 'before-input', type: 'commandExecution', status: 'completed', command: 'printf before', exitCode: 0 };
        turn.items.push(item);
        print({ method: 'item/completed', params: { threadId, turnId, item } });
      }
      if (interactive === 'file') print({ method: 'item/started', params: { threadId, turnId, item:
        { id: toolId, type: 'fileChange', ...(toolStartBeforeApproval ? { status: 'inProgress' } : {}),
          changes: [{ path: approvalFilePath, diff: '+synthetic', kind: { type: 'add' } }] } } });
      if (interactive === 'command' && toolStartBeforeApproval) print({ method: 'item/started', params: { threadId, turnId,
        item: { id: toolId, type: 'commandExecution', command, cwd, status: 'inProgress' } } });
      const params = interactive === 'input' ? { ...scope, isBlocking: true,
        questions: inputQuestions }
        : { ...scope, startedAtMs: Date.now(), ...(interactive === 'command'
          ? { kind: 'command', environmentId: 'local', command, cwd, availableDecisions: ['accept', 'decline'], ...commandApproval }
          : {}), reason: '合成工具操作' };
      const notifyApproval = () => print({ id: 0, method: interactive === 'input' ? 'item/tool/requestUserInput'
        : interactive === 'command' ? 'item/commandExecution/requestApproval' : 'item/fileChange/requestApproval', params });
      const siblingApproval = (id = 1, itemId = 'sibling-approval') => print({ id, method: 'item/commandExecution/requestApproval', params: {
        threadId, turnId, itemId, command: '合成待审批命令', cwd, availableDecisions: ['cancel'],
      } });
      const approvalFirst = inputRecord === 'approvalFirst' || inputRecord === 'approvalFirstMatching';
      const inputFirst = inputRecord === 'inputFirst' || inputRecord === 'inputFirstHidden';
      const mirror = inputRecord === 'matchingInputUnmatched' || inputRecord === 'unmatchedInputMatching';
      const matchFirst = inputRecord === 'matchingInputUnmatched';
      if (approvalFirst) siblingApproval();
      if (mirror) siblingApproval(1, matchFirst ? 'sibling-approval' : 'omitted-approval');
      if (streaming && approvalAfterPreview) {
        const waitForApproval = setInterval(() => {
          if (!existsSync(join(process.env.CODEX_HOME, threadId + '-approval'))) return;
          clearInterval(waitForApproval);
          notifyApproval();
        }, 10);
        waitForApproval.unref();
      } else notifyApproval();
      if (inputFirst) siblingApproval();
      if (mirror) siblingApproval(2, matchFirst ? 'omitted-approval' : 'sibling-approval');
      if (approvalFirst || inputFirst || mirror) print({ method: 'serverRequest/resolved', params: { threadId, requestId: 1 } });
      if (mirror) print({ method: 'serverRequest/resolved', params: { threadId, requestId: 2 } });
      respond({ turn: { id: turnId, status: 'inProgress', items: [] } });
      if (contextUsage !== undefined) continueStreaming();
      answerNative = result => {
        if (interactive === 'input') {
          if (inputRecord) inputResult = result;
          else assert.deepEqual(result, { answers: { which: { answers: ['A'] } } });
          if (inputRecord === 'conflict' || inputRecord === 'equivalent') {
            print({ id: 1, method: 'item/tool/requestUserInput', params: { ...params,
              questions: inputRecord === 'conflict' ? [{ ...inputQuestions[0], question: '同一工具项的不同问题' }] : inputQuestions } });
          }
          if (inputRecord === 'readDisconnect') {
            print({ id: 1, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: 'approval-after-input',
              command: '合成待批命令', cwd, availableDecisions: ['cancel'] } });
            const item = { id: 'after-input', type: 'commandExecution', status: 'completed', command: 'printf synthetic', exitCode: 0 };
            turn.items.push(item);
            print({ method: 'item/completed', params: { threadId, turnId, item } });
          }
          if (inputRecord === 'inputFirstHidden') {
            turn.items.splice(1, 0, { id: 'hidden-reasoning', type: 'reasoning' });
            print(delta);
          }
          if (inputRecord === 'approvalFirstMatching' || mirror) {
            const item = { id: 'sibling-approval', type: 'commandExecution', status: 'declined', command: '合成待审批命令', cwd };
            turn.items.splice(1, 0, item);
            if (mirror) turn.items.splice(1, 0, { id: 'hidden-reasoning', type: 'reasoning' },
              { id: 'empty-message', type: 'agentMessage', text: '' });
            print({ method: 'item/completed', params: { threadId, turnId, item } });
          }
        }
        else {
          assert.ok(['accept', 'decline', 'cancel'].includes(result.decision));
          if (result.decision === 'cancel' && !cancelApprovalUnapplied) {
            turn.status = 'interrupted';
            turn.items = [turn.items[0]];
          }
          if (result.decision === 'accept') writeFileSync(join(cwd, 'synthetic-marker'), '');
          const status = result.decision === 'accept' ? 'completed' : 'declined';
          turn.items.push(interactive === 'command' ? { id: toolId, type: 'commandExecution', command, status }
            : { id: toolId, type: 'fileChange', changes: [{ path: approvalFilePath, diff: '+synthetic' }], status });
        }
        if (!JSON.parse(readFileSync(${JSON.stringify(modelSettings)}, 'utf8')).omitApprovalNotice)
          print({ method: 'serverRequest/resolved', params: { threadId, requestId: 0 } });
        if (streaming && approvalAfterPreview) continueStreaming();
        else complete();
      };
      continue;
    }
    if (nativeStartRejection) {
      if (nativeStartRejection === 'unrelatedThread') saveTurn();
      print({ id, error: nativeStartRejection === 'draining'
        ? { code: -32600, message: 'Server is draining; retry after reconnecting', data: { reason: 'serverShuttingDown' } }
        : { code: -32600, message: 'thread not found: ' + (nativeStartRejection === 'missingThread' ? threadId : randomUUID()) } });
      continue;
    }
    if (loseNativeStartReply) {
      if (loseNativeStartReply === 'afterRecord') saveTurn();
      else if (!existsSync(path)) writeFileSync(path, JSON.stringify({id: threadId, path: path + 'l', cwd, turns,
        status: {type: 'idle'}, model}), {mode: 0o600});
      process.exit(0);
    }
    if (holdStartResponse) await waitForSignal(${JSON.stringify(resultSignal)});
    if (holdTurn) print({method: 'turn/started', params: {threadId, turn: {...turn, status: 'inProgress'}}});
    respond({turn: {id: turnId, status: 'inProgress', items: holdTurn ? turn.items : []}});
    if (reroutedModel) {
      reroutedTurn = {threadId, turn};
      const waitForTest = setInterval(() => {
        if (!existsSync(${JSON.stringify(rerouteSignal)})) return;
        clearInterval(waitForTest);
        saveTurn();
        print({method: 'model/rerouted', params: {threadId, turnId, fromModel: model, toModel: reroutedModel, reason: 'highRiskCyberActivity'}});
        print(delta);
        print({method: 'item/completed', params: {threadId, turnId, item: turn.items[1]}});
      }, 10);
      waitForTest.unref();
    } else if (streaming) {
      continueStreaming();
    } else if (holdTurn) {
      const waitForTest = setInterval(() => {
        if (!existsSync(${JSON.stringify(resultSignal)})) return;
        clearInterval(waitForTest);
        if (disconnectAfterAcceptedTurn) process.exit(0);
        complete();
      }, 10);
      heldTurn = { threadId, turn, complete, waitForTest };
      waitForTest.unref();
    } else complete();
  } else if (method === 'turn/interrupt') {
    if (heldTurn) {
      assert.deepEqual(params, { threadId: heldTurn.threadId, turnId: heldTurn.turn.id });
      clearInterval(heldTurn.waitForTest);
      heldTurn.turn.status = 'interrupted';
      heldTurn.turn.items = abortBeforeMessage ? [] : retainInterruptedToolItems
        ? heldTurn.turn.items.filter(item => ['userMessage', 'commandExecution', 'fileChange'].includes(item.type))
        : heldTurn.turn.items.slice(0, 1);
      respond({});
      heldTurn.complete();
      continue;
    }
    assert.ok(reroutedTurn);
    const {threadId, turn} = reroutedTurn;
    assert.deepEqual(params, {threadId, turnId: turn.id});
    if (interruptOutcome === 'noReply' || interruptOutcome === 'interruptedOnClose') continue;
    if (interruptOutcome === 'interruptError' || interruptOutcome === 'completed') print({ id, error: { code: -32603, message: 'turn already completed' } });
    else respond({});
    if (interruptOutcome === 'interruptError') continue;
    if (interruptOutcome) await waitForSignal(${JSON.stringify(resultSignal)});
    if (interruptOutcome === 'unconfirmed') process.exit(0);
    if (!onlyUnrelatedCompletion) print({method: 'turn/completed', params: {threadId, turn}});
    if (startReplyAfterReroute) {
      print({method: 'turn/completed', params: {threadId: randomUUID(), turn: {...turn, status: 'completed'}}});
      print({method: 'turn/completed', params: {threadId, turn: {...turn, id: 'other-turn', status: 'failed'}}});
    }
  }
}
if (resumedForTerminal && delayedRecordedTurn === 'hiddenOnClose') flushSettings(resumedForTerminal, 'unknown');
if (resumedForTerminal && terminalSettings === 'onClose') flushSettings(resumedForTerminal, terminalSettings);
if (holdReaderClose && !nativeProjectPlan) {
  writeFileSync(join(process.env.CODEX_HOME, 'reader-closing'), String(process.pid));
  await waitForSignal(join(process.env.CODEX_HOME, 'release-reader'));
}
if (verifyingResult || reroutedTurn) {
  if (interruptOutcome === 'interruptedOnClose') print({method: 'turn/completed', params: reroutedTurn});
  writeFileSync(join(process.env.CODEX_HOME, 'writer-closing'), String(process.pid));
  if (holdClose) await waitForSignal(join(process.env.CODEX_HOME, 'release-writer'));
}
`, { mode: 0o700 });
}
