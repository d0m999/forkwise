import { savedHandoff, handoffRequest, handoffAccess, requireHandoffAccess, type HandoffPermission } from './handoff.js';
import { formatCardReference, parseCardReference } from '../mapping/card-reference.js';
import { knownExternalSendRejections, materialFingerprint, materialKey, projectDisclosureMaterial, type ConfirmedMaterial } from './disclosure.js';
import { checkImagePermission, type ImageLayout, type ImagePermission } from './image-context.js';
import { verifyCardToolRecords } from './rollout-card-tools.js';
import { canvasChip, type CanvasChip } from '../mapping/canvas-context.js';
import { checkSelectionPermission, type SelectionPermission } from './selection-context.js';
import { pdfChip, checkPdfPermission, type PdfPermission } from './pdf-context.js';
import type { AnswerReference, ChatCandidateOrigin } from '../mapping/chat-candidate.js';
import { answerParagraph, hashText, CardTurnContext, cardChip, cardTurn, changeContext, checkCardPermission, displayCardContext, previewCardAnswer, type CardReader, type CardPermission, type CardTurn, type FixedMaterial, type PinnedPdf, type QuestionPart, type RecordedQuestionPart } from './card-context.js';
import { openCardTools, type CardToolAccess, type CardToolReceipt } from './card-mcp.js';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import { inspectProjectDirectory, type ProjectDirectory } from '../mapping/project-directory.js';
import { DomainError, requireThat } from '../domain/errors.js';
import { CodexConnection, chatModelName, codexChatModel, type ChatModel, projectReadBarrier, restrictedProjectProfile,
  codexModelArgs, codexStorageEnvironment, matchesNativeProjectRecordedFilesystem, nativeProjectIntegrationOverrides,
  nativeProjectApprovalPolicy, nativeProjectPlanProfile, nativeProjectPlanSettings, nativeProjectRecordedFilesystem,
  type NativeProjectApprovalPolicy } from './codex.js';
import { bundledInstructions, repeatsScopedPreamble, createRolloutContextVerifier, rolloutOpenSettings, type RolloutOpenSettings } from './rollout-context.js';
import { contextUsageNotification, isNativeTurnAbortMarker, isTurnUsageRecord, rolloutEnvelope, turnTextPhase as phase,
  verifiedTextPayload, type ContextUsageReport, type RolloutRecord, type TurnUsage } from './rollout-text.js';
import { verifiedContextUsage, type NativeContextUsage, type ObservedContextUsage } from './native-context-usage.js';
import { openTerminalSocket } from './terminal-socket.js';
import { nativePermissions, requireTerminalPermissions, terminalProtocol, type TerminalTurnSettings } from './terminal-protocol.js';

import { observedQuestionResults, verifyQuestionRecords } from './rollout-interaction.js';
import { applyVerifiedToolState, declaredToolRemoval, matchesReasoningUpdate, matchesToolTombstone,
  matchesResumedProjectWorldState, nativeProjectRolloutVersion, verifiedProjectFilesystem } from './native-project-rollout.js';
import { approvalReceipt, TurnControls, type ApprovalCard, type ApprovalReceipt, type nativeAnswer } from './turn-controls.js';
import { inputActivityMessage, inputActivityReceipt, nativeToolEvent, nativeToolItem, nativeToolMessage,
  type InputActivityReceipt, type NativeToolActivity, type NativeToolItem } from './tool-activity.js';
import { openAIChatAttempt, openAIChatQualification, openAIChatReceipt, type OpenAIChatProvider } from './openai-chat.js';
import { PublicVerifications, type publicVerificationDecision } from './public-verification.js';
import type { VerificationQuery } from '../mapping/verification-contracts.js';
import type { VerificationSource } from '../mapping/verification.js';

const pendingCardReceipt = '回合已发送，正在核对附加项记录。';
const selectionUnavailable = '本轮模型尚未获准读取画布选区。';
const pdfUnavailable = '本轮模型尚未获准读取固定 PDF。';
const terminalTurnStatus = z.enum(['completed', 'failed', 'interrupted']);
const nativeFailureReason = z.enum(['usageLimitExceeded', 'rateLimitExceeded', 'unauthorized']);
const unconfirmedTerminal = '原生历史尚未确认本轮结果，请重新读取会话。';
export type MaterialStatus = {state:'ready';count:number} | {state:'pending';count?:number} | {state:'blocked';reason:string};
const savedDispatches = z.array(z.object({ threadId: z.string(), before: z.string(), count: z.int().nonnegative(), predecessor: z.string().nullable(), record: cardTurn,
  textDispatch: z.object({ clientId:z.uuid(), beforeSize:z.int().nonnegative() }).optional() }));
const rolloutStart = z.object({ checkpoint: z.string(), size: z.int().nonnegative() });
const nativeProjectDispatch = z.object({
  threadId: z.uuid(), clientId: z.string(), inputHash: z.string(), model: chatModelName,
  previousTurnIds: z.array(z.string()),
  start: rolloutStart,
  cwd: z.string(), directoryIdentity: z.string(), scopeHash: z.string(),
  path: z.string().optional(), instructionSources: z.boolean(), rolloutVersion: z.string().optional(), turnId: z.string().optional(),
  approvalPolicy: nativeProjectApprovalPolicy.optional(),
  phase: z.literal('opening').optional(), openingModel: chatModelName.optional(),
});
type NativeProjectDispatch = z.infer<typeof nativeProjectDispatch>;
const nativeProjectReceipt = z.discriminatedUnion('status', [
  z.object({ requestId: z.string(), turnId: z.string(), status: terminalTurnStatus,
    inputHash: z.string(), failureReason: nativeFailureReason.optional(), approvalPolicy: nativeProjectApprovalPolicy.optional() }),
  z.object({ requestId: z.string(), status: z.literal('not-sent'), inputHash: z.string(), message: z.string(),
    approvalPolicy: nativeProjectApprovalPolicy.optional() }),
]);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const nativeProjectCheckpointRecovery = z.strictObject({
  id: z.uuid(), projectId: z.string().min(1), threadId: z.uuid(), cwd: z.string().refine(isAbsolute),
  directoryIdentity: z.string().min(1), path: z.string().refine(isAbsolute), model: chatModelName,
  predecessorId: z.string().min(1), turnId: z.string().min(1), clientId: z.string().min(1),
  inputHash: sha256, oldCheckpoint: sha256, beforeSize: z.int().positive(), rolloutHash: sha256,
});

const savedChat = z.object({
  id: z.uuid(),
  projectId: z.string().min(1).max(160).optional(),
  hasCardHistory: z.literal(true).optional(),
  handoff: savedHandoff.optional(),
  pinnedObjects:z.array(canvasChip).max(128).optional(),
  pinnedPdfs: z.array(pdfChip).max(128).optional(),
  pinnedCards: z.array(cardChip).max(128).optional(),
  cardTurns: z.record(z.string(), cardTurn).optional(),
  cardDispatches: savedDispatches.optional(),
  nativeCwd: z.string().optional(),
  external: z.literal(true).optional(),
  directoryIdentity: z.string().optional(),
  lastExecutionCwd: z.string().optional(),
  removed: z.literal(true).optional(),
  derivedReadOnly: z.literal(true).optional(),
  unverifiedResult: z.object({ turnId: z.string(), status: z.string().optional() }).optional(),
  // The notification is known even when the matching native history is still missing.
  terminalStatusConflict: z.object({ turnId: z.string(), notifiedStatus: terminalTurnStatus }).optional(),
  threadId: z.uuid().nullable(),
  model: z.string().nullable(),
  checkpoint: z.string().nullable(),
  rejectedModelTurnId: z.string().optional(),
  rejectedExpectedModel: chatModelName.optional(),
  rejectedModelTurnStatus: z.string().optional(),
  rejectedAfterTurnId: z.string().nullable().optional(),
  verifiedContinuationTurnId: z.string().optional(),
  legacyContinuationCheckpoint: z.string().optional(),
  legacyContinuationTurnId: z.string().optional(),
  continuedAfterRejection: z.boolean().optional(),
  qualifiedOpenAI: z.literal(true).optional(),
  nativeProjectPlanThreadId: z.uuid().optional(),
  nativeProjectDirectoryIdentity: z.string().optional(),
  nativeProjectDispatch: nativeProjectDispatch.optional(),
  nativeProjectReceipt: nativeProjectReceipt.optional(),
  nativeProjectPermission: z.object({ threadId: z.uuid(), turnId: z.string(), model: chatModelName, scopeHash: z.string(),
    approvalPolicy: nativeProjectApprovalPolicy, start: rolloutStart }).optional(),
  toolInputOriginThreadId: z.uuid().optional(),
}).transform(({ continuedAfterRejection, ...chat }) => {
  // The old flag attests only to the recording saved with it. Future sends replace checkpoint.
  if (continuedAfterRejection && chat.checkpoint) chat.legacyContinuationCheckpoint = chat.checkpoint;
  return chat;
});
type SavedChat = z.infer<typeof savedChat>;
type Message = { questionParts?:RecordedQuestionPart[]; fixedSnapshot?:FixedMaterial[]; answerRef?:AnswerReference; id: string;
  role: 'user' | 'assistant' | 'tool' | 'approval' | 'turn-status'; text: string; preview?: true;
  approval?: ApprovalCard; tool?: NativeToolActivity; nativeOrder?: number; turnStatus?: 'completed' | 'interrupted' | 'failed' };
const approvalHistory = z.array(approvalReceipt);
const maxApprovalHistoryBytes = 1024 * 1024;
const inputActivityHistory = z.array(inputActivityReceipt);
const maxInputActivityHistoryBytes = 1024 * 1024;
const maxUnsavedApprovals = 32;
const qualifiedSource = cardChip.extend({ part: z.literal('body'), version: z.string(), blockId: z.string(), start: z.int().nonnegative(), end: z.int().positive() });
const qualifiedExchange = z.strictObject({
  question: z.object({ id: z.uuid(), text: z.string() }), source: qualifiedSource, sha256: z.string(),
  authorizedAt: z.iso.datetime(), qualification: openAIChatQualification, attempt: openAIChatAttempt.optional(),
  result: z.object({ turnId: z.string(), messageId: z.string(), text: z.string(), cited: z.boolean(), receipt: openAIChatReceipt }).optional(),
});
type QualifiedExchange = z.infer<typeof qualifiedExchange>;
type QualifiedParagraph = ReturnType<CardReader['paragraphs']>[number];
const qualifiedReadOnly = '这段 OpenAI API 对话仅供回看。请新建对话发起另一次提问。';
const qualifiedUnverified = '本轮发送或回答未能核实。这段对话已锁定，请核对后另开对话。';
const itemIdentity = z.object({ id: z.string() });
const textItemTypes = ['agentMessage', 'plan'] as const;
const displayedItemTypes = new Set<string>(['userMessage', ...textItemTypes, ...nativeToolItem.shape.type.options]);
const nativeItem = z.union([
  itemIdentity.extend({ type: z.literal('userMessage'), clientId: z.string().nullish(), content: z.array(z.object({ type: z.string(), text: z.string().optional(), url:z.string().optional(), detail:z.string().optional() }).passthrough()).optional() }),
  itemIdentity.extend({ type: z.enum(textItemTypes), text: z.string().optional(), phase }),
  nativeToolItem,
  // Native reasoning and other non-display items have independent content schemas.
  itemIdentity.extend({ type: z.string().refine(type => !displayedItemTypes.has(type)) }).transform(({ id, type }) => ({ id, type: 'unprojected' as const, nativeType: type })),
]);
const nativeTurnError = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() }).nullish();
const nativeTurn = z.object({ id: z.string(), status: z.string(), error: nativeTurnError, items: z.array(nativeItem) });
const nativeThread = z.object({ cwd: z.string().optional(), id: z.uuid(), path: z.string().nullable(), turns: z.array(nativeTurn),
  status: z.object({ type: z.string() }), model: z.string().nullable().optional() });
const externalListParams = { sourceKinds: ['cli'], archived: false, currentAccountOnly: true, useStateDbOnly: true };
const externalThread = z.object({ id: z.uuid(), cwd: z.string().refine(isAbsolute), source: z.unknown(), model: z.string().nullish() });
const threadResult = z.object({ thread: nativeThread });
const openResult = threadResult.extend({ thread: nativeThread.extend({
  source: z.unknown().optional(), originator: z.string().nullish(), cliVersion: z.string().optional(),
  historyMode: z.string().optional(),
}), model: z.string(), modelProvider: z.string().optional(), cwd: z.string().optional(),
  ...nativePermissions.shape });
type NativeThread = z.infer<typeof nativeThread>;

type Turn = { id: string; status: string };
const nativeTurnReceipt = z.object({ id: z.string(), status: terminalTurnStatus.or(z.literal('inProgress')) });
export type NativeTurnReceipt = z.infer<typeof nativeTurnReceipt>;
type TerminalErrorPart = { turnId: string; status: z.infer<typeof terminalTurnStatus>; message: string; announcement?: string };
type DetailErrorPart = string | TerminalErrorPart;
export type ChatErrorPresentation = {
  terminal: Pick<TerminalErrorPart, 'turnId' | 'status' | 'announcement'>;
  parts: { kind: 'terminal' | 'independent'; text: string }[];
};
type TerminalNotify = (method: string, params: unknown) => void;
type PreparedTerminal = { connection: CodexConnection; nativeProjectPlan: boolean; permissions: z.infer<typeof nativePermissions>; openSettings?: RolloutOpenSettings };
type TerminalTurn = {
  directory: ProjectDirectory;
  owner: symbol;
  prepared: PreparedTerminal | undefined;
  clientUserMessageId: string | undefined;
  settings: TerminalTurnSettings;
  signal: AbortSignal;
  started: (connection: CodexConnection, turn: Turn) => void;
  notify: TerminalNotify;
};
type TerminalLease = { owner: symbol; state: 'offered' | 'resuming' | 'idle' | 'expired'; directory?: ProjectDirectory; close: () => Promise<void> };
type RecordingStart = { size: number; checkpoint: string; baseInstructions?: string };
type CreatedRecording = { model: ChatModel; path: string; cwd: string; source: string; modelProvider: string;
  originator: string; cliVersion: string; historyMode: string };
type AgentMessage = { id: string; text: string; phase?: z.infer<typeof phase> };
export type NativePreviewVersion = { revision: number; checkOrder: number };
export type NativePreviewCheck = NativePreviewVersion & { unverified?: true };
type NativePreviewMessage = Pick<Message, 'id' | 'text' | 'nativeOrder'>;
type NativePreviewActivity = NativePreviewMessage & { tool: NativeToolActivity };
export type NativePreviewUpdate = NativePreviewVersion & { projectId: string; conversationId: string } & (
  { state: 'idle' } |
  { state: 'active' | 'unverified' | 'withdrawn' | 'ended'; threadId: string; turnId: string; model: string;
    messages: NativePreviewMessage[]; activities?: NativePreviewActivity[]; nativeContextUsage?: NativeContextUsage }
);

type NativePreviewObserver = { changed: (urgent: boolean) => void; close: () => void };
type LiveItem = { kind: 'text'; id: string; text: string } | { kind: 'tool'; item: NativeToolItem; completed: boolean };

export type NativeProjectPermissions = NonNullable<ReturnType<CodexConnection['checkProfile']>> & { threadId: string; turnId: string };

type RunningChat = {
  cardContext?: CardTurnContext | undefined;
  cardRecord?: CardTurn | undefined;
  previousCardTools?: boolean;
  priorToolSources?: { server_name: string; tool_name: string; first_turn_id: string }[];
  cardTools?: CardToolAccess;
  cardToolReceipts?: CardToolReceipt[];
  expectedModel: ChatModel;
  plan: boolean;
  nativeProjectPlan?: { cwd: string; path?: string; verifiedInstructionSources?: boolean; rolloutVersion?: string; ownedStart?: RecordingStart;
    approvalPolicy?: NativeProjectApprovalPolicy };
  nativeProjectPermissions?: NativeProjectPermissions;
  nativeProjectPermissionsMismatch?: true;
  unconfirmedStart?: true;
  controls?: TurnControls;
  messages: Message[];
  previousTurnIds: string[];
  question?: Message;
  rejectedModelTurnId?: string;
  completedTurn?: z.infer<typeof completedEvent>['turn'];
  recordingStart?: RecordingStart;
  createdRecording?: CreatedRecording;
  openSettings?: RolloutOpenSettings;
  effort?: string;
  usageUpdates: TurnUsage[];
  contextUsage?: ObservedContextUsage & {
    checked?: { report: ContextUsageReport; path: string; file: Stats; usage?: NativeContextUsage };
  };
  userMessageId?: string;
  agentMessages: Map<string, AgentMessage>;
  nativeOrder: Map<string, number>;
  terminalActivityModel?: ChatModel;
  streaming?: { writer: CodexConnection; turnId: string; revision: number; ended?: true; items: Map<string, LiveItem>; receivedCharacters: number; rejectModel: () => void };
};

function nativeOrderKey(turnId: string, kind: 'tool' | 'approval' | 'text', itemId: string) {
  return JSON.stringify([turnId, kind, itemId]);
}

function nativeItemAnchors(active: RunningChat, turnId: string) {
  if (active.streaming?.turnId !== turnId) return [];
  return [...active.streaming.items.values()].filter(entry => entry.kind === 'tool' || entry.text.trim()).map(entry => {
    const itemId = entry.kind === 'tool' ? entry.item.id : entry.id;
    return { itemId, order: active.nativeOrder.get(nativeOrderKey(turnId, entry.kind, itemId)) ?? 0 };
  }).sort((first, second) => first.order - second.order);
}

function hasNativePreviewContent(active: RunningChat) {
  return !!active.streaming?.receivedCharacters || [...active.streaming?.items.values() ?? []].some(entry => entry.kind === 'tool') ||
    !!active.controls?.inputActivities().length;
}
const blockedHistory = () => new DomainError(
  'CODEX_HISTORY_UNVERIFIED',
  '原生会话中有见岔无法核实来源的历史。可在此查看，材料外传资格核验前请在终端继续。',
  403,
);
const blockedNativeHistory = () => new DomainError('CODEX_HISTORY_UNVERIFIED',
  '原生会话有需要核对的历史，本轮未发送。已保存的问答仍可查看。', 403);
const nativeDispatchUnknownMessage = '暂无法确认发送结果。请重新读取这段对话，核对此次发送。';
const nativeDispatchUnknown = () => new DomainError('CODEX_NATIVE_DISPATCH_UNCONFIRMED', nativeDispatchUnknownMessage, 503);
const loginMessage = '请在终端运行 codex login，完成后回到见岔刷新。';
const nativeProjectPlanLogin = '请在终端运行 codex login，用 ChatGPT 账户登录 Codex 后再发送。';
function nativeFailureMessage(reason: z.infer<typeof nativeFailureReason> | undefined) {
  switch (reason) {
    case 'usageLimitExceeded': return '本机 Codex 已达到 ChatGPT 套餐用量限制。请在 Codex 查看恢复时间。';
    case 'rateLimitExceeded': return '本轮触发了 Codex 速率限制，请稍后再试。';
    case 'unauthorized': return nativeProjectPlanLogin;
    default: return '此回合未完成，请检查 Codex、模型和网络后再试。';
  }
}
const modelUnavailableMessage = '当前 Codex 未提供 gpt-6-luna 或 gpt-6.1-terra。请检查原生模型列表后刷新。';
const rerouteGraceMs = 2_000;
const turnHistoryReadAttempts = 5;
const turnHistoryRetryMs = 250;
const modelRerouted = z.object({ threadId: z.string(), turnId: z.string(), toModel: z.string() });
const readError = () => new DomainError('CODEX_HISTORY_UNAVAILABLE', '无法读取这段原生会话，请检查本机 Codex 会话位置。', 503);
const completedEvent = z.object({ threadId: z.string(), turn: z.object({
  id: z.string(), status: z.string(), error: nativeTurnError,
}) });

function matchingCompletion(params: unknown, threadId: string | null, turnId: string) {
  const result = completedEvent.safeParse(params);
  if (result.success && result.data.threadId === threadId && result.data.turn.id === turnId) return result.data.turn;
}

function rejectedModelMessage(status?: string, expected: ChatModel = codexChatModel) {
  const message = `见岔只允许 ${expected}，已隐藏本轮内容。`;
  if (status === 'interrupted') return message + 'Codex 已中断本轮。';
  if (status === 'completed') return message + 'Codex 已完成本轮。';
  if (status === 'failed') return message + 'Codex 回合执行失败。';
  return message + '原生回合结果未确认。';
}

function historyRejectionMessage(chat: SavedChat, thread: NativeThread) {
  // A rejected turn can be absent from the recording. null means the history
  // was empty before sending. Older indexes have no recorded boundary.
  const boundary = thread.turns.some(turn => turn.id === chat.rejectedModelTurnId)
    ? chat.rejectedModelTurnId : chat.rejectedAfterTurnId;
  const hasLaterTurn = boundary === null
    ? thread.turns.length > 0
    : thread.turns.some((turn, index) => turn.id === boundary && index < thread.turns.length - 1);
  return hasLaterTurn ? undefined : rejectedModelMessage(chat.rejectedModelTurnStatus, chat.rejectedExpectedModel);
}

function approvalMessage(approval: ApprovalCard): Message {
  const { nativeOrder, afterItemId, ...visible } = approval;
  return { id: 'approval-' + approval.id, role: 'approval', text: '', approval: visible };
}

function terminalReadbackFacts(chat: SavedChat, thread: NativeThread) {
  const expected = new Map<string, z.infer<typeof terminalTurnStatus>>();
  const legacy = chat.unverifiedResult;
  const legacyStatus = terminalTurnStatus.safeParse(legacy?.status).data;
  if (legacy && legacyStatus) expected.set(legacy.turnId, legacyStatus);
  // A newer explicit notification supersedes the legacy expectation for the same turn.
  const notification = chat.terminalStatusConflict;
  if (notification) expected.set(notification.turnId, notification.notifiedStatus);
  if (chat.rejectedModelTurnId) expected.delete(chat.rejectedModelTurnId);
  const conflicting = new Set<string>();
  if (expected.size) {
    for (const turn of thread.turns) {
      const status = expected.get(turn.id);
      if (status && status !== turn.status) conflicting.add(turn.id);
    }
  }
  return { expected, conflicting };
}

function nativeMessages(thread: NativeThread, chat: SavedChat, approvals: ApprovalReceipt[],
  inputs: InputActivityReceipt[], conflictingTurns: ReadonlySet<string>): Message[] {
  const { id: conversationId, projectId, rejectedModelTurnId, cardTurns } = chat;
  const result: Message[] = [];
  const approvalsByTurn = new Map<string, ApprovalReceipt[]>();
  for (const receipt of approvals) {
    if (receipt.threadId !== thread.id) continue;
    const turnApprovals = approvalsByTurn.get(receipt.turnId);
    if (turnApprovals) turnApprovals.push(receipt);
    else approvalsByTurn.set(receipt.turnId, [receipt]);
  }
  for (const turn of thread.turns) {
    if (turn.id === rejectedModelTurnId) continue;
    const terminalConflict = conflictingTurns.has(turn.id);
    const turnApprovals = (approvalsByTurn.get(turn.id) ?? []).map(approval => {
      if (approval.state === 'confirmed' && approval.decision === 'cancel' &&
          (turn.status !== 'interrupted' || terminalConflict)) {
        // Older receipts could confirm cancellation based only on request closure.
        const { decision, ...receipt } = approval;
        return { ...receipt, state: 'unconfirmed' as const };
      }
      return approval;
    });
    const approvalItems = new Set(turnApprovals.map(receipt => receipt.itemId));
    const final = turn.status === 'completed' && !terminalConflict ? turn.items.findLast(item=>item.type === 'agentMessage') : undefined;
    const visible: Message[] = [];
    for (const item of turn.items) {
      if (item.type === 'userMessage') {
        const text = item.content?.map(part => part.type === 'text' ? part.text ?? '' : '').filter(Boolean).join('\n');
        if (text?.trim()) visible.push(displayCardContext({ id: item.id, role: 'user' as const, text }, cardTurns?.[turn.id]));
      } else if (item.type === 'commandExecution' || item.type === 'fileChange') {
        visible.push(nativeToolMessage(item, { projectId, conversationId, threadId: thread.id, turnId: turn.id },
          terminalConflict ? 'unverified' : turn.status, approvalItems.has(item.id) ? 'recorded' : undefined));
      } else if ((item.type === 'agentMessage' || item.type === 'plan') && item.text?.trim()) {
        const message = displayCardContext({id:item.id,role:'assistant' as const,text:item.text},cardTurns?.[turn.id]);
        const answerRef = projectId && item === final && (!item.phase || item.phase === 'final_answer')
          ? {turnId:turn.id,messageId:item.id,answerHash:hashText(item.text)} : undefined;
        visible.push({...message,...(answerRef ? {answerRef} : {})});
      }
    }
    // Only rendered items bound an interval. "After the previous row" and
    // "before the next row" identify the same interval for all receipts.
    const positions = new Map(visible.map((message, index) => [message.id, index]));
    const end = visible.length;
    const firstNonUser = visible.findIndex(message => message.role !== 'user');
    const gaps = new Map<number, { message: Message; order?: number | undefined }[]>();
    const place = (position: number, message: Message, order: number | undefined) => {
      const inGap = gaps.get(position);
      if (inGap) inGap.push({ message, order });
      else gaps.set(position, [{ message, order }]);
    };
    const matching: { position: number; receipt: ApprovalReceipt }[] = [];
    const unmatched: ApprovalReceipt[] = [];
    for (const receipt of turnApprovals) {
      const after = receipt.afterItemId === undefined ? undefined : positions.get(receipt.afterItemId);
      const before = positions.get(receipt.itemId);
      if (after !== undefined) place(after + 1, approvalMessage(receipt), receipt.nativeOrder);
      else if (before !== undefined && visible[before]?.role === 'tool') matching.push({ position: before, receipt });
      else unmatched.push(receipt);
    }
    const nativeDone = terminalTurnStatus.safeParse(turn.status).success;
    const turnInputs = inputs.filter(input => input.turnId === turn.id && nativeDone &&
      (input.turnStatus === undefined || input.turnStatus === turn.status));
    for (const input of turnInputs) {
      const after = input.afterItemId === undefined ? undefined : positions.get(input.afterItemId);
      const before = input.beforeItemId === undefined ? undefined : positions.get(input.beforeItemId);
      const status = !terminalConflict && input.awaitingAnswer && turn.status === 'interrupted' ? 'interrupted' : input.status;
      const positionUnknown = after === undefined ? before === undefined : before !== undefined && after + 1 !== before;
      const message = inputActivityMessage({ projectId, conversationId, threadId: thread.id, turnId: turn.id,
        itemId: input.itemId, model: input.model }, input.questions, status, positionUnknown);
      const position = after === undefined ? before ?? (final && positions.get(final.id)) ?? end : after + 1;
      place(position, message, input.nativeOrder);
    }
    for (const receipt of unmatched) place(firstNonUser < 0 ? end : firstNonUser, approvalMessage(receipt), receipt.nativeOrder);
    for (const { position, receipt } of matching) place(position, approvalMessage(receipt), receipt.nativeOrder);
    for (let position = 0; position <= end; position++) {
      const inGap = gaps.get(position);
      if (inGap) {
        // Leave receipts without ordering evidence in their legacy positions.
        const observed = inGap.flatMap(entry => entry.order === undefined ? [] : [{ message: entry.message, order: entry.order }])
          .sort((first, second) => first.order - second.order);
        let next = 0;
        for (const entry of inGap) result.push(entry.order === undefined ? entry.message : observed[next++]!.message);
      }
      const message = visible[position];
      if (message) result.push(message);
    }
    if (!terminalConflict &&
        (turn.status === 'interrupted' || (turnApprovals.length && (turn.status === 'completed' || turn.status === 'failed')) ||
          (turn.status === 'failed' && (turnInputs.length || turn.items.some(item => item.type === 'commandExecution' || item.type === 'fileChange'))))) {
      result.push({ id: 'turn-status-' + turn.id, role: 'turn-status', text: '', turnStatus: turn.status });
    }
  }
  return result;
}

function privateDirectory(directory: string) {
  try { mkdirSync(directory, { mode: 0o700 }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const info = lstatSync(directory);
  requireThat(info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0,
    'CODEX_PRIVATE_DIRECTORY_REQUIRED', 'Codex 对话目录必须为当前本机账户的私有目录。', 503);
  return directory;
}

function readPrivateFile(path: string, accept: (size: number) => boolean, requirePrivateMode = false): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    requireThat(info.isFile() && info.uid === process.getuid?.() && info.nlink === 1 && accept(info.size) &&
      (!requirePrivateMode || (info.mode & 0o077) === 0),
      'CODEX_HISTORY_UNAVAILABLE', '无法核实本机 Codex 文件。', 503);
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

function recording(thread: Pick<NativeThread, 'path'>) {
  if (!thread.path) throw readError();
  return readPrivateFile(thread.path, size => size <= 64 * 1024 * 1024);
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fingerprint(thread: NativeThread) {
  return digest(recording(thread));
}

// These are the text and lifecycle records of a controlled Codex 0.172 turn.
// Payloads that can carry additional context stay outside this allowlist.
const lifecycleTiming = {
  turn_id: z.string(), root_turn_id: z.string().optional(), started_at: z.int().optional(),
};
const finishTiming = {
  ...lifecycleTiming, completed_at: z.int().optional(), duration_ms: z.int().optional(),
  time_to_first_token_ms: z.int().optional(),
};
// The rollout uses the core protocol's snake_case tags. The app-server notification
// uses camelCase and folds an invalid prompt into its public "other" category.
const wireErrorCode = (name: string) => name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
const nativeErrorCode = z.union([
  z.enum(['context_window_exceeded', 'session_budget_exceeded', 'usage_limit_exceeded', 'api_key_spend_limit_exceeded',
    'project_spend_limit_exceeded', 'organization_spend_limit_exceeded', 'rate_limit_exceeded', 'flex_unavailable',
    'server_overloaded', 'model_not_found', 'policy_capacity_unavailable', 'inference_hook_denied', 'cyber_policy',
    'bio_policy', 'misalignment_policy_violation', 'too_many_denials', 'internal_server_error', 'unauthorized', 'bad_request',
    'invalid_prompt', 'sandbox_error', 'thread_rollback_failed', 'other'])
    .transform(name => name === 'invalid_prompt' ? 'other' : wireErrorCode(name)),
  z.union(['http_connection_failed', 'response_stream_connection_failed', 'response_stream_disconnected',
    'response_too_many_failed_attempts'].map(name => z.strictObject({ [name]: z.strictObject({
    http_status_code: z.int().min(0).max(65535).nullable(),
  }) }).transform(value => ({ [wireErrorCode(name)]: { httpStatusCode: value[name]!.http_status_code } })))),
  z.strictObject({ active_turn_not_steerable: z.strictObject({ turn_kind: z.enum(['review', 'compact']) }) })
    .transform(({ active_turn_not_steerable }) => ({ activeTurnNotSteerable: { turnKind: active_turn_not_steerable.turn_kind } })),
]);
const liveThreadHeader = z.object({ thread: nativeThread.pick({ id: true, model: true, status: true }).extend({ path: nativeThread.shape.path.optional() }) });
const liveTurnPage = z.object({ data: z.array(nativeTurn.pick({ id: true, status: true })).max(1) });
const startedAgentItem = z.object({ threadId: z.string(), turnId: z.string(), item: z.object({ type: z.literal('agentMessage'), id: z.string() }) });
const contextCompactionItem = startedAgentItem.extend({ item: startedAgentItem.shape.item.extend({ type: z.literal('contextCompaction') }) });
const contextUsageScope = z.object({ threadId: z.string(), turnId: z.string() });
const agentDelta = z.object({ threadId: z.string(), turnId: z.string(), itemId: z.string(), delta: z.string() });
const inlineImage = z.strictObject({type:z.literal('image'),url:z.string(),detail:z.literal('original')});
const nativeInput = z.union([
  z.tuple([z.object({type:z.literal('text'),text:z.string()})]),
  z.tuple([z.strictObject({type:z.literal('text'),text:z.string(),text_elements:z.array(z.never()).length(0).optional()}),inlineImage]),
]);
function matchesImageInput(content:unknown, record:CardTurn | undefined, textHash:string) {
  const input = nativeInput.safeParse(content);
  if (!input.success || digest(Buffer.from(input.data[0].text)) !== textHash) return false;
  const image = input.data[1];
  if (!image || !record?.imageGrant) return !image && !record?.imageGrant;
  const prefix = 'data:image/png;base64,';
  if (!image.url.startsWith(prefix)) return false;
  const encoded = image.url.slice(prefix.length), bytes = Buffer.from(encoded,'base64');
  return bytes.toString('base64') === encoded && digest(bytes) === record.imageGrant.sha256;
}
const completedTextItem = z.object({ threadId: z.string(), turnId: z.string(),
  item: z.discriminatedUnion('type', [
    z.object({ type: z.literal('agentMessage'), id: z.string(), text: z.string(), phase }),
    z.object({ type: z.literal('userMessage'), id: z.string(),
      content: nativeInput }),
  ]) });
const emptyArray = z.array(z.never()).length(0).optional();
const textPart = z.strictObject({ type: z.literal('text'), text: z.string(), text_elements: emptyArray });
const eventPayload = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('task_started'), ...lifecycleTiming, trace_id: z.string().regex(/^[a-f0-9]{32}$/).optional(),
    turn_attribution: z.strictObject({ turn_id: z.string(), root_turn_id: z.string().nullish(),
      turn_trigger: z.null().optional(), parent_turn_id: z.null().optional(), initiating_agent_path: z.null().optional() }).optional(),
    model_context_window: z.int().nullable().optional(), collaboration_mode_kind: z.enum(['default', 'plan']).optional() }),
  z.strictObject({ type: z.literal('task_complete'), ...finishTiming,
    last_agent_message: z.string().nullable(), error: z.strictObject({ message: z.string(), codex_error_info: nativeErrorCode.nullish() }).optional() }),
  z.strictObject({ type: z.literal('turn_aborted'), ...finishTiming, reason: z.literal('interrupted') }),
  z.strictObject({ type: z.literal('user_message'), client_id: z.string().optional(), message: z.string(),
    images:z.tuple([z.string()]).optional(), image_details:z.tuple([z.literal('original')]).optional(),
    image_order:z.tuple([z.literal('inline')]).optional(), audio:emptyArray, local_images: emptyArray, local_audio: emptyArray, text_elements: emptyArray }),
  z.strictObject({ type: z.literal('agent_message'), message: z.string(), phase, memory_citation: z.null().optional() }),
  z.strictObject({ type: z.literal('item_completed'), thread_id: z.string(), turn_id: z.string(),
    content_token_count: z.int().nonnegative().optional(), started_at_ms: z.int().optional(), completed_at_ms: z.int(),
    item: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('UserMessage'), id: z.string(), client_id: z.string().optional(), content: z.union([z.tuple([textPart]),z.tuple([textPart,z.strictObject({type:z.literal('image'),image_url:z.string(),detail:z.literal('original')})])]) }),
      z.strictObject({ type: z.literal('AgentMessage'), id: z.string(), phase,
        content: z.array(z.strictObject({ type: z.literal('Text'), text: z.string() })).min(1) }),
    ]) }),
]);
// A project may own a CLI thread before it has ever sent a turn through Forkwise.
// Attest only the excerpt's completed native item. This grants no permission to resume inference.
function recordedAnswer(bytes:Buffer, threadId:string, ref:AnswerReference) {
  let position = 0, foundItem = false;
  while (position < bytes.length) {
    const end = bytes.indexOf(10,position);
    if (end < 0) return false;
    let row;
    try { row = rolloutEnvelope.safeParse(JSON.parse(bytes.toString('utf8',position,end))).data; }
    catch { return false; }
    if (!row) return false;
    if (!position && (row.type !== 'session_meta' || !z.object({id:z.literal(threadId)}).safeParse(row.payload).success)) return false;
    position = end+1;
    if (row.type === 'response_item' && row.metadata !== undefined) {
      const item = verifiedTextPayload(row,ref.turnId);
      if (item?.role === 'assistant' && item.id === ref.messageId && (!item.phase || item.phase === 'final_answer'))
        foundItem = hashText(item.content.map(part=>part.text).join('')) === ref.answerHash;
    }
    if (row.type !== 'event_msg') continue;
    const event = eventPayload.safeParse(row.payload).data;
    if (event?.type === 'item_completed' && event.thread_id === threadId && event.turn_id === ref.turnId &&
        event.item.type === 'AgentMessage' && event.item.id === ref.messageId && (!event.item.phase || event.item.phase === 'final_answer'))
      foundItem = hashText(event.item.content.map(part=>part.text).join('')) === ref.answerHash;
    if (event?.type === 'task_complete' && event.turn_id === ref.turnId)
      return foundItem && !event.error && (event.last_agent_message === null || hashText(event.last_agent_message) === ref.answerHash);
  }
  return false;
}

const ordinal = z.int().nonnegative().optional();
const rolloutLine = { timestamp: z.iso.datetime(), ordinal };
const sessionHeader = z.strictObject({ ...rolloutLine, type: z.literal('session_meta'), payload: z.strictObject({
  id: z.uuid(), session_id: z.uuid(), timestamp: z.iso.datetime(), cwd: z.string(), source: z.enum(['vscode', 'cli', 'mcp']),
  originator: z.string(), cli_version: z.string(), model_provider: z.string(),
  account_scoped: z.literal(true).optional(), creator_user_id: z.string().optional(), creator_account_id: z.string().optional(),
  runtime_workspace_roots: z.array(z.string()).optional(), thread_source: z.literal('user').optional(),
  history_mode: z.enum(['legacy', 'paginated']), memory_mode: z.literal('disabled').optional(),
  multi_agent_version: z.literal('disabled').optional(), context_window: z.strictObject({ window_id: z.uuid() }).optional(),
  base_instructions: z.strictObject({ text: z.string(), provenance: z.strictObject({
    type: z.literal('model'), model: chatModelName,
  }) }),
}) });
function parseVerifiedRolloutLine(line: Buffer): unknown {
  let raw: {
    type?: unknown;
    payload?: { type?: unknown; rate_limits?: { primary?: unknown; secondary?: unknown } };
  } | null;
  try { raw = JSON.parse(line.toString('utf8')); } catch { throw blockedHistory(); }
  // The compact native encoding also rules out duplicate keys hiding content.
  const windows = raw?.type === 'event_msg' && raw.payload?.type === 'token_count' ? raw.payload.rate_limits : undefined;
  // The supported Node versions expose rawJSON, which is newer than the ES2023 type library.
  const json = JSON as typeof JSON & { rawJSON(source: string): object };
  const encodePercent = windows && function (this: unknown, key: string, value: unknown) {
    if (key !== 'used_percent' || (this !== windows.primary && this !== windows.secondary) ||
        typeof value !== 'number' || !Number.isFinite(value)) return value;
    // Codex 0.172.0's Serde f64 formatter uses fixed notation at decimal
    // exponents -5 through 15 and includes .0 for integers in that range.
    const magnitude = Math.abs(value);
    if (magnitude >= 1e16 || (magnitude > 0 && magnitude < 1e-5)) return json.rawJSON(value.toExponential());
    if (Object.is(value, -0)) return json.rawJSON('-0.0');
    return Number.isInteger(value) ? json.rawJSON(`${value}.0`) : value;
  };
  const expected = JSON.stringify(raw, encodePercent ?? undefined);
  if (!line.equals(Buffer.from(expected))) throw blockedHistory();
  return raw;
}

function createdRecordingStart(thread: NativeThread, created: CreatedRecording, bytes: Buffer) {
  if (thread.path !== created.path) throw blockedHistory();
  const end = bytes.indexOf(10);
  if (end < 0) return;
  const header = sessionHeader.safeParse(parseVerifiedRolloutLine(bytes.subarray(0, end)));
  if (!header.success) return;
  const { payload, ordinal } = header.data;
  const instructions = payload.base_instructions.text;
  if (payload.base_instructions.provenance.model !== created.model || payload.id !== thread.id || payload.session_id !== thread.id || payload.cwd !== created.cwd ||
      payload.source !== created.source || payload.model_provider !== created.modelProvider ||
      payload.originator !== created.originator || payload.cli_version !== created.cliVersion || payload.history_mode !== created.historyMode ||
      (ordinal !== (payload.history_mode === 'paginated' ? 0 : undefined)) ||
      payload.runtime_workspace_roots?.some(root => root !== created.cwd) ||
      (instructions && (created.cliVersion !== '0.172.0' || !bundledInstructions[created.model].includes(digest(Buffer.from(instructions))))))
    throw blockedHistory();
  // The controlled thread/start identifies the new root and its file. Read only
  // that creation record while its native writer is still active.
  const prefix = bytes.subarray(0, end + 1);
  return { size: prefix.length, checkpoint: digest(prefix), baseInstructions: instructions };
}

// Completion timing is not proof of tool provenance. In particular a
// code-mode script can contain more than the nested command shown for approval.
function needsContentVerification(bytes: Buffer, active: RunningChat) {
  const added = bytes.subarray(active.recordingStart?.size ?? 0).toString('utf8');
  for (const line of added.split('\n')) {
    if (!line.trim()) continue;
    let value: {type?:string;payload?:{type?:string;role?:string;content?:{type?:string}[];images?:unknown[];
      local_images?:unknown[];item?:{type?:string;content?:{type?:string}[]}}};
    try { value = JSON.parse(line); } catch { return true; }
    const payload=value?.payload;
    if (value?.type === 'response_item' && payload?.role === 'user' &&
        payload.content?.some(part=>part.type !== 'input_text')) return true;
    if (value?.type === 'event_msg' && (payload?.images?.length || payload?.local_images?.length ||
        payload?.item?.type === 'UserMessage' && payload.item.content?.some(part=>part.type !== 'text'))) return true;
    if (value?.type === 'retained_context' || (value?.type === 'response_item' &&
        /(?:_call|_call_output)$/.test(value.payload?.type ?? ''))) return true;
  }
  return false;
}

const planRecordIdentity = z.object({ thread_id: z.string().optional(), turn_id: z.string().optional(),
  root_turn_id: z.string().nullish() });
const planRecord = rolloutEnvelope.extend({
  metadata: planRecordIdentity.passthrough().nullish(),
  payload: planRecordIdentity.extend({ type: z.string().optional() }).passthrough(),
});
const planResponseMetadata = z.object({ turn_id: z.string(), content_item_kinds: z.array(z.string()).optional(),
  content_item_metadata: z.array(z.unknown()).optional() });
const planInputTextPart = z.object({ type: z.literal('input_text'), text: z.string() });
const planInputText = z.tuple([planInputTextPart]);
const planInstructionsAndEnvironment = z.tuple([planInputTextPart, planInputTextPart]);
const environmentProvenance = { provenance: { type: 'harness', hook: false } };
const planWorldState = z.object({ full: z.boolean(), state: z.record(z.string(), z.unknown()) });
const planWorldInstructions = z.object({ text: z.string().min(1) });
const planMessageContent = z.array(z.object({ type: z.enum(['input_text', 'output_text']), text: z.string() })).min(1);
const planEventItems = new Set(['AgentMessage', 'Plan', 'Reasoning', 'CommandExecution', 'FileChange']);
const planSource = z.object({ id: planRecordIdentity.extend({
  message_id: z.string(), turn_id: z.string(), role: z.enum(['user', 'assistant']),
}) });
const noPlanMcp = z.strictObject({ status: z.literal('none') });

function readPlanRecord(line: string) {
  try { return planRecord.parse(JSON.parse(line)); } catch { throw blockedHistory(); }
}

const nativeReasoningEffort = z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const nativePlanPermissionProfile = z.strictObject({ type: z.literal('managed'), network: z.literal('restricted'),
  file_system: nativeProjectRecordedFilesystem.optional() });
const planSettings = z.strictObject({ model: chatModelName, model_provider_id: z.literal('openai'),
  cwd: z.string(), runtime_workspace_roots: z.tuple([z.string()]), approval_policy: nativeProjectApprovalPolicy,
  approvals_reviewer: z.literal('user'), requested_approvals_reviewer: z.literal('user').optional(),
  service_tier: z.string().nullish(), disabled_plugin_ids: z.array(z.string()).optional(), reasoning_effort: nativeReasoningEffort.nullish(),
  collaboration_mode: z.strictObject({ mode: z.enum(['default', 'plan']), settings: z.strictObject({
    model: chatModelName, reasoning_effort: nativeReasoningEffort.nullish(), developer_instructions: z.null().optional(),
  }) }).nullish(),
  active_permission_profile: z.strictObject({ id: z.literal(nativeProjectPlanSettings.permissions) }),
  permission_profile: nativePlanPermissionProfile,
});
const appliedNativeProjectSettings = z.strictObject({
  type: z.literal('thread_settings_applied'), thread_id: z.string(), thread_settings: planSettings,
});

function matchesNativeProjectSettings(record: ReturnType<typeof readPlanRecord>, threadId: string, model: ChatModel, cwd: string,
  scope?: Pick<ReturnType<typeof nativeProjectPlanProfile>, 'cwd' | 'denied'>,
  approvalPolicy: NativeProjectApprovalPolicy = nativeProjectPlanSettings.approvalPolicy) {
  if (record.type !== 'event_msg' || record.metadata !== undefined) return false;
  const event = appliedNativeProjectSettings.safeParse(record.payload).data;
  if (!event || event.thread_id !== threadId) return false;
  const settings = event.thread_settings;
  return settings.approval_policy === approvalPolicy && settings.model === model && settings.cwd === cwd && settings.runtime_workspace_roots[0] === cwd &&
    (!settings.collaboration_mode || settings.collaboration_mode.settings.model === model) &&
    (!scope || matchesNativeProjectRecordedFilesystem(settings.permission_profile.file_system, scope));
}

function repeatsNativeProjectSettings(bytes: Buffer, checkpoint: string, threadId: string, model: ChatModel, cwd: string,
  scope: Pick<ReturnType<typeof nativeProjectPlanProfile>, 'cwd' | 'denied'>, approvalPolicy?: NativeProjectApprovalPolicy) {
  if (bytes.at(-1) !== 10) return false;
  let start = bytes.length;
  for (let count = 1; count <= 2; count++) {
    start = bytes.lastIndexOf(10, start - 2) + 1;
    if (!start || digest(bytes.subarray(0, start)) !== checkpoint) continue;
    try {
      const previous = readPlanRecord(bytes.toString('utf8', bytes.lastIndexOf(10, start - 2) + 1, start - 1));
      const appended = bytes.toString('utf8', start, bytes.length - 1).split('\n').map(readPlanRecord);
      return previous.ordinal !== undefined && appended.every((row, index) =>
        row.ordinal === previous.ordinal! + index + 1 && matchesNativeProjectSettings(row, threadId, model, cwd, scope, approvalPolicy) &&
        isDeepStrictEqual(row.payload.thread_settings, appended[0]!.payload.thread_settings));
    } catch { return false; }
  }
  return false;
}

const nativeProjectTurnPermission = z.object({ turn_id: z.string(), root_turn_id: z.string(), cwd: z.string(), model: chatModelName,
  approval_policy: nativeProjectApprovalPolicy, approvals_reviewer: z.literal('user'),
  active_permission_profile: z.strictObject({ id: z.literal(nativeProjectPlanSettings.permissions) }),
  permission_profile: nativePlanPermissionProfile, sandbox_policy: z.strictObject({ type: z.literal('read-only') }),
  file_system_sandbox_policy: nativeProjectRecordedFilesystem.omit({ type: true })
    .extend({ kind: z.literal('restricted') }).optional(),
});

function readNativeProjectTurnPermission(bytes: Buffer, start: RecordingStart, turnId: string, model: ChatModel,
  scope: Pick<ReturnType<typeof nativeProjectPlanProfile>, 'cwd' | 'denied'>, approvalPolicy: NativeProjectApprovalPolicy) {
  const completeEnd = bytes.lastIndexOf(10);
  if (completeEnd <= start.size || digest(bytes.subarray(0, start.size)) !== start.checkpoint) return 'unconfirmed';
  let matched = false;
  for (const line of bytes.toString('utf8', start.size, completeEnd).split('\n')) {
    const record = readPlanRecord(line);
    if (record.type !== 'turn_context') continue;
    const context = nativeProjectTurnPermission.safeParse(record.payload).data;
    if (matched || record.metadata !== undefined || !context || context.turn_id !== turnId || context.root_turn_id !== turnId ||
        context.cwd !== scope.cwd || context.model !== model || context.approval_policy !== approvalPolicy ||
        !matchesNativeProjectRecordedFilesystem(context.permission_profile.file_system, scope) ||
        (context.file_system_sandbox_policy && !isDeepStrictEqual(context.file_system_sandbox_policy.entries,
          context.permission_profile.file_system?.entries))) return 'mismatch';
    matched = true;
  }
  return matched ? 'verified' : 'unconfirmed';
}

function nativeProjectScopeHash(scope: Pick<ReturnType<typeof nativeProjectPlanProfile>, 'cwd' | 'denied' | 'projectPaths'>) {
  return hashText(JSON.stringify([scope.cwd, scope.denied, scope.projectPaths]));
}

type NativeProjectTurnEvidence = {
  cwd: string; path?: string | undefined; verifiedInstructionSources?: boolean | undefined; rolloutVersion?: string | undefined;
  start?: RecordingStart | undefined; model: ChatModel; question?: string | undefined; userMessageId?: string | undefined;
  clientId?: string | undefined; requireClientIdentity?: boolean; knownTurnId?: string | undefined;
  recoveryScope?: CodexConnection['projectPlanScope'];
  approvalPolicy?: NativeProjectApprovalPolicy | undefined;
  verifiedOpen?: boolean | undefined;
  answeredQuestions?: NonNullable<RunningChat['controls']>['answeredQuestions'] | undefined;
};

function nativeProjectPlanCheckpoint(thread: NativeThread, turn: Turn, evidence: NativeProjectTurnEvidence, bytes: Buffer) {
  const { start, question, recoveryScope } = evidence;
  const actual = thread.turns.at(-1);
  const inputs = actual?.items.filter(item => item.type === 'userMessage') ?? [];
  const input = inputs[0];
  const earlyAbort = turn.status === 'interrupted' && actual?.items.length === 0 && !evidence.userMessageId;
  const matchesInput = inputs.length === 1 && input?.content?.length === 1 && input.content[0]?.type === 'text' &&
    input.content[0].text === question && (!evidence.userMessageId || input.id === evidence.userMessageId);
  if (!start || !thread.path || (evidence.path && thread.path !== evidence.path) ||
      actual?.id !== turn.id || actual.status !== turn.status ||
      (input?.clientId != null && evidence.clientId !== undefined && input.clientId !== evidence.clientId) ||
      (earlyAbort && evidence.requireClientIdentity && evidence.knownTurnId !== turn.id) ||
      (!earlyAbort && (!question || !matchesInput)) ||
      bytes.length <= start.size || bytes.at(-1) !== 10 ||
      (start.size > 0 && bytes[start.size - 1] !== 10) || digest(bytes.subarray(0, start.size)) !== start.checkpoint)
    throw blockedHistory();
  if (actual.items.some(item => recoveryScope
    ? item.type !== 'userMessage' && item.type !== 'agentMessage'
    : item.type === 'unprojected' && !['reasoning', 'functionCallOutput'].includes(item.nativeType))) throw blockedHistory();

  // Native tools record their output in the same rollout as this turn. Check
  // its boundaries and input before retaining those records for the next send.
  let lastOrdinal = start.size > 0
    ? readPlanRecord(bytes.toString('utf8', bytes.lastIndexOf(10, start.size - 2) + 1, start.size - 1)).ordinal : undefined;
  let started = false;
  let finished = false;
  let witnessedInput = false;
  let rawInput = false;
  let environment = false;
  let bundledInstructions: string | undefined;
  let nativeInstructionText: string | undefined;
  let nativeTools = false;
  let abortMarker = false;
  const verifiedEmptyInterruption = earlyAbort && evidence.verifiedOpen;
  let verifiedScope = !!verifiedEmptyInterruption;
  const version = evidence.rolloutVersion ?? readPlanRecord(bytes.toString('utf8', 0, bytes.indexOf(10))).payload.cli_version;
  const resumedSupportedVersion = version === nativeProjectRolloutVersion && start.size > 0;
  // A matching client message attests to the input. A first-turn recovery has
  // no verified prefix for opaque bootstrap rules, tool state or instructions.
  const unownedBootstrap = start.size === 0 && recoveryScope !== undefined;
  const answers = actual.items.flatMap(item => item.type === 'agentMessage' ? [item] : []);
  let turnEffort: unknown;
  let reasoningUpdated = false;
  let removal: NonNullable<ReturnType<typeof declaredToolRemoval>> | undefined;
  let priorWorld: { tools: Map<string, string>; filesystem?: string } | undefined;
  const verifiedWorldBeforeTurn = () => {
    if (priorWorld) return priorWorld;
    priorWorld = { tools: new Map() };
    for (const line of bytes.toString('utf8', 0, start.size).trimEnd().split('\n')) {
      if (!line) continue;
      const row = readPlanRecord(line);
      if (row.type !== 'world_state') continue;
      applyVerifiedToolState(priorWorld.tools, row.payload);
      const filesystem = verifiedProjectFilesystem(row.payload.state);
      if (filesystem !== undefined) priorWorld.filesystem = filesystem;
    }
    return priorWorld;
  };
  const calls = new Map<string, string>();
  const verifyQuestion = verifyQuestionRecords(turn.id, evidence.answeredQuestions ?? []);
  const rows = bytes.toString('utf8', start.size, bytes.length - 1).split('\n');
  for (const [index, line] of rows.entries()) {
    const record = readPlanRecord(line);
    const { ordinal: currentOrdinal, type, payload, metadata } = record;
    if (lastOrdinal !== undefined ? currentOrdinal !== lastOrdinal + 1
      : currentOrdinal !== undefined && (start.size > 0 || index !== 0 || currentOrdinal !== 0)) throw blockedHistory();
    lastOrdinal = currentOrdinal;
    if (!start.size && index === 0) {
      const session = z.object({ id: z.literal(thread.id), cwd: z.literal(evidence.cwd), model_provider: z.literal('openai') });
      if (type !== 'session_meta' || !session.safeParse(payload).success) throw blockedHistory();
      if (unownedBootstrap) {
        const header = sessionHeader.safeParse(record).data?.payload;
        if (!header || header.session_id !== thread.id || header.base_instructions.provenance.model !== evidence.model ||
            header.base_instructions.text !== '' ||
            (header.runtime_workspace_roots && !isDeepStrictEqual(header.runtime_workspace_roots, [evidence.cwd]))) throw blockedHistory();
      }
      continue;
    }
    if (finished || (abortMarker && (type !== 'event_msg' || payload.type !== 'turn_aborted')) ||
        type === 'session_meta' || [metadata, payload].some(row => row &&
        ((row.thread_id !== undefined && row.thread_id !== thread.id) ||
         (row.turn_id !== undefined && row.turn_id !== turn.id) ||
         (row.root_turn_id != null && row.root_turn_id !== turn.id)))) throw blockedHistory();
    if (removal) {
      if (type !== 'world_state' || !matchesToolTombstone(payload, metadata, removal.name)) throw blockedHistory();
      verifiedWorldBeforeTurn().tools.delete(removal.name);
      removal = undefined;
      continue;
    }
    if (type === 'event_msg' && payload.type === 'thread_settings_applied') {
      if ((!started && !start.size) || !matchesNativeProjectSettings(record, thread.id, evidence.model, evidence.cwd, recoveryScope, evidence.approvalPolicy))
        throw blockedHistory();
      if (recoveryScope) verifiedScope = true;
      continue;
    }
    if (!started && !(type === 'event_msg' && payload.type === 'task_started')) throw blockedHistory();
    if (metadata?.mcp_attribution !== undefined && !noPlanMcp.safeParse(metadata.mcp_attribution).success) throw blockedHistory();
    if (metadata?.retained_source !== undefined) {
      const source = planSource.safeParse(metadata.retained_source).data?.id;
      if (!source || (source.thread_id !== undefined && source.thread_id !== thread.id) ||
          source.turn_id !== turn.id || source.message_id !== payload.id || source.role !== payload.role) throw blockedHistory();
    }
    if (rawInput && verifyQuestion(record)) continue;
    if (type === 'turn_context') {
      if (unownedBootstrap || rawInput || payload.turn_id !== turn.id || payload.model !== evidence.model || payload.cwd !== evidence.cwd)
        throw blockedHistory();
      if (recoveryScope) {
        const profile = nativePlanPermissionProfile.safeParse(payload.permission_profile).data;
        if (!matchesNativeProjectRecordedFilesystem(profile?.file_system, recoveryScope)) throw blockedHistory();
        verifiedScope = true;
      }
      turnEffort = payload.effort;
      continue;
    }
    if (type === 'world_state') {
      const world = planWorldState.safeParse(payload).data;
      if (unownedBootstrap || rawInput || !world) throw blockedHistory();
      const { state } = world;
      if (resumedSupportedVersion && (world.full || !matchesResumedProjectWorldState(state,
        verifiedWorldBeforeTurn().filesystem, evidence.verifiedInstructionSources === true))) throw blockedHistory();
      if (Object.hasOwn(state, 'agents_md')) nativeInstructionText = planWorldInstructions.safeParse(state.agents_md).data?.text;
      continue;
    }
    if (type === 'token_usage_record') {
      if (recoveryScope || !rawInput || payload.thread_id !== thread.id || payload.session_id !== thread.id || payload.turn_id !== turn.id)
        throw blockedHistory();
      continue;
    }
    if (type === 'response_item') {
      if (payload.type === 'additional_tools') {
        if (unownedBootstrap || rawInput || resumedSupportedVersion || nativeTools || payload.role !== 'developer' || !Array.isArray(payload.tools))
          throw blockedHistory();
        nativeTools = true;
        continue;
      }
      if (payload.type === 'configuration_update') {
        if (version !== nativeProjectRolloutVersion || !witnessedInput || reasoningUpdated ||
            !matchesReasoningUpdate(payload, metadata, turnEffort)) throw blockedHistory();
        reasoningUpdated = true;
        continue;
      }
      if (payload.type === 'message' && payload.role === 'developer' && rawInput) {
        if (version !== nativeProjectRolloutVersion || !witnessedInput) throw blockedHistory();
        removal = declaredToolRemoval(payload, metadata, turn.id);
        if (!removal) throw blockedHistory();
        if (verifiedWorldBeforeTurn().tools.get(removal.name) !== removal.description) throw blockedHistory();
        continue;
      }
      const inner = planResponseMetadata.safeParse(payload.internal_chat_message_metadata_passthrough).data;
      if (inner?.turn_id !== turn.id) throw blockedHistory();
      if (payload.type === 'message') {
        if (payload.role === 'user') {
          const content = planInputText.safeParse(payload.content).data;
          const text = content?.[0].text;
          // The native harness can bundle AGENTS.md and environment context in
          // one message before the actual input; neither part is a user turn.
          const bundled = planInstructionsAndEnvironment.safeParse(payload.content).data;
          const trustedBundle = bundled && evidence.verifiedInstructionSources && metadata?.client_authored === false &&
            metadata.retained_source === undefined && metadata.user_input_order === undefined &&
            isDeepStrictEqual(inner.content_item_kinds, ['agents_md.instructions', 'environments.environment_context']) &&
            isDeepStrictEqual(inner.content_item_metadata, [{ provenance: { type: 'agents_md' } }, environmentProvenance]);
          const context = trustedBundle ? bundled[1].text
            : isDeepStrictEqual(inner.content_item_kinds, ['environments.environment_context']) &&
              isDeepStrictEqual(inner.content_item_metadata, [environmentProvenance]) ? text : undefined;
          if (!earlyAbort && !rawInput && text === question && isDeepStrictEqual(inner.content_item_kinds, ['user.text'])) {
            if (unownedBootstrap && verifiedTextPayload(record, turn.id)?.role !== 'user') throw blockedHistory();
            rawInput = true;
          } else if (!unownedBootstrap && !rawInput && !environment && context?.startsWith('<environment_context>') &&
              context.trimEnd().endsWith('</environment_context>')) {
            if (trustedBundle) {
              const cwd = evidence.cwd.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
                .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
              if (!isDeepStrictEqual([...context.matchAll(/<cwd>([^<]*)<\/cwd>/g)].map(match => match[1]), [cwd])) throw blockedHistory();
              bundledInstructions = bundled[0].text;
            }
            environment = true;
          } else if (turn.status === 'interrupted' && isNativeTurnAbortMarker(record, turn.id)) {
            abortMarker = true;
          } else throw blockedHistory();
        } else {
          const content = planMessageContent.safeParse(payload.content).data;
          const valid = content && (payload.role === 'developer' && !rawInput && !resumedSupportedVersion && !unownedBootstrap && content.every(part => part.type === 'input_text') ||
            payload.role === 'assistant' && rawInput && content.every(part => part.type === 'output_text'));
          if (!valid) throw blockedHistory();
          if (recoveryScope && payload.role === 'assistant') {
            const answer = verifiedTextPayload(record, turn.id);
            if (answer?.role !== 'assistant' || !answers.some(item => item.id === answer.id &&
                item.text === answer.content.map(part => part.text).join('') && (item.phase ?? null) === (answer.phase ?? null)))
              throw blockedHistory();
          }
        }
      } else if (payload.type === 'reasoning') {
        if (recoveryScope || !rawInput) throw blockedHistory();
      } else if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
        const trustedTool = payload.type === 'custom_tool_call' ? payload.name === 'exec'
          : ['exec_command', 'write_stdin', 'update_plan'].some(name => name === payload.name);
        if (recoveryScope || !rawInput || typeof payload.call_id !== 'string' || calls.has(payload.call_id) ||
            !trustedTool || (payload.namespace !== undefined && payload.namespace !== 'functions')) throw blockedHistory();
        calls.set(payload.call_id, payload.type + '_output');
      } else if (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output') {
        if (typeof payload.call_id !== 'string' || calls.get(payload.call_id) !== payload.type) throw blockedHistory();
        calls.delete(payload.call_id);
      } else throw blockedHistory();
      continue;
    }
    if (type !== 'event_msg') throw blockedHistory();
    switch (payload.type) {
      case 'model_rerouted':
      case 'model_reroute':
        throw blockedHistory();
      case 'task_started':
        if (started || payload.turn_id !== turn.id || (unownedBootstrap &&
            (metadata !== undefined || !eventPayload.safeParse(payload).success))) throw blockedHistory();
        started = true;
        break;
      case 'item_completed': {
        const item = z.object({ type: z.string() }).passthrough().safeParse(payload.item).data;
        if (!rawInput || !item || payload.thread_id !== thread.id || payload.turn_id !== turn.id) throw blockedHistory();
        if (item.type !== 'UserMessage') {
          if (!planEventItems.has(item.type)) throw blockedHistory();
          if (recoveryScope) {
            const parsed = eventPayload.safeParse(payload).data;
            if (metadata !== undefined || parsed?.type !== 'item_completed' || parsed.item.type !== 'AgentMessage') throw blockedHistory();
            const answer = parsed.item;
            if (!answers.some(projected => projected.id === answer.id && projected.text === answer.content.map(part => part.text).join('') &&
                (projected.phase ?? null) === (answer.phase ?? null))) throw blockedHistory();
          }
          break;
        }
        const content = z.object({ id: z.literal(input!.id),
          content: z.tuple([z.object({ type: z.literal('text'), text: z.literal(question) })]),
          client_id: z.string().nullish() }).safeParse(item);
        if ((recoveryScope && (metadata !== undefined || !eventPayload.safeParse(payload).success)) ||
            witnessedInput || !content.success || (content.data.client_id != null && content.data.client_id !== evidence.clientId) ||
            (evidence.requireClientIdentity && input?.clientId !== evidence.clientId && content.data.client_id !== evidence.clientId))
          throw blockedHistory();
        witnessedInput = true;
        break;
      }
      case 'token_count':
        if (!rawInput || (recoveryScope && !isTurnUsageRecord(record, thread.id, turn.id, [], new Map()))) throw blockedHistory();
        break;
      case 'task_complete':
      case 'turn_aborted': {
        const terminal = payload.type === 'turn_aborted' ? 'interrupted' : payload.error ? 'failed' : 'completed';
        if ((!witnessedInput && !earlyAbort) || payload.turn_id !== turn.id || turn.status !== terminal ||
            (terminal === 'completed' && calls.size)) throw blockedHistory();
        if (recoveryScope) {
          const event = eventPayload.safeParse(payload).data;
          if (metadata !== undefined || (event?.type !== 'task_complete' && event?.type !== 'turn_aborted')) throw blockedHistory();
          if (event.type === 'task_complete' &&
              ((event.last_agent_message !== null && event.last_agent_message !== answers.at(-1)?.text) ||
              event.error?.message !== actual.error?.message ||
              !isDeepStrictEqual(event.error?.codex_error_info ?? null, actual.error?.codexErrorInfo ?? null))) throw blockedHistory();
        }
        finished = true;
        break;
      }
      default: throw blockedHistory();
    }
  }
  if (!finished || removal || !verifyQuestion.complete() || (recoveryScope && !verifiedScope) ||
      (verifiedEmptyInterruption && !abortMarker) ||
      (resumedSupportedVersion && nativeInstructionText !== undefined && !bundledInstructions)) throw blockedHistory();
  if (bundledInstructions !== undefined) {
    if (!nativeInstructionText) throw blockedHistory();
    const instructions = `\n\n<INSTRUCTIONS>\n${nativeInstructionText}\n</INSTRUCTIONS>`;
    if (bundledInstructions !== '# AGENTS.md instructions' + instructions &&
        bundledInstructions !== `# AGENTS.md instructions for ${evidence.cwd}` + instructions) throw blockedHistory();
  }
  return digest(bytes);
}

function retriedTurnCheckpoint(thread: NativeThread, turn: NonNullable<RunningChat['completedTurn']>,
  active: RunningChat, bytes: Buffer, clientUserMessageId?: string) {
  const previous = active.recordingStart;
  if (!previous || bytes.length <= previous.size || bytes.at(-1) !== 10 ||
      (previous.size > 0 && bytes[previous.size - 1] !== 10) || digest(bytes.subarray(0, previous.size)) !== previous.checkpoint)
    throw blockedHistory();
  const answers = [...active.agentMessages.values()];
  const seenInput = new Set<string>();
  const answerOffsets = new Map<string, number>();
  const inputMatches = (format: string, text: string, clientId?: string) => {
    if (seenInput.has(format) || text !== active.question?.text || (clientId !== undefined && clientId !== clientUserMessageId))
      throw blockedHistory();
    seenInput.add(format);
  };
  const answerMatches = (format: string, text: string, phase: AgentMessage['phase'], itemId?: string) => {
    const offset = answerOffsets.get(format) ?? 0;
    const expected = answers[offset];
    if (!expected || expected.text !== text || (expected.phase ?? null) !== (phase ?? null) ||
        (itemId !== undefined && itemId !== expected.id)) throw blockedHistory();
    answerOffsets.set(format, offset + 1);
  };
  let lastOrdinal: number | undefined;
  if (previous.size > 0) {
    const lastLine = bytes.toString('utf8', bytes.lastIndexOf(10, previous.size - 2) + 1, previous.size - 1);
    try { lastOrdinal = z.object({ ordinal }).parse(JSON.parse(lastLine)).ordinal; } catch { throw blockedHistory(); }
  }
  // A resumed writer can repeat settings before task_started. The first-turn
  // bootstrap is only eligible after the controlled creation header was verified.
  const firstTurn = active.previousTurnIds.length === 0;
  let baseInstructions = previous.baseInstructions;
  if (!firstTurn && active.openSettings) {
    // The full prefix hash matched above. Read its original profile to verify
    // settings repeated on resume, including the built-in personality override.
    const end = bytes.indexOf(10);
    if (end >= 0 && end < previous.size) {
      const header = sessionHeader.safeParse(parseVerifiedRolloutLine(bytes.subarray(0, end)));
      if (header.success && header.data.payload.id === thread.id) baseInstructions = header.data.payload.base_instructions.text;
    }
  }
  const verifyContext = createRolloutContextVerifier(
    !firstTurn || (active.createdRecording && previous.size > 0) ? active.openSettings : undefined,
    thread.id, turn.id, active.effort, firstTurn, baseInstructions, active.plan,
    active.cardContext ? 'enabled' : active.previousCardTools ? 'removed' : undefined,active.priorToolSources);
  const responseUsage = new Map<string, TurnUsage['last']>();
  const verifyCards = verifyCardToolRecords(thread.id, turn.id, active.cardToolReceipts ?? [], active.priorToolSources);
  const verifyQuestion = verifyQuestionRecords(turn.id, active.controls?.answeredQuestions ?? []);
  let started = false;
  let sawMessage = false;
  let repeatResumeSettings:RolloutRecord | undefined;
  let position = previous.size;
  while (position < bytes.length) {
    const first = position === previous.size;
    const end = bytes.indexOf(10, position);
    const parsed = rolloutEnvelope.safeParse(parseVerifiedRolloutLine(bytes.subarray(position, end)));
    if (!parsed.success) throw blockedHistory();
    const line = parsed.data;
    position = end + 1;
    const currentOrdinal = line.ordinal;
    if (lastOrdinal !== undefined ? currentOrdinal !== lastOrdinal + 1
      : currentOrdinal !== undefined && (previous.size > 0 || !first || currentOrdinal !== 0)) throw blockedHistory();
    lastOrdinal = currentOrdinal;
    const last = position === bytes.length;
    const resumePreamble = first && !firstTurn && line.type === 'event_msg';
    // A scoped native resume can emit its exact verified settings twice before task_started.
    // Consume only the immediately adjacent second copy. Ordinals are checked above.
    if (repeatResumeSettings !== undefined) {
      const prior = repeatResumeSettings;
      repeatResumeSettings = undefined;
      if (!last && !started && repeatsScopedPreamble(prior,line)) continue;
    }
    if (!last && !sawMessage && (started || resumePreamble) && verifyContext(line)) {
      if (resumePreamble && active.openSettings?.scope) repeatResumeSettings = line;
      continue;
    }
    if (!verifyContext.complete()) throw blockedHistory();
    if (!last && started && sawMessage && verifyCards(line)) continue;
    if (!last && started && sawMessage && verifyQuestion(line)) continue;
    if (!last && started && sawMessage && isTurnUsageRecord(line, thread.id, turn.id, active.usageUpdates, responseUsage)) continue;
    // An early interrupt can leave only the marker and abort event after the turn starts.
    if (!last && started && turn.status === 'interrupted' && bytes.indexOf(10, position) === bytes.length - 1 &&
        isNativeTurnAbortMarker(line, turn.id)) continue;
    const payload = line.type === 'response_item' ? verifiedTextPayload(line, turn.id, active.priorToolSources,active.cardContext?.image?.url)
      : line.type === 'event_msg' && line.metadata === undefined ? eventPayload.safeParse(line.payload).data : undefined;
    if (!payload) throw blockedHistory();
    if (('turn_id' in payload && payload.turn_id !== turn.id) ||
        ('root_turn_id' in payload && payload.root_turn_id !== undefined && payload.root_turn_id !== turn.id)) throw blockedHistory();
    if (last) {
      if (payload.type === 'turn_aborted' && turn.status === 'interrupted') continue;
      if (payload.type === 'task_complete' && turn.status === (payload.error ? 'failed' : 'completed') &&
          payload.error?.message === turn.error?.message &&
          isDeepStrictEqual(payload.error?.codex_error_info ?? null, turn.error?.codexErrorInfo ?? null) &&
          (payload.last_agent_message === null || payload.last_agent_message === answers.at(-1)?.text)) continue;
      throw blockedHistory();
    }
    if (payload.type !== 'task_started') sawMessage = true;
    switch (payload.type) {
      case 'task_started': {
        const attribution = payload.turn_attribution;
        if ((payload.collaboration_mode_kind !== undefined && payload.collaboration_mode_kind !== (active.plan ? 'plan' : 'default')) ||
            started || sawMessage || (attribution && (attribution.turn_id !== turn.id ||
            (attribution.root_turn_id != null && attribution.root_turn_id !== turn.id)))) throw blockedHistory();
        started = true;
        break;
      }
      case 'message':
        if (payload.role === 'user') inputMatches('response_item', payload.content[0].text);
        else answerMatches('response_item', payload.content.map(part => part.text).join(''), payload.phase, payload.id);
        break;
      case 'user_message': {
        const image = active.cardContext?.image?.url;
        if (payload.images?.[0] !== image || !!payload.image_order !== !!image || !!payload.image_details !== !!image) throw blockedHistory();
        inputMatches('event_msg', payload.message, payload.client_id);
        break;
      }
      case 'agent_message': answerMatches('event_msg', payload.message, payload.phase); break;
      case 'item_completed':
        if (payload.thread_id !== thread.id) throw blockedHistory();
        if (payload.item.type === 'UserMessage') {
          if (payload.item.id !== active.userMessageId || payload.item.content[1]?.image_url !== active.cardContext?.image?.url) throw blockedHistory();
          inputMatches('item_completed', payload.item.content[0].text, payload.item.client_id);
        } else {
          answerMatches('item_completed', payload.item.content.map(part => part.text).join(''), payload.item.phase, payload.item.id);
        }
        break;
      default: throw blockedHistory();
    }
  }
  if (active.cardContext?.image && (!seenInput.has('response_item') || !(seenInput.has('event_msg') || seenInput.has('item_completed')) ||
      !thread.turns.find(t=>t.id === turn.id)?.items.some(item=>item.type === 'userMessage' && item.id === active.userMessageId &&
        matchesImageInput(item.content,active.cardContext!.record,active.cardContext!.record.inputHash)))) throw blockedHistory();
  if (!verifyQuestion.complete() || !verifyCards.complete()) throw blockedHistory();
  return digest(bytes);
}

// Codex 0.172 can flush an unchanged settings event when a resumed TUI is
// merely closed. Permit one byte-identical repeat apart from its timestamp,
// only on our own resume, and only after proving the full preceding file.
function repeatsVerifiedSettings(bytes: Buffer, checkpoint: string, threadId: string, expected: ChatModel, open?: RolloutOpenSettings) {
  if (bytes.at(-1) !== 10) return false;
  const start = bytes.lastIndexOf(10, bytes.length - 2) + 1;
  const prefix = bytes.subarray(0, start);
  if (!start || digest(prefix) !== checkpoint) return false;
  if (open?.scope) {
    const row = rolloutEnvelope.safeParse(parseVerifiedRolloutLine(bytes.subarray(start, -1)));
    if (!row.success || row.data.type !== 'event_msg') return false;
    const lastBegin = prefix.lastIndexOf(10, prefix.length - 2) + 1;
    const last = z.object({ ordinal }).safeParse(parseVerifiedRolloutLine(prefix.subarray(lastBegin, -1)));
    const firstEnd = prefix.indexOf(10);
    if (!last.success || firstEnd < 0 || row.data.ordinal !== (last.data.ordinal === undefined ? undefined : last.data.ordinal + 1)) return false;
    const head = sessionHeader.safeParse(parseVerifiedRolloutLine(prefix.subarray(0, firstEnd)));
    if (!head.success || head.data.payload.id !== threadId || open.model !== expected) return false;
    // A new native process has a new read-only helper directory. Match the
    // entire settings event to that connection, after authenticating the prefix.
    return createRolloutContextVerifier(open, threadId, '', undefined, false, head.data.payload.base_instructions.text, false)(row.data);
  }
  const header = /^\{"timestamp":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z",/;
  const setting = '"type":"event_msg","payload":{"type":"thread_settings_applied",';
  const added = bytes.toString('utf8', start, bytes.length - 1);
  const body = added.replace(header, '');
  if (body === added || !body.startsWith(setting)) return false;
  const previous = prefix.toString('utf8').split('\n').findLast(line =>
    header.test(line) && line.replace(header, '').startsWith(setting));
  if (previous?.replace(header, '') !== body || !bytes.subarray(start, -1).equals(Buffer.from(added))) return false;
  try {
    const event = JSON.parse(added);
    return event.payload.thread_id === threadId && event.payload.thread_settings?.model === expected;
  } catch { return false; }
}

// Native clients can hydrate history through the resume response or later pages.
function terminalHistory(result: unknown, method: string, rejectedId?: string) {
  if (!rejectedId) return result;
  if (method === 'thread/turns/list' || method === 'thread/items/list') {
    const page = z.object({ data: z.array(z.object({
      id: z.string().optional(), turnId: z.string().optional(),
    }).passthrough()) }).passthrough().parse(result);
    return { ...page, data: page.data.filter(entry =>
      method === 'thread/turns/list' ? entry.id && entry.id !== rejectedId : entry.turnId && entry.turnId !== rejectedId) };
  }
  const response = z.object({ thread: z.object({
    turns: z.array(z.object({ id: z.string() }).passthrough()),
  }).passthrough() }).passthrough().parse(result);
  // Our resume request always requests inline turns, without an initial page.
  return { ...response, initialTurnsPage: null, thread: { ...response.thread, preview: '',
    turns: response.thread.turns.filter(turn => turn.id !== rejectedId) } };
}

function terminalQuote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

interface ProjectChatHost {
  nativeProjectPlan?: true;
  allowSyntheticCard?: CardPermission;
  allowSyntheticHandoff?: HandoffPermission;
  allowSyntheticPdf?: PdfPermission;
  allowSyntheticSelection?:SelectionPermission;
  allowSyntheticImage?:ImagePermission;
  protectedProjectRoots?: () => string[];
  projectDirectory(projectId: string): ProjectDirectory | null;
  // Only an independently isolated synthetic host can supply this capability.
  allowSyntheticTools?: (cwd: string, model: ChatModel) => boolean;
  allowSyntheticHistory?: (sample: { threadId: string; cwd: string; model: ChatModel; sha256: string }) => boolean;
  allowSyntheticDirectory?: (directory: ProjectDirectory) => boolean;
  openAIChat?: OpenAIChatProvider;
  verificationSource?: VerificationSource;
}

export class AgentChat {
  private readonly chats: SavedChat[];
  private readonly savedCardFiles = new Map<string, string>();
  private readonly pendingObjects = new Map<string,CanvasChip[]>();
  private readonly attemptedObjects = new WeakMap<CardTurn,CanvasChip[]>();
  private readonly attemptedCards = new WeakMap<CardTurn, z.infer<typeof cardChip>[]>();
  private readonly pendingCards = new Map<string, z.infer<typeof cardChip>[]>();
  private readonly running = new Map<string, RunningChat>();
  private readonly confirmedContext = new Map<string, {
    usage: NativeContextUsage; checkpoint: string; path: string; status: z.infer<typeof terminalTurnStatus>;
  }>();
  private readonly previewObservers = new Map<string, Set<NativePreviewObserver>>();
  private previewRevision = 0;
  private previewCheckOrder = 0;
  private readonly qualifiedOffers = new Map<string, { questionHash: string; expires: number;
    choices: Map<string, Pick<QualifiedParagraph, 'source' | 'sha256'>> }>();
  private readonly qualifiedRunning = new Map<string, { controller: AbortController; done: Promise<void>; turnId?: string }>();
  private readonly errors = new Map<string, { message?: string; terminal?: TerminalErrorPart; draftFailureTurnId?: string | undefined;
    terminalReadback?: { turnId: string; rpcError?: string }; unconfirmedTurn?: { turnId: string; message: string }; sourceRestrictionTurnId?: string }>();
  private readonly unsavedRejectionWarnings = new Map<string, string>();
  private readonly unsavedTerminalStatusConflicts = new Set<string>();
  private readonly approvalStorageWarnings = new Set<string>();
  private readonly toolActivityStorageWarnings = new Set<string>();
  private readonly unsavedApprovals = new Map<string, ApprovalReceipt[]>();
  private readonly processes = new Set<CodexConnection>();
  private readonly terminals = new Map<string, TerminalLease>();
  private readonly file: string;
  private readonly cwd: string;
  private readonly publicVerifications?: PublicVerifications;
  private closing = false;

  constructor(directory: string, private readonly version: string, private readonly host?: ProjectChatHost) {
    this.file = join(directory, 'conversations.json');
    this.cwd = privateDirectory(join(directory, 'no-project'));
    if (host?.verificationSource)
      this.publicVerifications = new PublicVerifications(privateDirectory(join(directory, 'public-verifications')), host.verificationSource,
        (path, limit) => readPrivateFile(path, size => size <= limit, true), (path, content) => this.writeJson(path, content));
    try {
      this.chats = z.array(savedChat).parse(JSON.parse(readPrivateFile(this.file, size => size <= 1024 * 1024).toString('utf8')));
      requireThat((lstatSync(this.file).mode & 0o077) === 0, 'CODEX_STORAGE_UNAVAILABLE', '对话索引必须是私有文件。', 503);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      this.chats = [];
    }
  }

  private writeJson(path: string, json: string) {
    const next = join(dirname(this.file), `conversations-${randomUUID()}.tmp`);
    const fd = openSync(next,'wx',0o600);
    try {
      try { writeFileSync(fd,json); } finally { closeSync(fd); }
      renameSync(next,path);
    } catch (error) { unlinkSync(next); throw error; }
  }

  private readApprovalHistory(chat: SavedChat) {
    const path = join(dirname(this.file), `tool-approvals-${chat.id}.json`);
    try {
      const bytes = readPrivateFile(path, size => size <= maxApprovalHistoryBytes);
      requireThat((lstatSync(path).mode & 0o077) === 0, 'CODEX_STORAGE_UNAVAILABLE', '审批回执必须是私有文件。', 503);
      return approvalHistory.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private saveApproval(chat: SavedChat, receipt: ApprovalReceipt) {
    const unsaved = this.unsavedApprovals.get(chat.id) ?? [];
    try {
      const history = this.readApprovalHistory(chat);
      const json = JSON.stringify([...history, ...unsaved, receipt]);
      requireThat(Buffer.byteLength(json) <= maxApprovalHistoryBytes, 'CODEX_STORAGE_UNAVAILABLE', '本段对话的审批回执空间已满。', 409);
      this.writeJson(join(dirname(this.file), `tool-approvals-${chat.id}.json`), json);
      this.unsavedApprovals.delete(chat.id);
    } catch {
      this.approvalStorageWarnings.add(chat.id);
      this.unsavedApprovals.set(chat.id, [...unsaved, receipt].slice(-maxUnsavedApprovals));
    }
  }

  private historyMessages(chat: SavedChat, thread: NativeThread, conflictingTurns = terminalReadbackFacts(chat, thread).conflicting) {
    let approvals: ApprovalReceipt[] = [];
    let inputs: InputActivityReceipt[] = [];
    try { approvals = this.readApprovalHistory(chat); }
    catch { this.approvalStorageWarnings.add(chat.id); }
    try {
      inputs = this.readInputActivityHistory(chat);
      if (inputs.some(input => input.start)) {
        const bytes = recording(thread);
        inputs = inputs.map(input => {
          const turn = thread.turns.find(turn => turn.id === input.turnId);
          return turn && input.start && !conflictingTurns.has(turn.id) && this.confirmInputActivity(bytes, input, turn.status)
            ? { ...input, status: 'completed' } : input;
        });
      }
    }
    catch { this.toolActivityStorageWarnings.add(chat.id); }
    return nativeMessages(thread, chat, [...approvals, ...(this.unsavedApprovals.get(chat.id) ?? [])], inputs, conflictingTurns);
  }

  private readInputActivityHistory(chat: SavedChat) {
    const path = join(dirname(this.file), `tool-inputs-${chat.id}.json`);
    try {
      const bytes = readPrivateFile(path, size => size <= maxInputActivityHistoryBytes);
      requireThat((lstatSync(path).mode & 0o077) === 0, 'CODEX_STORAGE_UNAVAILABLE', '工具活动记录必须是私有文件。', 503);
      return inputActivityHistory.parse(JSON.parse(bytes.toString('utf8'))).filter(input =>
        input.conversationId === chat.id && input.threadId === chat.threadId &&
        (input.projectId === chat.projectId || input.projectId === undefined && input.threadId === chat.toolInputOriginThreadId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private confirmInputActivity(bytes: Buffer, input: InputActivityReceipt, turnStatus: string) {
    const { start, turnId, itemId } = input;
    if (!start || !terminalTurnStatus.safeParse(turnStatus).success || bytes.length <= start.size || bytes.at(-1) !== 10 ||
        digest(bytes.subarray(0, start.size)) !== start.checkpoint) return false;
    const witness = observedQuestionResults(turnId, [input]);
    let started = false;
    try {
      for (const line of bytes.toString('utf8', start.size, bytes.length - 1).split('\n')) {
        const record = readPlanRecord(line);
        const event = record.type === 'event_msg' ? record.payload : undefined;
        if (event?.type === 'task_started') {
          if (started || event.turn_id !== turnId) return false;
          started = true;
        }
        if (!started) continue;
        if (event?.type === 'task_complete' || event?.type === 'turn_aborted') {
          const status = event.type === 'turn_aborted' ? 'interrupted' : event.error ? 'failed' : 'completed';
          return event.turn_id === turnId && status === turnStatus && witness.confirmed(itemId);
        }
        witness.observe(record);
      }
    } catch { /* An incomplete or unverifiable native suffix cannot confirm the request. */ }
    return false;
  }

  private saveInputActivities(chat: SavedChat, active: RunningChat, threadId: string, turnId: string,
    turnStatus: InputActivityReceipt['turnStatus']) {
    const controls = active.controls;
    if (!controls || active.unconfirmedStart) return;
    const inputs = controls.inputActivities();
    if (!inputs.length) return;
    const start = active.nativeProjectPlan?.ownedStart ?? active.recordingStart;
    const anchors = nativeItemAnchors(active, turnId);
    const receipts = inputs.map(({ itemId, questions, questionFingerprint, state }): InputActivityReceipt => {
      const nativeOrder = active.nativeOrder.get(nativeOrderKey(turnId, 'tool', itemId));
      return { projectId: chat.projectId, conversationId: chat.id, threadId, turnId, itemId, model: active.terminalActivityModel,
        turnStatus, questions, questionFingerprint, status: 'unverified', nativeOrder,
        ...(state === 'waiting' && { awaitingAnswer: true }),
        afterItemId: nativeOrder === undefined ? undefined : anchors.findLast(anchor => anchor.order < nativeOrder)?.itemId,
        beforeItemId: nativeOrder === undefined ? undefined : anchors.find(anchor => anchor.order > nativeOrder)?.itemId,
        ...(state === 'sent' && start && { start: { size: start.size, checkpoint: start.checkpoint } }) };
    });
    try {
      const history = this.readInputActivityHistory(chat);
      const json = JSON.stringify([...history.filter(input => input.turnId !== turnId), ...receipts]);
      requireThat(Buffer.byteLength(json) <= maxInputActivityHistoryBytes, 'CODEX_STORAGE_UNAVAILABLE', '工具活动记录空间已满。', 409);
      this.writeJson(join(dirname(this.file), `tool-inputs-${chat.id}.json`), json);
    } catch { this.toolActivityStorageWarnings.add(chat.id); }
  }

  private saveCardHistory(chat: SavedChat) {
    const json = JSON.stringify({ handoff:chat.handoff, cardTurns: chat.cardTurns, cardDispatches: chat.cardDispatches, pinnedCards: chat.pinnedCards, pinnedPdfs: chat.pinnedPdfs, pinnedObjects:chat.pinnedObjects });
    requireThat(Buffer.byteLength(json) <= 64 * 1024 * 1024, 'CODEX_STORAGE_UNAVAILABLE', '本段对话的来源记录已满，请新建对话。', 409);
    const hash = digest(Buffer.from(json));
    if (this.savedCardFiles.get(chat.id) !== hash) {
      this.writeJson(join(dirname(this.file), `card-context-${chat.id}.json`), json);
      this.savedCardFiles.set(chat.id, hash);
    }
    chat.hasCardHistory = true;
  }

  private save() {
    const index = this.chats.map(({ handoff, cardTurns, cardDispatches, pinnedCards, pinnedPdfs, pinnedObjects, ...entry }) => entry);
    this.writeJson(this.file, JSON.stringify(index));
    this.unsavedRejectionWarnings.clear();
    this.unsavedTerminalStatusConflicts.clear();
  }

  private saveModelRejection(chat: SavedChat, turnId: string, previousTurnId: string | null, status?: string) {
    chat.rejectedExpectedModel = this.running.get(chat.id)?.expectedModel ?? codexChatModel;
    chat.rejectedModelTurnId = turnId;
    chat.rejectedModelTurnStatus = status;
    chat.rejectedAfterTurnId = previousTurnId;
    delete chat.verifiedContinuationTurnId;
    delete chat.legacyContinuationCheckpoint;
    delete chat.legacyContinuationTurnId;
    try { this.save(); } catch {
      this.unsavedRejectionWarnings.set(chat.id, '拒绝回合的记录未保存。重启后可能重新显示本轮内容或丢失最新状态。');
    }
  }

  private matchLegacyContinuation(chat: SavedChat, thread: NativeThread, checkpoint: string) {
    if (!chat.rejectedModelTurnId || checkpoint !== chat.legacyContinuationCheckpoint) return false;
    const predecessor = thread.turns.findIndex(turn => turn.id === chat.rejectedAfterTurnId);
    const completed = (turn: Turn) => turn.status === 'completed' && turn.id !== chat.rejectedModelTurnId;
    // Prefer the first continuation after a known boundary. With only the old
    // flag, earlier completed turns could predate the rejection.
    const continuation = chat.rejectedAfterTurnId === null || predecessor >= 0
      ? thread.turns.slice(predecessor + 1).find(completed)
      : thread.turns.findLast(completed);
    if (continuation) {
      // A coexisting turn ID can attest to a different recording.
      if (chat.verifiedContinuationTurnId) chat.legacyContinuationTurnId = continuation.id;
      else chat.verifiedContinuationTurnId = continuation.id;
      delete chat.legacyContinuationCheckpoint;
      this.unsavedRejectionWarnings.set(chat.id, '续聊状态未保存。重启后可能重新显示拒绝提示。');
    }
    return true;
  }

  private findEntry(id: string, projectId?: string) {
    const chat = this.chats.find(candidate => !candidate.removed && candidate.id === id && candidate.projectId === projectId);
    requireThat(chat, 'CODEX_CONVERSATION_NOT_FOUND', '找不到这段见岔对话。', 404);
    return chat;
  }

  private loadCardHistory(chat: SavedChat) {
    if (chat.hasCardHistory && !this.savedCardFiles.has(chat.id)) {
      const path = join(dirname(this.file), `card-context-${chat.id}.json`);
      const bytes = readPrivateFile(path, size => size <= 64 * 1024 * 1024);
      requireThat((lstatSync(path).mode & 0o077) === 0, 'CODEX_STORAGE_UNAVAILABLE', '对话来源记录必须是私有文件。', 503);
      const record = z.object({ handoff:savedHandoff.optional(), pinnedObjects:z.array(canvasChip).max(128).optional(), pinnedPdfs:z.array(pdfChip).max(128).optional(), pinnedCards: z.array(cardChip).max(128).optional(), cardTurns: z.record(z.string(), cardTurn).optional(), cardDispatches: savedDispatches.optional() }).parse(JSON.parse(bytes.toString('utf8')));
      Object.assign(chat, record);
      this.savedCardFiles.set(chat.id, digest(bytes));
    }
  }

  private find(id: string, projectId?: string) {
    const chat = this.findEntry(id, projectId);
    this.loadCardHistory(chat);
    return chat;
  }

  private boundInferenceDirectory(chat: SavedChat): ProjectDirectory {
    if (!chat.projectId && !chat.external) return { path: this.cwd, identity: '' };
    const bound = chat.projectId ? this.host?.projectDirectory(chat.projectId)
      : chat.nativeCwd && inspectProjectDirectory(chat.nativeCwd);
    requireThat(bound, 'PROJECT_DIRECTORY_REQUIRED', '此项目尚未绑定工作目录。', 409);
    const actual = inspectProjectDirectory(bound.path);
    requireThat(actual.identity === bound.identity && actual.path === bound.path &&
      (chat.projectId || !chat.external || actual.identity === chat.directoryIdentity),
      'PROJECT_DIRECTORY_UNAVAILABLE', '找不到工作目录，请重新选择文件夹。', 409);
    return actual;
  }

  private hasWorkbenchContext(chat: SavedChat) {
    return !!(chat.pinnedCards?.length || chat.pinnedObjects?.length || chat.pinnedPdfs?.length ||
      this.pendingCards.get(chat.id)?.length || this.pendingObjects.get(chat.id)?.length);
  }

  private canUseNativeProjectPlan(chat: SavedChat) {
    return !!(this.host?.nativeProjectPlan && chat.projectId && !chat.external && !chat.handoff && !chat.qualifiedOpenAI &&
      !this.hasWorkbenchContext(chat) && !Object.keys(chat.cardTurns ?? {}).length && !chat.cardDispatches?.length &&
      (!chat.threadId || (chat.nativeProjectPlanThreadId === chat.threadId && chat.checkpoint)));
  }

  private inferenceDirectory(chat: SavedChat, nativeProjectPlan = false): ProjectDirectory {
    const actual = this.boundInferenceDirectory(chat);
    if (chat.threadId && chat.nativeProjectPlanThreadId === chat.threadId) {
      requireThat(chat.nativeProjectDirectoryIdentity, 'PROJECT_DIRECTORY_CHANGED',
        '这段原生对话缺少已核验的工作目录身份。可回看历史，或在当前项目新建对话。', 409);
      requireThat(actual.identity === chat.nativeProjectDirectoryIdentity, 'PROJECT_DIRECTORY_CHANGED',
        '当前工作目录与原生对话的原工作文件夹不同。请重新选择原工作文件夹，或在当前目录新建对话。', 409);
    }
    if (nativeProjectPlan || (!chat.projectId && !chat.external)) return actual;
    requireThat(this.host?.allowSyntheticDirectory?.(actual), 'CODEX_PROJECT_CONTEXT_BLOCKED',
      '项目工作目录可能包含材料。完成外传资格核验前，暂时无法从该目录启动或恢复 Codex。', 403);
    return actual;
  }

  private requireCurrentDirectory(chat: SavedChat, expected: ProjectDirectory, nativeProjectPlan = false) {
    const current = this.inferenceDirectory(chat, nativeProjectPlan);
    requireThat(current.path === expected.path && current.identity === expected.identity,
      'PROJECT_DIRECTORY_CHANGED', '工作目录已更换，请重新发起本轮或终端接续。', 409);
  }

  private nativeProjectScope(directory: ProjectDirectory) {
    const projectRoots = this.host?.protectedProjectRoots;
    requireThat(projectRoots, 'CODEX_PROJECT_CONTEXT_BLOCKED', '当前宿主无法隔离 Codex 对项目材料的访问。', 403);
    return nativeProjectPlanProfile(dirname(dirname(this.file)), directory.path, projectRoots());
  }

  private requireNativeProjectScope(connection: CodexConnection, directory: ProjectDirectory) {
    const scope = connection.projectPlanScope;
    const current = this.nativeProjectScope(directory);
    requireThat(scope?.cwd === current.cwd && isDeepStrictEqual(scope.denied, current.denied) &&
      isDeepStrictEqual(scope.projectPaths, current.projectPaths), 'CODEX_PROJECT_SCOPE_CHANGED',
      '项目文件夹的访问范围已变化，请重新发送。', 409);
  }

  private async inferenceConnection(chat: SavedChat, directory: ProjectDirectory, model: ChatModel, nativeProjectPlan: boolean,
    onEvent?: TerminalNotify, onClose?: () => void, cardTools?: CardToolAccess) {
    const cwd = directory.path;
    if (nativeProjectPlan) {
      this.requireCurrentDirectory(chat, directory, true);
      const profile = this.nativeProjectScope(directory);
      let connection = this.connect(undefined, undefined, cwd, undefined, profile.args);
      try {
        const readConfig = async () => {
          await connection.initialize(this.version);
          return connection.call('config/read', { cwd, includeLayers: false });
        };
        let config = await readConfig();
        const overrides = nativeProjectIntegrationOverrides(config);
        if (overrides.length) {
          // Discover effective names without opening a thread. The execution
          // connection starts with each inherited integration disabled.
          await connection.close();
          this.requireCurrentDirectory(chat, directory, true);
          connection = this.connect(undefined, undefined, cwd, undefined, [...profile.args, ...overrides]);
          config = await readConfig();
          requireThat(nativeProjectIntegrationOverrides(config).length === 0, 'CODEX_PROJECT_CONTEXT_BLOCKED',
            '本轮 Codex 仍有启用的插件或 MCP，本轮未发送。', 403);
        }
        requireThat(restrictedProjectProfile(config, profile.denied, profile.id, true), 'CODEX_PROJECT_CONTEXT_BLOCKED',
          '无法核验本轮 Codex 的项目只读权限。', 403);
        connection.requiredProfile = profile.id;
        connection.projectPlanScope = profile;
        connection.observe(onEvent ?? (() => {}), onClose ?? (() => {}));
        return connection;
      } catch (error) {
        await connection.close();
        throw error;
      }
    }
    let connection = this.connect(undefined, undefined, cwd, undefined, undefined, cardTools);
    try {
      await connection.initialize(this.version);
      if (this.host?.protectedProjectRoots && !this.host.allowSyntheticTools?.(cwd, model)) {
        const dataRoot = realpathSync(dirname(dirname(this.file)));
        const projects = this.host.protectedProjectRoots().filter(root => root !== cwd || cwd === this.cwd);
        const readConfig = () => connection.call('config/read', { cwd, includeLayers: false });
        const config = await readConfig().catch(() => null);
        const protectedPaths = [dataRoot, ...projects];
        const profile = restrictedProjectProfile(config, protectedPaths);
        if (profile) {
          connection.requiredProfile = profile.id;
          connection.deniedRoots = profile.denied;
        } else {
          // Probe the installed permissions before deriving anything. An empty
          // ephemeral thread has no input, creates no recording and sends no turn.
          this.requireCurrentDirectory(chat, directory);
          const stock = !chat.threadId || chat.derivedReadOnly
            ? await connection.call('thread/start', { cwd, model, ephemeral: true }).catch(() => null) : null;
          const stockReadOnly = z.object({ cwd: z.literal(cwd), model: z.literal(model), runtimeWorkspaceRoots: z.tuple([z.literal(cwd)]),
            approvalPolicy: z.literal('on-request'), approvalsReviewer: z.literal('user'),
            sandbox: z.strictObject({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
            activePermissionProfile: z.strictObject({ id: z.literal(':read-only'), extends: z.null() }) }).safeParse(stock);
          await connection.close();
          if (stockReadOnly.success) {
            const derived = 'forkwise-private-chat';
            const denied = new Set([...protectedPaths, '/Users', '/Volumes', '/private/tmp', '/private/var/folders']);
            const entries = ['":minimal" = "read"', '":workspace_roots" = "read"',
              ...[...denied].map(path => JSON.stringify(path) + ' = "deny"')];
            const args = ['-c', `permissions.${derived}={ filesystem = { ${entries.join(', ')} } }`, '-c', `default_permissions=${JSON.stringify(derived)}`];
            connection = this.connect(undefined, undefined, cwd, undefined, args, cardTools);
            await connection.initialize(this.version);
            const effective = restrictedProjectProfile(await readConfig(), protectedPaths, derived);
            requireThat(effective?.id === derived,
              'CODEX_PROJECT_CONTEXT_BLOCKED', '无法核验本轮派生的只读权限。', 403);
            connection.requiredProfile = derived;
            connection.derivedProfile = derived;
            connection.deniedRoots = effective.denied;
          } else {
            connection = this.connect(undefined, undefined, cwd, projectReadBarrier(dataRoot, cwd, projects), undefined, cardTools);
            await connection.initialize(this.version);
          }
        }
      }
      connection.observe(onEvent ?? (() => {}), onClose ?? (() => {}));
      return connection;
    } catch (error) {
      await connection.close();
      throw error;
    }
  }

  private summary({ id, threadId, model, projectId, nativeCwd, lastExecutionCwd, external, qualifiedOpenAI }: SavedChat) {
    return { id, threadId, model, ...(projectId ? { projectId } : {}), ...(external ? { external } : {}),
      ...(qualifiedOpenAI ? { qualifiedOpenAI } : {}),
      ...(this.publicVerifications && threadId && (!external || projectId) && !qualifiedOpenAI && { publicVerification: true as const }),
      ...(projectId || external ? { nativeCwd: lastExecutionCwd ?? nativeCwd } : {}) };
  }

  private publicVerificationScope(id: string, projectId?: string) {
    const chat = this.findEntry(id, projectId);
    requireThat(this.publicVerifications && chat.threadId && !chat.qualifiedOpenAI && (!chat.external || chat.projectId),
      'PUBLIC_VERIFICATION_UNAVAILABLE', '请打开已有本机 Codex 记录的对话。外部会话需先核验并归入项目。', 409);
    return { chat, service: this.publicVerifications, scope: { conversationId: id, projectId,
      threadId: chat.threadId, inheritedThreadId: chat.toolInputOriginThreadId } };
  }

  private publicVerificationDirectory(chat: SavedChat) {
    const lease = this.terminals.get(chat.id);
    requireThat(!this.closing && !this.running.has(chat.id) && !chat.nativeProjectDispatch &&
      (!lease || lease.state === 'offered' || lease.state === 'expired'),
      'PUBLIC_VERIFICATION_UNAVAILABLE', '请先核对当前 Codex 回合或结束终端接续。', 409);
    const directory = this.boundInferenceDirectory(chat);
    requireThat(!chat.nativeProjectDirectoryIdentity || chat.nativeProjectDirectoryIdentity === directory.identity,
      'PROJECT_DIRECTORY_CHANGED', '当前项目的工作目录与这段原生对话不一致。', 409);
    requireThat(!chat.external || (directory.identity === chat.directoryIdentity && directory.path === chat.nativeCwd),
      'PROJECT_DIRECTORY_CHANGED', '当前项目的工作目录与已核验的外部会话不一致。', 409);
    return directory.identity;
  }

  async preparePublicVerification(id: string, projectId: string | undefined, query: VerificationQuery, authorize: () => void) {
    const { chat, service, scope } = this.publicVerificationScope(id, projectId);
    const directoryIdentity = this.publicVerificationDirectory(chat);
    let anchorMessageId: string | undefined;
    const detail = await this.get(id, projectId, messageId => { anchorMessageId = messageId; });
    authorize();
    requireThat(this.findEntry(id, projectId) === chat && detail.threadId === scope.threadId && chat.threadId === scope.threadId &&
      !detail.busy && !detail.nativeTurnUnconfirmed && directoryIdentity === this.publicVerificationDirectory(chat),
      'PUBLIC_VERIFICATION_UNAVAILABLE', '当前原生对话未确认，请重新读取后预览。', 409);
    return service.prepare({ ...scope, directoryIdentity, turnId: detail.nativeTurn?.id, anchorMessageId }, query);
  }

  listPublicVerifications(id: string, projectId?: string) {
    const { service, scope } = this.publicVerificationScope(id, projectId);
    return service.list(scope);
  }

  decidePublicVerification(id: string, projectId: string | undefined, receiptId: string, decision: z.infer<typeof publicVerificationDecision>) {
    const { chat, service, scope } = this.publicVerificationScope(id, projectId);
    return service.decide(scope, receiptId, decision, () => this.publicVerificationDirectory(chat));
  }

  readPublicVerificationSource(id: string, projectId: string | undefined, receiptId: string) {
    const { service, scope } = this.publicVerificationScope(id, projectId);
    return service.readSource(scope, receiptId);
  }

  private detail(chat: SavedChat, messages: Message[], busy: boolean, model = chat.model,
    rejection?: string, turn?: Turn, readbackErrors: DetailErrorPart[] = [],
    matchesHistory?: (part: TerminalErrorPart) => boolean, permissionUnverified = false) {
    let resumeCommand: string | undefined;
    if (chat.threadId && !busy && !chat.projectId) {
      const environment = codexStorageEnvironment.flatMap(name => {
        const value = process.env[name];
        return value ? [`${name}=${terminalQuote(value)}`] : [];
      });
      resumeCommand = [...environment, 'codex', '--no-daemon', ...codexModelArgs, 'resume', '--model', chatModelName.safeParse(chat.model).data ?? codexChatModel, '-C',
        terminalQuote(chat.nativeCwd ?? this.cwd), terminalQuote(chat.threadId)].join(' ');
    }
    const failure = this.errors.get(chat.id);
    const dispatch = chat.nativeProjectDispatch;
    const receipt = chat.nativeProjectReceipt;
    const pendingOpening = dispatch?.phase === 'opening' && !this.running.has(chat.id);
    const nativeDispatch = dispatch ? { requestId: dispatch.clientId,
      status: chat.unverifiedResult || permissionUnverified ? 'blocked' as const : 'checking' as const,
      ...(pendingOpening && { phase: 'opening' as const }), ...(dispatch.turnId && { turnId: dispatch.turnId }) }
      : receipt && { requestId: receipt.requestId, status: receipt.status,
        ...(receipt.status !== 'not-sent' && { turnId: receipt.turnId }) };
    const pendingDispatch = dispatch && !this.running.has(chat.id) && !chat.unverifiedResult && !permissionUnverified;
    const restoredFailure = !failure?.terminal && !dispatch && !busy && receipt?.status === 'failed' && receipt.turnId === turn?.id
      ? { turnId: receipt.turnId, status: receipt.status, message: nativeFailureMessage(receipt.failureReason) } : undefined;
    const parts = rejection !== undefined ? [rejection] :
      [failure?.terminal ?? restoredFailure, failure?.message ?? (!dispatch && !busy && receipt?.status === 'not-sent' ? receipt.message : undefined),
        failure?.unconfirmedTurn?.message, pendingDispatch ? pendingOpening ? '本轮未发送，历史未核验，暂不能续聊。' : nativeDispatchUnknownMessage : undefined,
        ...readbackErrors]
        .filter(part => part !== undefined);
    const warning = this.unsavedRejectionWarnings.get(chat.id);
    if (warning) parts.push(warning);
    if (this.unsavedTerminalStatusConflicts.has(chat.id)) parts.push('终态冲突未能保存。');
    const nativeTurn = nativeTurnReceipt.safeParse(turn).data;
    const confirmed = (part: DetailErrorPart): part is TerminalErrorPart =>
      typeof part !== 'string' && (matchesHistory?.(part) ?? (!busy && nativeTurn?.id === part.turnId && nativeTurn.status === part.status));
    const terminalParts = parts.filter(confirmed);
    const terminalError = terminalParts.find(part => part.turnId === nativeTurn?.id) ?? terminalParts[0];
    const text = (part: DetailErrorPart) => typeof part === 'string' ? part : part.message;
    const error = parts.length ? parts.map(text).join('') : undefined;
    const presentationParts: ChatErrorPresentation['parts'] = [];
    if (terminalError) {
      for (const part of parts) {
        const kind = terminalParts.some(terminal => terminal === part) ? 'terminal' : 'independent';
        const previous = presentationParts.at(-1);
        if (previous?.kind === kind) previous.text += text(part);
        else presentationParts.push({ kind, text: text(part) });
      }
    }
    const errorPresentation: ChatErrorPresentation | undefined = terminalError && {
      terminal: { turnId: terminalError.turnId, status: terminalError.status,
        ...(terminalError.announcement && { announcement: terminalError.announcement }) },
      parts: presentationParts,
    };
    const approvalWarning = this.approvalStorageWarnings.has(chat.id) ? '部分审批回执未能保存或读取。' : undefined;
    const toolActivityWarning = this.toolActivityStorageWarnings.has(chat.id) ? '部分工具活动未能保存或读取。' : undefined;
    return { ...this.summary(chat), ...(chat.handoff ? {handoff:{sourceProjectId:chat.handoff.sourceProjectId,text:chat.handoff.text,grants:chat.handoff.grants}} : {}), ...(chat.projectId ? { pendingCards: this.pendingCards.get(chat.id) ?? [], pendingObjects:this.pendingObjects.get(chat.id) ?? [] } : {}), model, messages, busy, resumeCommand, error, approvalWarning,
      ...(errorPresentation && { errorPresentation }), ...(toolActivityWarning && { toolActivityWarning }), nativeTurn, ...(nativeDispatch && { nativeDispatch }),
      ...(this.canUseNativeProjectPlan(chat) || dispatch ? { nativeProject: true as const } : {}),
      draftFailureTurnId: failure?.draftFailureTurnId };
  }

  private runningDetail(chat: SavedChat, active: RunningChat, previewRevision = active.streaming?.revision) {
    const messages = active.question && !active.rejectedModelTurnId
      ? [...active.messages, displayCardContext(active.question, active.cardRecord), ...(active.controls?.approvalCards().map(card => {
        const message = approvalMessage(card);
        const nativeOrder = active.nativeOrder.get(nativeOrderKey(card.turnId, 'approval', message.id));
        return { ...message, ...(nativeOrder !== undefined && { nativeOrder }) };
      }) ?? [])]
      : active.messages;
    const rejection = active.rejectedModelTurnId
      ? rejectedModelMessage(active.rejectedModelTurnId === chat.rejectedModelTurnId ? chat.rejectedModelTurnStatus : undefined, active.expectedModel)
      : undefined;
    const characters = !active.completedTurn && !active.streaming?.ended && !rejection ? active.streaming?.receivedCharacters : 0;
    const turn = active.streaming && { id: active.streaming.turnId, status: active.completedTurn?.status ?? 'inProgress' };
    const writer = active.streaming?.writer;
    const threadId = chat.threadId;
    const plan = active.nativeProjectPlan;
    const verifying = !rejection && !active.streaming?.ended && turn?.status === 'inProgress' &&
      !active.unconfirmedStart && threadId && writer?.canWitnessNativeProjectThread(threadId);
    if (verifying && plan?.approvalPolicy && plan.ownedStart && plan.path && writer?.projectPlanScope &&
        !active.nativeProjectPermissions && !active.nativeProjectPermissionsMismatch) {
      try {
        const proof = readNativeProjectTurnPermission(recording({ path: plan.path }), plan.ownedStart, turn.id,
          active.expectedModel, writer.projectPlanScope, plan.approvalPolicy);
        if (proof === 'verified') active.nativeProjectPermissions = { profile: 'project-read-only', cwd: plan.cwd,
          approvalPolicy: plan.approvalPolicy, threadId, turnId: turn.id };
        if (proof === 'mismatch') active.nativeProjectPermissionsMismatch = true;
      } catch { /* Codex can still be writing the first complete context record. */ }
    }
    return { ...this.detail(chat, messages, true, chat.model, rejection, turn), ...active.controls?.detail(),
      ...(verifying && active.nativeProjectPermissions && { nativeProjectPermissions: active.nativeProjectPermissions }),
      ...(verifying && active.nativeProjectPermissionsMismatch && { nativeProjectPermissionsMismatch: true as const }),
      ...((active.unconfirmedStart || active.streaming?.ended || active.completedTurn) && { nativeTurnUnconfirmed: true as const }),
      ...(active.controls?.hasPendingApproval() ? { pendingApproval: true } : {}),
      ...(characters ? { receivedCharacters: characters } : {}),
      ...(active.rejectedModelTurnId ? { rejectedTurnId: active.rejectedModelTurnId } : {}),
      ...(chat.projectId && previewRevision !== undefined ? { nativePreviewRevision: previewRevision } : {}) };
  }

  list(projectId?: string) {
    return this.chats.filter(chat => !chat.removed && chat.projectId === projectId).map(chat => {
      const pendingApproval = this.running.get(chat.id)?.controls?.hasPendingApproval();
      return { ...this.summary(chat), ...(pendingApproval ? { pendingApproval: true } : {}) };
    });
  }

  create(projectId?: string) {
    if (projectId) requireThat(this.host?.projectDirectory(projectId), 'PROJECT_DIRECTORY_REQUIRED', '此项目尚未绑定工作目录。', 409);
    const chat = { ...(projectId ? { projectId } : {}), id: randomUUID(), threadId: null, model: null, checkpoint: null };
    this.chats.unshift(chat);
    try { this.save(); } catch (error) { this.chats.shift(); throw error; }
    return this.summary(chat);
  }

  get qualifiedOpenAIAvailable() { return !!this.host?.openAIChat; }

  private requireQualifiedDraft(chat: SavedChat, reader: CardReader) {
    const provider = this.host?.openAIChat;
    requireThat(provider && !this.closing, 'CODEX_OPENAI_NOT_QUALIFIED', '本工作台尚未启用经核验的 OpenAI API 项目。', 403);
    requireThat(!chat.qualifiedOpenAI && chat.projectId === reader.projectId && !chat.threadId && !chat.external &&
      !chat.handoff && !this.running.has(chat.id) && !this.terminals.has(chat.id) && !this.qualifiedRunning.has(chat.id) &&
      !chat.pinnedCards?.length && !chat.pinnedObjects?.length && !chat.pinnedPdfs?.length &&
      !this.pendingCards.get(chat.id)?.length && !this.pendingObjects.get(chat.id)?.length,
      'CODEX_OPENAI_FRESH_CHAT_REQUIRED', '请在当前项目新建空对话，并仅选择本轮要发送的一段正文。', 409);
    reader.validate();
    return provider;
  }

  qualifiedPreview(id: string, reader: CardReader, cardId: string, question: string) {
    const chat = this.find(id, reader.projectId);
    const provider = this.requireQualifiedDraft(chat, reader);
    this.boundInferenceDirectory(chat);
    const paragraphs = reader.paragraphs(cardId);
    requireThat(paragraphs.length, 'CODEX_OPENAI_PARAGRAPH_REQUIRED', '选中的卡片没有可以单独发送的纯文字段落。', 409);
    const choices = new Map<string, Pick<QualifiedParagraph, 'source' | 'sha256'>>();
    const offered = paragraphs.map(({ source, text, sha256 }) => {
      const grant = randomUUID();
      choices.set(grant, { source, sha256 });
      return { grant, text };
    });
    this.qualifiedOffers.set(id, { questionHash: hashText(question), expires: Date.now() + 10 * 60_000, choices });
    return { ...provider.disclosure, card: paragraphs[0]!.source, paragraphs: offered };
  }

  private qualifiedDetail(chat: SavedChat) {
    const active = this.qualifiedRunning.get(chat.id);
    const busy = !!active;
    let exchange: QualifiedExchange | undefined;
    try {
      const path = join(dirname(this.file), `openai-once-${chat.id}.json`);
      const bytes = readPrivateFile(path, size => size <= 1024 * 1024);
      requireThat((lstatSync(path).mode & 0o077) === 0, 'CODEX_STORAGE_UNAVAILABLE', '对话记录必须是私有文件。', 503);
      exchange = qualifiedExchange.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const messages: (Message & { attached?: z.infer<typeof cardChip>[]; sources?: z.infer<typeof qualifiedSource>[] })[] = [];
    if (exchange) {
      messages.push({ ...exchange.question, role: 'user', attached: [exchange.source] });
      if (exchange.result) messages.push({ id: exchange.result.messageId, role: 'assistant', text: exchange.result.text,
        ...(exchange.result.cited ? { sources: [exchange.source] } : {}) });
    }
    const result = exchange?.result;
    return { ...this.detail(chat, messages, busy, chat.model, !busy && !result ? qualifiedUnverified : undefined), messages,
      ...(active?.turnId ? { activeTurnId: active.turnId, interrupting: active.controller.signal.aborted } : {}),
      ...(result ? { qualifiedReceipt: { ...result.receipt, turnId: result.turnId, cited: result.cited } } : {}),
      ...(exchange?.attempt ? { qualifiedAttempt: exchange.attempt } : {}) };
  }

  sendQualified(id: string, reader: CardReader, question: string, grant: string) {
    const chat = this.find(id, reader.projectId);
    const provider = this.requireQualifiedDraft(chat, reader);
    const offer = this.qualifiedOffers.get(id);
    const choice = offer?.choices.get(grant);
    requireThat(offer && choice && offer.expires > Date.now() && offer.questionHash === hashText(question),
      'CODEX_OPENAI_GRANT_REQUIRED', '请重新核对并确认本轮要发送的问题和段落。', 403);
    const directory = this.boundInferenceDirectory(chat);
    const authorize = () => {
      reader.validate();
      const current = this.boundInferenceDirectory(chat);
      requireThat(current.path === directory.path && current.identity === directory.identity,
        'PROJECT_DIRECTORY_CHANGED', '工作目录已更换，请重新发起本轮。', 409);
      const paragraph = reader.paragraphs(choice.source.cardId).find(({ source }) => source.blockId === choice.source.blockId &&
        source.start === choice.source.start && source.end === choice.source.end);
      requireThat(paragraph?.source.version === choice.source.version && paragraph.sha256 === choice.sha256,
        'CODEX_OPENAI_GRANT_CHANGED', '选中的正文已变化，请重新核对要发送的段落。', 409);
      return paragraph;
    };
    const paragraph = authorize();
    const path = join(dirname(this.file), `openai-once-${id}.json`);
    const exchange: QualifiedExchange = { question: { id: randomUUID(), text: question }, source: paragraph.source, sha256: paragraph.sha256,
      authorizedAt: new Date().toISOString(), qualification: provider.qualification };
    this.writeJson(path, JSON.stringify(exchange));
    chat.qualifiedOpenAI = true;
    try { this.save(); } catch (error) {
      delete chat.qualifiedOpenAI;
      unlinkSync(path);
      throw error;
    }
    // Persist the one-turn lock before either a native thread or an outbound request exists.
    this.qualifiedOffers.delete(id);
    const controller = new AbortController();
    const marker = `⟦引文:${randomUUID()}⟧`;
    const done = provider.run({ cwd: directory.path, protectedPaths: [dirname(dirname(this.file)), ...(this.host?.protectedProjectRoots?.() ?? [])],
      version: this.version, question, paragraph: paragraph.text, marker, signal: controller.signal, authorize,
      started: threadId => {
        requireThat(!this.chats.some(other => other.threadId === threadId), 'CODEX_THREAD_NOT_NEW', 'Codex 未返回独立的空会话，本轮未发送。', 503);
        chat.threadId = threadId;
        chat.nativeCwd = directory.path;
        chat.model = codexChatModel;
        this.save();
      },
      turnStarted: turnId => { this.qualifiedRunning.get(id)!.turnId = turnId; },
      received: attempt => {
        exchange.attempt = attempt;
        this.writeJson(path, JSON.stringify(exchange));
      },
    }).then(({ text, ...result }) => {
      const answer = text.replaceAll(marker, '').trim();
      if (answer) this.writeJson(path, JSON.stringify({ ...exchange, result: { ...result, text: answer, cited: text.includes(marker) } }));
    }).catch(() => {}).finally(() => { this.qualifiedRunning.delete(id); });
    this.qualifiedRunning.set(id, { controller, done });
    return this.qualifiedDetail(chat);
  }

  async handoff(id:string,projectId:string,request:z.infer<typeof handoffRequest>,authorize:()=>void) {
    authorize();
    const {requestId,targetProjectId,answerRef,paragraph} = request;
    requireThat(projectId !== targetProjectId && this.host?.projectDirectory(targetProjectId),'HANDOFF_TARGET_REQUIRED','请选择另一个已绑定工作目录的项目。',409);
    const previous = () => {
      if (!this.chats.some(row=>row.id === requestId)) return;
      const chat = this.find(requestId,targetProjectId);
      requireThat(chat.handoff?.sourceConversationId === id && chat.handoff.sourceProjectId === projectId &&
        isDeepStrictEqual(chat.handoff.answerRef,answerRef) && chat.handoff.paragraph === paragraph,
        'IDEMPOTENCY_MISMATCH','交接编号已用于另一结论。',409);
      return this.summary(chat);
    };
    const existing = previous();
    if (existing) return existing;
    const {text} = await this.candidate(id,projectId,answerRef,paragraph);
    authorize();
    this.find(id,projectId);
    const concurrent = previous();
    if (concurrent) return concurrent;
    const chat:SavedChat = {id:requestId,projectId:targetProjectId,threadId:null,model:null,checkpoint:null,
      handoff:{sourceProjectId:projectId,sourceConversationId:id,answerRef,paragraph,text,grants:[]}};
    const path = join(dirname(this.file),'card-context-'+chat.id+'.json');
    requireThat(!lstatSync(path,{throwIfNoEntry:false}),'IDEMPOTENCY_MISMATCH','该交接编号已被占用。',409);
    this.saveCardHistory(chat);
    try { this.replaceEntry(undefined,chat); } catch (error) {
      this.savedCardFiles.delete(chat.id);
      unlinkSync(path);
      throw error;
    }
    return this.summary(chat);
  }

  sourceReader(id:string,projectId:string,sourceProjectId:string,kind:'card'|'pdf',objectId:string,cards:CardReader) {
    const chat = this.find(id,projectId);
    requireHandoffAccess(chat.handoff,sourceProjectId,kind,objectId);
    const source = cards.forProject(sourceProjectId);
    source.validate();
    return source;
  }

  materialAccess(id:string,projectId:string,change:z.infer<typeof handoffAccess>,cards:CardReader) {
    const chat = this.find(id,projectId), handoff = chat.handoff;
    requireThat(handoff && cards.projectId === projectId,'HANDOFF_REQUIRED','请选择接收交接说明的对话。',409);
    cards.validate();
    if (change.allow) {
      const source = cards.forProject(handoff.sourceProjectId);
      source.validate();
      if (change.kind === 'card') source.read(change.id,'title');
      else requireThat(source.pdfMetadata(change.id),'PDF_NOT_AVAILABLE','原项目中找不到此 PDF。',404);
    }
    const previous = handoff.grants;
    handoff.grants = previous.filter(row=>row.kind !== change.kind || row.id !== change.id);
    if (change.allow) handoff.grants.push({kind:change.kind,id:change.id});
    try { this.saveCardHistory(chat); } catch (error) { handoff.grants = previous; throw error; }
    return {sourceProjectId:handoff.sourceProjectId,text:handoff.text,grants:handoff.grants};
  }

  private replaceEntry(previous: SavedChat | undefined, next?: SavedChat) {
    const index = previous ? this.chats.indexOf(previous) : 0;
    this.chats.splice(index, previous ? 1 : 0, ...(next ? [next] : []));
    try { this.save(); } catch (error) {
      this.chats.splice(index, next ? 1 : 0, ...(previous ? [previous] : []));
      throw error;
    }
  }

  async externalSessions(projectId?: string, cursor?: string) {
    const connection = this.connect();
    try {
      await connection.initialize(this.version);
      const result = z.object({ data: z.array(externalThread), nextCursor: z.string().nullish() }).parse(
        await connection.call('thread/list', { ...externalListParams, limit: 40, ...(cursor ? { cursor } : {}) }));
      const sessions = new Map<string, { threadId: string; cwd: string }>();
      // App-origin threads do not appear in Codex's CLI list. Their removed local
      // entries still identify the original thread and its owning project.
      if (!cursor) for (const chat of this.chats) {
        if (chat.removed && !chat.external && chat.threadId && (!chat.projectId || chat.projectId === projectId))
          sessions.set(chat.threadId, { threadId: chat.threadId, cwd: chat.nativeCwd ?? this.cwd });
      }
      for (const row of result.data) {
        const known = this.chats.find(chat => chat.threadId === row.id);
        if (row.source === 'cli' && (!known || (known.removed && (!known.projectId || known.projectId === projectId))))
          sessions.set(row.id, { threadId: row.id, cwd: row.cwd });
      }
      return { sessions: [...sessions.values()], nextCursor: result.nextCursor ?? null };
    } finally { await connection.close(); }
  }

  private async externalMetadata(threadId: string, requireCandidate = false) {
    const connection = this.connect();
    try {
      await connection.initialize(this.version);
      if (requireCandidate) {
        const page = z.object({ data: z.array(externalThread) }).safeParse(await connection.call('thread/list', {
          ...externalListParams, includedThreadIds: [threadId], limit: 1,
        }));
        requireThat(page.success && page.data.data.some(row => row.id === threadId && row.source === 'cli'),
          'CODEX_THREAD_UNAVAILABLE', '当前原生会话列表中没有所选终端会话。', 404);
      }
      const result = z.object({ thread: externalThread }).safeParse(await connection.call('thread/read', { threadId, includeTurns: false }));
      requireThat(result.success && result.data.thread.id === threadId, 'CODEX_THREAD_UNAVAILABLE', '无法确认所选原生会话。', 404);
      return result.data.thread;
    } finally { await connection.close(); }
  }

  async openExternal(threadId: string, projectId?: string) {
    const known = this.chats.find(chat => chat.threadId === threadId);
    requireThat(!known?.projectId || known.projectId === projectId, 'CODEX_CONVERSATION_NOT_FOUND', '该项目范围内没有此会话。', 404);
    if (known?.qualifiedOpenAI) {
      if (!known.removed) return this.summary(known);
      const { removed, ...restored } = known;
      this.replaceEntry(known, restored);
      return this.summary(restored);
    }
    const metadata = await this.externalMetadata(threadId, !known || !!known.external);
    const previous = this.chats.find(chat => chat.threadId === threadId);
    if (previous) {
      requireThat(!previous.projectId || previous.projectId === projectId, 'CODEX_CONVERSATION_NOT_FOUND', '该项目范围内没有此会话。', 404);
      if (!previous.removed) return this.summary(previous);
      const { removed, ...restored } = previous;
      this.replaceEntry(previous, restored);
      return this.summary(restored);
    }
    requireThat(metadata.source === 'cli', 'CODEX_EXTERNAL_SOURCE_REQUIRED', '请选择由 Codex 终端创建的会话。', 400);
    let directoryIdentity: string | undefined;
    try { directoryIdentity = inspectProjectDirectory(metadata.cwd).identity; } catch { /* A missing directory still permits reading local history. */ }
    const chat: SavedChat = { id: randomUUID(), threadId, model: metadata.model ?? null, checkpoint: null,
      nativeCwd: metadata.cwd, external: true, ...(directoryIdentity ? { directoryIdentity } : {}) };
    this.replaceEntry(undefined, chat);
    return this.summary(chat);
  }

  async assign(id: string, projectId: string) {
    const chat = this.find(id);
    requireThat(chat.threadId, 'CODEX_THREAD_UNAVAILABLE', '请先打开一段原生会话。', 409);
    const metadata = await this.externalMetadata(chat.threadId);
    requireThat(this.find(id) === chat, 'CODEX_CONVERSATION_NOT_FOUND', '该会话的归属已改变。', 409);
    const bound = this.host?.projectDirectory(projectId);
    requireThat(bound, 'PROJECT_DIRECTORY_REQUIRED', '此项目尚未绑定工作目录。', 409);
    const actual = inspectProjectDirectory(metadata.cwd);
    requireThat(actual.path === bound.path && actual.identity === bound.identity &&
      (!chat.external || chat.directoryIdentity === actual.identity), 'CODEX_CWD_MISMATCH', '工作目录不匹配，对话仍在无项目列表。', 409);
    const lease = this.terminals.get(id);
    requireThat(!this.running.has(id) && (!lease || lease.state === 'offered' || lease.state === 'expired'), 'CODEX_TURN_ACTIVE', '请先结束当前回合或终端接续。', 409);
    requireThat(!this.publicVerifications?.isRunning(id), 'PUBLIC_VERIFICATION_ACTIVE', '请等当前公开查证结束。', 409);
    const assigned = { ...chat, projectId, nativeCwd: metadata.cwd, toolInputOriginThreadId: chat.threadId };
    this.replaceEntry(chat, assigned);
    this.publicVerifications?.expirePreviews(id);
    if (lease) { this.terminals.delete(id); await lease.close(); }
    return this.summary(assigned);
  }

  changeCards(id: string, projectId: string, change: z.infer<typeof changeContext>, reader: CardReader) {
    const chat = this.find(id, projectId);
    requireThat(!chat.qualifiedOpenAI, 'CODEX_OPENAI_READ_ONLY', qualifiedReadOnly, 403);
    requireThat(!this.running.has(id), 'CODEX_TURN_ACTIVE', '请在本轮结束后调整本次提问。', 409);
    if ('addImages' in change || 'pinImages' in change || 'addObject' in change || 'pinObject' in change || 'removeObject' in change || 'unpinObject' in change) {
      const fixed = 'pinObject' in change || 'unpinObject' in change || 'pinImages' in change;
      const saved = fixed ? chat.pinnedObjects : this.pendingObjects.get(id);
      const objects = new Map((saved ?? []).map(row=>[row.kind+':'+row.id,row]));
      const savedCards = fixed ? chat.pinnedCards : this.pendingCards.get(id);
      let combinedCards:typeof savedCards;
      if ('addImages' in change || 'pinImages' in change) {
        const ids = 'addImages' in change ? change.addImages : change.pinImages;
        const chips = reader.imageChips(ids);
        requireThat(chips.length === new Set(ids).size,'CANVAS_IMAGE_UNAVAILABLE','图片已删除或不属于当前项目。',404);
        for (const chip of chips) objects.set(chip.kind+':'+chip.id,chip);
        if (change.cards?.length) {
          const merged = new Map((savedCards ?? []).map(card=>[card.cardId,card]));
          for (const id of change.cards) {
            const {cardId,title,reference} = reader.read(id,'title');
            merged.set(id,{cardId,title,reference});
          }
          requireThat(merged.size <= 128,'CONTEXT_TOO_LARGE','最多包含 128 张卡片。',400);
          combinedCards = [...merged.values()];
        }
      } else if ('pinObject' in change || 'addObject' in change) {
        const target = 'pinObject' in change ? change.pinObject : change.addObject;
        const current = reader.selection(target,false);
        requireThat(current,'CANVAS_SELECTION_UNAVAILABLE','选中的画布对象已删除或不属于当前项目。',404);
        objects.set(target.kind+':'+target.id,{...target,title:current.title});
      } else {
        const target = 'unpinObject' in change ? change.unpinObject : change.removeObject;
        objects.delete(target.kind+':'+target.id);
      }
      requireThat(objects.size <= 128,'CONTEXT_TOO_LARGE','选区最多包含 128 个对象。',400);
      if (fixed) {
        const hadHistory = chat.hasCardHistory;
        chat.pinnedObjects = [...objects.values()];
        if (combinedCards) chat.pinnedCards = combinedCards;
        try { this.saveCardHistory(chat); if (!hadHistory) this.save(); }
        catch (error) { chat.pinnedCards = savedCards; chat.pinnedObjects = saved; chat.hasCardHistory = hadHistory; throw error; }
      } else {
        if (combinedCards) this.pendingCards.set(id,combinedCards);
        if (objects.size) this.pendingObjects.set(id,[...objects.values()]);
        else this.pendingObjects.delete(id);
      }
      return this.context(id,projectId,reader);
    }
    if ('pinPdf' in change || 'unpinPdf' in change) {
      const saved = chat.pinnedPdfs, hadHistory = chat.hasCardHistory;
      const items = new Map((saved ?? []).map(pdf=>[pdf.assetId,pdf]));
      if ('pinPdf' in change) {
        const pdf = reader.pdfMetadata(change.pinPdf);
        requireThat(pdf,'PDF_NOT_FOUND','找不到本项目已导入的 PDF 原件。',404);
        items.set(pdf.assetId,pdf);
      } else items.delete(change.unpinPdf);
      requireThat(items.size <= 128,'CONTEXT_TOO_LARGE','每段对话最多固定 128 份 PDF。',400);
      chat.pinnedPdfs = [...items.values()];
      try { this.saveCardHistory(chat); if (!hadHistory) this.save(); }
      catch (error) { chat.pinnedPdfs = saved; chat.hasCardHistory = hadHistory; throw error; }
      return this.context(id,projectId,reader);
    }
    const fixed = 'pin' in change || 'unpin' in change;
    const saved = fixed ? chat.pinnedCards : this.pendingCards.get(id);
    const items = new Map((saved ?? []).map(card => [card.cardId,card]));
    if ('remove' in change || 'unpin' in change) items.delete('remove' in change ? change.remove : change.unpin);
    else for (const id of 'pin' in change ? change.pin : change.add) {
      const { cardId, title, reference } = reader.read(id, 'title');
      items.set(cardId, { cardId, title, reference });
    }
    requireThat(items.size <= 128, 'CONTEXT_TOO_LARGE', fixed ? '每段对话最多固定 128 张卡片。' : '本次最多附加 128 张卡片。', 400);
    if (fixed) {
      const hadHistory = chat.hasCardHistory;
      chat.pinnedCards = [...items.values()];
      try {
        this.saveCardHistory(chat);
        if (!hadHistory) this.save();
      } catch (error) {
        chat.pinnedCards = saved;
        chat.hasCardHistory = hadHistory;
        throw error;
      }
    } else if (items.size) this.pendingCards.set(id,[...items.values()]);
    else this.pendingCards.delete(id);
    return this.context(id,projectId,reader);
  }

  context(id:string,projectId:string,reader:CardReader) {
    const chat = this.find(id,projectId);
    const imageIds = [...(this.pendingObjects.get(id) ?? []),...(chat.pinnedObjects ?? [])].filter(r=>r.kind === 'image').map(r=>r.id);
    const imageChips = new Map((imageIds.length ? reader.imageChips(imageIds) : []).map(r=>[r.id,r]));
    const projectChip = (row:CanvasChip):CanvasChip & {deleted?:true} => {
      const current = row.kind === 'image' ? imageChips.get(row.id) : reader.selection({kind:row.kind,id:row.id},false);
      return current ? {...row,title:current.title} : {...row,deleted:true};
    };
    return { pendingCards:this.pendingCards.get(id) ?? [],pinnedCards:reader.resolvePins(chat.pinnedCards ?? []).cards,
      pinnedPdfs:reader.resolvePdfPins(chat.pinnedPdfs ?? []),pendingObjects:(this.pendingObjects.get(id) ?? []).map(projectChip),
      pinnedObjects:(chat.pinnedObjects ?? []).map(projectChip) };
  }

  materialStatus(id:string,projectId:string,model:ChatModel,reader:CardReader,inlineIds:string[]):MaterialStatus {
    const chat = this.find(id,projectId);
    requireThat(reader.projectId === projectId,'PROJECT_FORBIDDEN','只能核验本轮对话所属项目的材料。',403);
    try {
      this.inferenceDirectory(chat, inlineIds.length === 0 && this.canUseNativeProjectPlan(chat));
      this.requireCardHistory(chat,model,undefined,reader,'confirmed');
      const {pendingCards,pinnedCards,pendingObjects,pinnedObjects,pinnedPdfs} = this.context(id,projectId,reader);
      const deleted = new Set(pinnedCards.filter(card=>card.deleted).map(card=>card.cardId));
      const inlineCards = [...new Set(inlineIds)].filter(cardId => {
        if (reader.identity(cardId).availability !== 'deleted') return true;
        deleted.add(cardId);
        return false;
      });
      const cards = new Set([...inlineCards,...pendingCards.filter(card=>!deleted.has(card.cardId)).map(card=>card.cardId),
        ...pinnedCards.filter(card=>!card.deleted).map(card=>card.cardId)]);
      let unresolvedCard = false;
      for (const cardId of cards) {
        try {
          const title = reader.read(cardId,'title');
          checkCardPermission(this.host?.allowSyntheticCard,projectId,model,{...title,sha256:hashText(JSON.stringify(title))});
        } catch (error) {
          if (!(error instanceof DomainError) || error.code !== 'CARD_NOT_AVAILABLE') throw error;
          unresolvedCard = true;
        }
      }
      const objects = [...new Map([...pendingObjects,...pinnedObjects].filter(object=>!object.deleted).map(object=>[object.kind+':'+object.id,object])).values()];
      const pdfCount = pinnedPdfs.filter(pdf=>!pdf.deleted).length;
      requireThat(!objects.some(object=>object.kind !== 'image') || this.host?.allowSyntheticSelection,
        'CODEX_SELECTION_BLOCKED',selectionUnavailable,403);
      requireThat(!objects.some(object=>object.kind === 'image') || this.host?.allowSyntheticImage,
        'CODEX_IMAGE_CONTEXT_BLOCKED','本轮模型尚未获准读取这份画布图片。',403);
      requireThat(!pdfCount || this.host?.allowSyntheticPdf,'CODEX_PDF_CONTEXT_BLOCKED',pdfUnavailable,403);
      if (unresolvedCard) return {state:'pending'};
      const count = cards.size + objects.length + pdfCount;
      const pendingHistory = chat.external || chat.cardDispatches?.length || chat.unverifiedResult || (chat.threadId && !chat.checkpoint) ||
        (chat.rejectedModelTurnId && !chat.verifiedContinuationTurnId && !chat.legacyContinuationTurnId);
      return {state:objects.length || pdfCount || pendingHistory ? 'pending' : 'ready',count};
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return {state:'blocked',reason:error.message};
    }
  }

  pinnedPdfs(id:string, projectId:string) {
    return this.find(id,projectId).pinnedPdfs ?? [];
  }

  pinnedCards(id: string, projectId: string, reader: CardReader) {
    return reader.resolvePins(this.find(id,projectId).pinnedCards ?? []).cards;
  }

  async remove(id: string, projectId?: string) {
    const chat = this.find(id, projectId);
    const lease = this.terminals.get(id);
    requireThat(!this.running.has(id) && !this.qualifiedRunning.has(id) && (!lease || lease.state === 'offered' || lease.state === 'expired'), 'CODEX_TURN_ACTIVE', '请先结束当前回合或终端接续。', 409);
    requireThat(!this.publicVerifications?.isRunning(id), 'PUBLIC_VERIFICATION_ACTIVE', '请等当前公开查证结束。', 409);
    this.replaceEntry(chat, chat.threadId || chat.qualifiedOpenAI ? { ...chat, removed: true } : undefined);
    this.publicVerifications?.expirePreviews(id);
    if (!chat.threadId && !chat.qualifiedOpenAI) {
      // A failed first index write can leave an unindexed sidecar for this same draft ID.
      try { unlinkSync(join(dirname(this.file), `card-context-${id}.json`)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.replaceEntry(undefined,chat);
          throw error;
        }
      }
      this.savedCardFiles.delete(id);
    }
    for (const observer of this.previewObservers.get(id) ?? []) observer.close();
    this.errors.delete(id);
    this.confirmedContext.delete(id);
    this.qualifiedOffers.delete(id);
    this.pendingCards.delete(id);
    this.pendingObjects.delete(id);
    if (lease) { this.terminals.delete(id); await lease.close(); }
  }

  private connect(onEvent: (method: string, params: unknown) => void = () => {}, onClose = () => {}, cwd = this.cwd, projectBarrier?: string[], modelArgs?: string[], cardTools?: CardToolAccess) {
    requireThat(!this.closing, 'CODEX_UNAVAILABLE', '工作台正在关闭。', 503);
    const connection = new CodexConnection(cwd, onEvent, () => {
      this.processes.delete(connection);
      onClose();
    }, projectBarrier, modelArgs, cardTools);
    this.processes.add(connection);
    return connection;
  }

  private async read(connection: CodexConnection, threadId: string) {
    const result = threadResult.safeParse(await connection.call('thread/read', { threadId, includeTurns: true }));
    if (!result.success || result.data.thread.id !== threadId) throw readError();
    return result.data.thread;
  }

  private reconcileNativeOpening(chat: SavedChat, history: NativeThread, dispatch: NativeProjectDispatch,
    scope: ReturnType<AgentChat['nativeProjectScope']>) {
    const { approvalPolicy, path, openingModel } = dispatch;
    if (!approvalPolicy || !path || history.path !== path || history.turns.length !== dispatch.previousTurnIds.length ||
        history.turns.some(turn => !terminalTurnStatus.safeParse(turn.status).success) ||
        (history.model !== dispatch.model && (!openingModel || history.model !== openingModel))) return;
    const bytes = recording(history);
    const checkpoint = digest(bytes);
    if (checkpoint !== dispatch.start.checkpoint && !repeatsNativeProjectSettings(bytes, dispatch.start.checkpoint,
        dispatch.threadId, dispatch.model, dispatch.cwd, scope, approvalPolicy)) return;
    const previous = { checkpoint: chat.checkpoint, nativeProjectDispatch: dispatch, nativeProjectReceipt: chat.nativeProjectReceipt };
    chat.checkpoint = checkpoint;
    delete chat.nativeProjectDispatch;
    chat.nativeProjectReceipt = { requestId: dispatch.clientId, inputHash: dispatch.inputHash, status: 'not-sent',
      message: '本轮未发送。请重试。', approvalPolicy };
    try { this.save(); } catch (error) { Object.assign(chat, previous); throw error; }
  }

  private reconcileNativeDispatch(chat: SavedChat, history: NativeThread) {
    const dispatch = chat.nativeProjectDispatch;
    if (!dispatch || dispatch.threadId !== history.id || history.cwd !== dispatch.cwd || history.status.type === 'active' ||
        dispatch.previousTurnIds.some((id, index) => history.turns[index]?.id !== id) ||
        (chat.checkpoint ?? digest(Buffer.alloc(0))) !== dispatch.start.checkpoint) return;
    const directory = this.boundInferenceDirectory(chat);
    const scope = this.nativeProjectScope(directory);
    if (directory.path !== dispatch.cwd || directory.identity !== dispatch.directoryIdentity ||
        nativeProjectScopeHash(scope) !== dispatch.scopeHash) return;
    if (dispatch.phase === 'opening') {
      this.reconcileNativeOpening(chat, history, dispatch, scope);
      return;
    }
    if (history.model !== dispatch.model || history.turns.length !== dispatch.previousTurnIds.length + 1 ||
        (dispatch.path && history.path !== dispatch.path)) return;
    const turn = history.turns.at(-1)!;
    const status = terminalTurnStatus.safeParse(turn.status).data;
    if (!status || (dispatch.turnId && turn.id !== dispatch.turnId) ||
        (chat.terminalStatusConflict?.turnId === turn.id && chat.terminalStatusConflict.notifiedStatus !== turn.status) ||
        chat.rejectedModelTurnId === turn.id) return;
    const inputs = turn.items.filter(item => item.type === 'userMessage');
    const first = inputs[0];
    const question = first?.content?.[0]?.text;
    const earlyAbort = status === 'interrupted' && dispatch.turnId === turn.id && turn.items.length === 0;
    if (!earlyAbort && (!question || hashText(question) !== dispatch.inputHash)) return;

    const bytes = recording(history);
    if (bytes.length <= dispatch.start.size || digest(bytes.subarray(0, dispatch.start.size)) !== dispatch.start.checkpoint) return;
    const permission = dispatch.approvalPolicy && readNativeProjectTurnPermission(bytes, dispatch.start,
      turn.id, dispatch.model, scope, dispatch.approvalPolicy);
    if (permission && permission !== 'verified' && !(earlyAbort && permission === 'unconfirmed')) {
      if (!earlyAbort && (inputs.length !== 1 || first?.clientId !== dispatch.clientId || first.content?.length !== 1 ||
          first.content[0]?.type !== 'text')) return;
      return { turnId: turn.id, mismatch: permission === 'mismatch' };
    }
    const checkpoint = nativeProjectPlanCheckpoint(history, turn, {
      cwd: dispatch.cwd, path: dispatch.path, start: dispatch.start, model: dispatch.model, question,
      clientId: dispatch.clientId, requireClientIdentity: true, recoveryScope: scope, knownTurnId: dispatch.turnId,
      rolloutVersion: dispatch.rolloutVersion, verifiedInstructionSources: dispatch.instructionSources, approvalPolicy: dispatch.approvalPolicy,
      verifiedOpen: permission === 'unconfirmed',
    }, bytes);
    const previous = { checkpoint: chat.checkpoint, nativeProjectPlanThreadId: chat.nativeProjectPlanThreadId,
      nativeProjectDirectoryIdentity: chat.nativeProjectDirectoryIdentity,
      nativeProjectDispatch: dispatch, nativeProjectReceipt: chat.nativeProjectReceipt,
      nativeProjectPermission: chat.nativeProjectPermission, unverifiedResult: chat.unverifiedResult, terminalStatusConflict: chat.terminalStatusConflict };
    chat.checkpoint = checkpoint;
    chat.nativeProjectPlanThreadId = history.id;
    chat.nativeProjectDirectoryIdentity = dispatch.directoryIdentity;
    delete chat.nativeProjectDispatch;
    chat.nativeProjectReceipt = { requestId: dispatch.clientId, turnId: turn.id, status, inputHash: dispatch.inputHash,
      failureReason: nativeFailureReason.safeParse(turn.error?.codexErrorInfo).data, approvalPolicy: dispatch.approvalPolicy };
    if (permission === 'verified' && dispatch.approvalPolicy) chat.nativeProjectPermission = { threadId: history.id, turnId: turn.id, model: dispatch.model,
      scopeHash: dispatch.scopeHash, approvalPolicy: dispatch.approvalPolicy, start: dispatch.start };
    delete chat.unverifiedResult;
    if (chat.terminalStatusConflict?.turnId === turn.id) delete chat.terminalStatusConflict;
    try { this.save(); } catch (error) { Object.assign(chat, previous); throw error; }
    if (status === 'completed') this.errors.delete(chat.id);
    else if (status === 'interrupted') this.errors.set(chat.id, { draftFailureTurnId: turn.id,
      terminal: { turnId: turn.id, status, message: '此回合已中断。', announcement: '此回合已中断。' } });
  }

  private reconcileCardDispatch(chat: SavedChat, history: NativeThread) {
    if (!chat.cardDispatches?.length) return;
    const remaining = chat.cardDispatches.filter(dispatch => {
      if (dispatch.threadId !== history.id || history.turns.length <= dispatch.count ||
        (history.turns[dispatch.count - 1]?.id ?? null) !== dispatch.predecessor) return true;
      const inputsMatch = (turn:NativeThread['turns'][number]) => turn.items.some(input => input.type === 'userMessage' &&
        matchesImageInput(input.content,dispatch.record,dispatch.record.inputHash));
      let match: NativeThread['turns'][number] | undefined;
      if (dispatch.record.metadataOnly) {
        // Repeated plain questions have the same hash. Require the native receipt of this dispatch's client ID.
        const turn = history.turns[dispatch.count], proof = dispatch.textDispatch;
        if (!turn || !proof || chat.cardTurns?.[turn.id] || !inputsMatch(turn)) return true;
        const bytes = recording(history);
        if (bytes.length <= proof.beforeSize || digest(bytes.subarray(0,proof.beforeSize)) !== dispatch.before) return true;
        const item = turn.items.find(input=>input.type === 'userMessage' && matchesImageInput(input.content,dispatch.record,dispatch.record.inputHash));
        for (let offset = proof.beforeSize; offset < bytes.length;) {
          const end = bytes.indexOf(10,offset);
          if (end < 0) break;
          const row = rolloutEnvelope.safeParse(parseVerifiedRolloutLine(bytes.subarray(offset,end))).data;
          offset = end + 1;
          if (row?.type !== 'event_msg') continue;
          const event = eventPayload.safeParse(row.payload).data;
          if (event?.type === 'item_completed' && event.thread_id === history.id && event.turn_id === turn.id &&
              event.item.type === 'UserMessage' && event.item.id === item?.id && event.item.content.length === 1 &&
              event.item.client_id === proof.clientId && hashText(event.item.content[0].text) === dispatch.record.inputHash) {
            match = turn;
            break;
          }
        }
      } else match = history.turns.slice(dispatch.count).find(inputsMatch);
      if (!match) return true; // An idle native projection may still lag its writer.
      (chat.cardTurns ??= {})[match.id] = dispatch.record;
      if (this.attemptedObjects.get(dispatch.record) === this.pendingObjects.get(chat.id)) this.pendingObjects.delete(chat.id);
      if (this.attemptedCards.get(dispatch.record) === this.pendingCards.get(chat.id)) this.pendingCards.delete(chat.id);
      return false;
    });
    if (remaining.length === chat.cardDispatches.length) return;
    if (remaining.length) chat.cardDispatches = remaining;
    else delete chat.cardDispatches;
    this.saveCardHistory(chat);
    this.save();
  }

  private requireCardHistory(chat: SavedChat, targetModel: ChatModel | undefined, checkpoint?: string, reader?:CardReader, scope:'confirmed' | 'replay' = 'replay') {
    if (!chat.projectId) return;
    if (chat.handoff && targetModel) requireThat(this.host?.allowSyntheticHandoff?.({sourceProjectId:chat.handoff.sourceProjectId,
      targetProjectId:chat.projectId,conversationId:chat.id,model:targetModel,sha256:hashText(chat.handoff.text)}),
      'CODEX_HANDOFF_BLOCKED','交接文字尚未获准发送给当前项目的本轮模型。',403);
    const dispatches = scope === 'replay' ? (chat.cardDispatches ?? []).filter(dispatch=>dispatch.before !== checkpoint).map(dispatch=>dispatch.record) : [];
    for (const turn of [...Object.values(chat.cardTurns ?? {}), ...dispatches]) {
      if (targetModel && turn.imageGrant) checkImagePermission(this.host?.allowSyntheticImage,chat.projectId,targetModel,turn.imageGrant);
      if (targetModel) for (const row of turn.selectionGrants ?? []) checkSelectionPermission(this.host?.allowSyntheticSelection,chat.projectId,targetModel,row);
      for (const row of turn.pdfGrants ?? []) {
        const source:string = row.projectId ?? chat.projectId;
        if (source !== chat.projectId) {
          requireHandoffAccess(chat.handoff,source,'pdf',row.assetId);
          requireThat(reader,'HANDOFF_SOURCE_FORBIDDEN','缺少原项目读取授权。',403);
          reader.forProject(source).validate();
        }
        if (targetModel) checkPdfPermission(this.host?.allowSyntheticPdf,source,targetModel,row);
      }
      for (const row of [...turn.reads, ...(turn.searchGrants ?? [])]) {
        const source:string = 'reference' in row ? parseCardReference(row.reference as string).projectId : chat.projectId;
        if (source !== chat.projectId) {
          requireHandoffAccess(chat.handoff,source,'card',row.cardId);
          requireThat(reader,'HANDOFF_SOURCE_FORBIDDEN','缺少原项目读取授权。',403);
          reader.forProject(source).validate();
        }
        if (targetModel) checkCardPermission(this.host?.allowSyntheticCard,source,targetModel,row);
      }
    }
  }

  private verifyRecording(chat: SavedChat, history: NativeThread, ownResume: boolean, open?: RolloutOpenSettings, targetModel?: ChatModel,
    cards?: CardReader, nativePlanDirectory?: ProjectDirectory) {
    const bytes = recording(history);
    const current = digest(bytes);
    if (targetModel) {
      this.requireCardHistory(chat,targetModel,current,cards);
      for (const turn of history.turns) {
        const record = chat.cardTurns?.[turn.id];
        const inputs = turn.items.filter(item=>item.type === 'userMessage');
        if (record?.imageGrant || inputs.some(input=>input.content?.some(part=>part.type === 'image' || part.type === 'localImage'))) {
          if (!record?.imageGrant || inputs.length !== 1 || !matchesImageInput(inputs[0]!.content,record,record.inputHash)) throw blockedHistory();
        }
      }
    }
    if (chat.external && targetModel) {
      if ((chat.unverifiedResult || chat.rejectedModelTurnId) && current !== chat.checkpoint) throw blockedHistory();
      const source = chat.nativeCwd;
      const directory = this.inferenceDirectory(chat);
      // Assignment already checked the source identity. Its old pathname may have disappeared in Finder.
      const matchesSource = chat.projectId
        ? history.cwd === source || history.cwd === chat.lastExecutionCwd
        : history.cwd && inspectProjectDirectory(history.cwd).identity === chat.directoryIdentity;
      const approved = (cwd: string) => this.host?.allowSyntheticHistory?.({ threadId: history.id, cwd, model: targetModel, sha256: current });
      requireThat(source && history.cwd && chat.directoryIdentity && matchesSource &&
        [...new Set(chat.projectId ? [source, history.cwd, directory.path] : [source])].every(approved),
        'CODEX_HISTORY_UNVERIFIED', '所选外部会话的历史尚未获准发送。可在见岔回看，或在独立终端继续。', 403);
      return { size: bytes.length, checkpoint: current };
    }
    if (current !== chat.checkpoint) {
      const prior = chat.checkpoint;
      const expected = chatModelName.safeParse(chat.model).data ?? codexChatModel;
      const retained = chat.nativeProjectPermission;
      const previousApproval = retained?.threadId === history.id && retained.turnId === history.turns.at(-1)?.id
        ? retained.approvalPolicy : undefined;
      const verifiedTail = prior && (nativePlanDirectory && chat.nativeProjectPlanThreadId === history.id
        ? repeatsNativeProjectSettings(bytes, prior, history.id, expected, nativePlanDirectory.path, this.nativeProjectScope(nativePlanDirectory),
          ownResume ? nativeProjectPlanSettings.approvalPolicy : previousApproval)
        : ownResume && repeatsVerifiedSettings(bytes, prior, history.id, expected, open));
      if (!verifiedTail) throw nativePlanDirectory ? blockedNativeHistory() : blockedHistory();
      chat.checkpoint = current;
      try { this.save(); } catch (error) {
        if (nativePlanDirectory) chat.checkpoint = prior;
        throw error;
      }
    }
    return { size: bytes.length, checkpoint: current };
  }

  private settleResume(chat: SavedChat, history: NativeThread, checkpoint: string | null, open?: RolloutOpenSettings, nativePlanDirectory?: ProjectDirectory) {
    if (chat.checkpoint !== checkpoint) return;
    try { this.verifyRecording(chat, history, true, open, undefined, undefined, nativePlanDirectory); } catch {
      // Unknown changes keep the previous checkpoint and block the next send.
    }
  }

  private async verifiedHistory(connection: CodexConnection, chat: SavedChat, threadId: string, ownResume = false, open?: RolloutOpenSettings,
    targetModel?: ChatModel, cards?: CardReader, nativePlanDirectory?: ProjectDirectory) {
    const history = await this.read(connection, threadId);
    this.reconcileCardDispatch(chat, history);
    requireThat(history.status.type !== 'active' && !history.turns.some(item => item.status === 'inProgress'),
      'CODEX_TURN_ACTIVE', '请结束终端中的当前 Codex 回合，再回见岔继续。', 409);
    // The native file also contains context absent from the display projection.
    const start = this.verifyRecording(chat, history, ownResume, open, targetModel, cards, nativePlanDirectory);
    this.matchLegacyContinuation(chat, history, start.checkpoint);
    return { history, start };
  }

  // An offline operator supplies the previously reviewed identity and complete
  // rollout hash. No HTTP route can move a checkpoint by reclassifying history.
  async recoverNativeProjectCheckpoint(proof: z.infer<typeof nativeProjectCheckpointRecovery>, apply: boolean) {
    const chat = this.find(proof.id, proof.projectId);
    const indexBytes = () => readPrivateFile(this.file, size => size <= 1024 * 1024);
    const beforeIndex = indexBytes();
    const entries = z.array(z.record(z.string(), z.unknown())).parse(JSON.parse(beforeIndex.toString('utf8')));
    const entry = entries.find(row => row.id === proof.id && row.projectId === proof.projectId);
    const nativeDirectory = this.boundInferenceDirectory(chat);
    const settled = chat.checkpoint === proof.rolloutHash && !chat.unverifiedResult;
    const needsWrite = !settled || !chat.nativeProjectDirectoryIdentity;
    const safeState = () => !this.running.has(chat.id) && !this.terminals.has(chat.id) &&
      chat.threadId === proof.threadId && chat.nativeProjectPlanThreadId === proof.threadId &&
      !chat.nativeProjectDispatch && !chat.terminalStatusConflict && !chat.rejectedModelTurnId &&
      (settled ? chat.checkpoint === proof.rolloutHash && !chat.unverifiedResult : chat.checkpoint === proof.oldCheckpoint &&
        chat.unverifiedResult?.turnId === proof.turnId && chat.unverifiedResult.status === 'completed');
    if (!entry || entry.checkpoint !== chat.checkpoint || !safeState() || !this.canUseNativeProjectPlan(chat) ||
        chat.nativeCwd !== proof.cwd || chat.model !== proof.model ||
        (chat.nativeProjectDirectoryIdentity && chat.nativeProjectDirectoryIdentity !== proof.directoryIdentity) ||
        nativeDirectory.path !== proof.cwd || nativeDirectory.identity !== proof.directoryIdentity) throw blockedHistory();

    const connection = this.connect();
    try {
      await connection.initialize(this.version);
      const thread = await this.read(connection, proof.threadId);
      const [previous, current] = thread.turns;
      if (thread.path !== proof.path || thread.cwd !== proof.cwd || thread.model !== proof.model || thread.status.type === 'active' ||
          thread.turns.length !== 2 || previous?.id !== proof.predecessorId || previous.status !== 'completed' ||
          current?.id !== proof.turnId || current.status !== 'completed') throw blockedHistory();
      const input = current.items.find(item => item.type === 'userMessage');
      const question = input?.content?.[0]?.text;
      const answers = current.items.filter(item => item.type === 'agentMessage');
      const answer = answers[0];
      if (!question || hashText(question) !== proof.inputHash || answers.length !== 1 || answer?.type !== 'agentMessage' || !answer.text ||
          current.items.some(item => item.type === 'fileChange' || item.type === 'plan' ||
            item.type === 'unprojected' && item.nativeType !== 'reasoning')) throw blockedHistory();

      const bytes = recording(thread);
      if (digest(bytes) !== proof.rolloutHash ||
          readPlanRecord(bytes.toString('utf8', 0, bytes.indexOf(10))).payload.cli_version !== nativeProjectRolloutVersion)
        throw blockedHistory();
      const recovered = nativeProjectPlanCheckpoint(thread, current, {
        cwd: proof.cwd, path: proof.path, start: { checkpoint: proof.oldCheckpoint, size: proof.beforeSize },
        model: proof.model, question, clientId: proof.clientId, requireClientIdentity: true,
      }, bytes);
      if (recovered !== proof.rolloutHash || !recordedAnswer(bytes, proof.threadId, {
        turnId: proof.turnId, messageId: answer.id, answerHash: hashText(answer.text),
      })) throw blockedHistory();
      const completedCommand = z.object({ type: z.literal('CommandExecution'), id: z.string(), cwd: z.string().refine(cwd => {
        if (cwd === proof.cwd) return true;
        try {
          const url = new URL(cwd);
          return url.protocol === 'file:' && !url.host && !url.search && !url.hash && fileURLToPath(url) === proof.cwd;
        } catch { return false; }
      }),
        aggregated_output: z.string().nullish(), exit_code: z.number().nullish() });
      const commandRecords = new Map<string, z.infer<typeof completedCommand>>();
      for (const line of bytes.toString('utf8', proof.beforeSize, bytes.length - 1).split('\n')) {
        const row = readPlanRecord(line);
        if (row.type === 'event_msg' && row.payload.type === 'item_completed') {
          const command = completedCommand.safeParse(row.payload.item).data;
          if (command) commandRecords.set(command.id, command);
        }
      }
      const commands = current.items.filter(item => item.type === 'commandExecution');
      if (commands.length !== commandRecords.size || commands.some(item => {
        if (item.type !== 'commandExecution') return true;
        const raw = commandRecords.get(item.id);
        return !raw || (raw.aggregated_output || null) !== (item.aggregatedOutput ?? null) ||
          (raw.exit_code ?? null) !== (item.exitCode ?? null);
      })) throw blockedHistory();

      if (!apply || !needsWrite) return { changed: false, eligible: needsWrite, threadId: proof.threadId, turnId: proof.turnId };
      const currentDirectory = this.boundInferenceDirectory(chat);
      if (currentDirectory.path !== nativeDirectory.path || currentDirectory.identity !== nativeDirectory.identity ||
          !safeState() || !indexBytes().equals(beforeIndex) || !recording(thread).equals(bytes)) throw blockedHistory();
      entry.checkpoint = recovered;
      entry.nativeProjectDirectoryIdentity = proof.directoryIdentity;
      delete entry.unverifiedResult;
      this.writeJson(this.file, JSON.stringify(entries));
      chat.checkpoint = recovered;
      chat.nativeProjectDirectoryIdentity = proof.directoryIdentity;
      delete chat.unverifiedResult;
      this.errors.delete(chat.id);
      return { changed: true, eligible: false, threadId: proof.threadId, turnId: proof.turnId };
    } finally { await connection.close(); }
  }

  async status(): Promise<{ loggedIn: boolean; modelAvailable: boolean; availableModels?: ChatModel[]; message?: string;
    nativeProjectPermissionSelection?: true }> {
    const connection = this.connect();
    try {
      await connection.initialize(this.version);
      if (!(await connection.loggedIn())) return { loggedIn: false, modelAvailable: false, message: loginMessage };
      try {
        const availableModels = await connection.availableModels();
        return { loggedIn: true, modelAvailable: availableModels.length > 0, availableModels,
          ...(connection.canVerifyNativeProjectPermissions && { nativeProjectPermissionSelection: true }),
          ...(availableModels.length ? {} : { message: modelUnavailableMessage }) };
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        return { loggedIn: true, modelAvailable: false, message: '暂时无法检查 Codex 模型列表。请刷新后再试。' };
      }
    } finally { await connection.close(); }
  }

  observeNativePreview(id: string, projectId: string, observer: NativePreviewObserver) {
    this.findEntry(id, projectId);
    requireThat(!this.closing, 'CODEX_UNAVAILABLE', '工作台正在关闭。', 503);
    const observers = this.previewObservers.get(id) ?? new Set<NativePreviewObserver>();
    this.previewObservers.set(id, observers);
    observers.add(observer);
    return () => {
      observers.delete(observer);
      if (!observers.size) this.previewObservers.delete(id);
    };
  }

  private nativePreviewChanged(id: string, urgent = false) {
    const revision = ++this.previewRevision;
    const stream = this.running.get(id)?.streaming;
    if (stream) stream.revision = revision;
    for (const observer of this.previewObservers.get(id) ?? []) observer.changed(urgent);
  }

  private readContextUsage(chat: SavedChat, active: RunningChat, thread: Pick<NativeThread, 'id' | 'model'> & { path?: string | null | undefined },
    turnId: string, bytes?: Buffer) {
    const observed = active.contextUsage;
    const start = active.nativeProjectPlan?.ownedStart ?? active.recordingStart;
    if (!observed?.report || observed.compacting.size || !start || !thread.path ||
        thread.id !== chat.threadId || thread.model !== active.expectedModel || active.unconfirmedStart) return;
    try {
      // Codex doesn't persist text deltas. Reuse a check for an unchanged
      // rollout and recheck when Codex flushes durable records to it.
      const file = lstatSync(thread.path);
      const checked = observed.checked;
      if (!file.isFile() || file.uid !== process.getuid?.() || file.nlink !== 1 || (checked && (
        checked.path !== thread.path || checked.file.dev !== file.dev || checked.file.ino !== file.ino ||
        checked.file.mode !== file.mode || file.size < checked.file.size))) return;
      if (!bytes && checked?.report === observed.report && checked.file.size === file.size &&
          checked.file.mtimeMs === file.mtimeMs && checked.file.ctimeMs === file.ctimeMs) return checked.usage;
      const contents = bytes ?? recording({ path: thread.path });
      const usage = start.size <= contents.length && digest(contents.subarray(0, start.size)) === start.checkpoint
        ? verifiedContextUsage(contents, start.size, { ...(chat.projectId && { projectId: chat.projectId }), conversationId: chat.id,
          threadId: thread.id, turnId, model: thread.model }, observed) : undefined;
      observed.checked = { report: observed.report, path: thread.path, file, ...(usage && { usage }) };
      return usage;
    } catch { /* Usage can be unreported while the authoritative history stays readable. */ }
  }

  private async verifiedNativePreview(chat: SavedChat, active: RunningChat) {
    const { streaming, completedTurn, rejectedModelTurnId } = active;
    const threadId = chat.threadId;
    const hasContent = hasNativePreviewContent(active);
    if (!streaming || (!hasContent && !active.contextUsage?.report) || streaming.ended ||
        !threadId || active.unconfirmedStart || completedTurn || rejectedModelTurnId) return;
    const items = [...streaming.items.values()].map(entry => entry.kind === 'text' ? { ...entry } : entry);
    const inputs = (active.controls?.inputActivities() ?? []).map(input => ({ ...input }));
    const approvals = active.controls?.approvalCards() ?? [];
    const report = active.contextUsage?.report;
    const live = await Promise.all([
      streaming.writer.call('thread/read', { threadId, includeTurns: false }),
      streaming.writer.call('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' }),
    ]).catch(error => {
      if (streaming.receivedCharacters && !chat.projectId) throw error;
      return undefined;
    });
    if (!live || this.running.get(chat.id) !== active || chat.threadId !== threadId || streaming.ended ||
        active.completedTurn || active.rejectedModelTurnId) return;
    const [header, page] = live;
    const summary = liveThreadHeader.safeParse(header);
    const turns = liveTurnPage.safeParse(page);
    const turn = turns.success ? turns.data.data[0] : undefined;
    if (!summary.success || summary.data.thread.id !== threadId || summary.data.thread.status.type !== 'active' ||
        turn?.id !== streaming.turnId || turn.status !== 'inProgress') return;
    const model = summary.data.thread.model;
    if (model === active.expectedModel) {
      // Live items can be missing from history until the writer flushes. The
      // notification belongs to this writer and the reader confirmed its turn.
      const record = active.cardRecord;
      const scope = { projectId: chat.projectId, conversationId: chat.id, threadId, turnId: turn.id, model };
      const messages: NativePreviewMessage[] = [];
      const activities: NativePreviewActivity[] = [];
      const order = (kind: 'text' | 'tool', itemId: string) => {
        const nativeOrder = active.nativeOrder.get(nativeOrderKey(turn.id, kind, itemId));
        return nativeOrder === undefined ? {} : { nativeOrder };
      };
      for (const entry of items) {
        if (entry.kind === 'tool') {
          const matching = approvals.filter(card => card.itemId === entry.item.id);
          const approval = matching.some(card => card.state === 'pending' || card.state === 'submitting') ? 'waiting'
            : matching.length ? 'recorded' : undefined;
          activities.push({ ...nativeToolMessage(entry.item, scope, 'inProgress', approval), ...order('tool', entry.item.id) });
        } else {
          const text = record ? previewCardAnswer(entry.text, record) : entry.text;
          if (text.trim()) messages.push({ id: entry.id, text, ...order('text', entry.id) });
        }
      }
      for (const input of inputs) {
        activities.push({ ...inputActivityMessage({ ...scope, itemId: input.itemId }, input.questions,
          input.state === 'waiting' ? 'waitingInput' : 'unverified'), ...order('tool', input.itemId) });
      }
      const usage = report && active.contextUsage?.report === report
        ? this.readContextUsage(chat, active, summary.data.thread, turn.id) : undefined;
      return { messages, activities, usage };
    }
    if (model && hasContent) streaming.rejectModel();
  }

  async publishNativePreview(id: string, projectId: string, publish: (update: NativePreviewUpdate) => void) {
    const chat = this.findEntry(id, projectId);
    const active = this.running.get(id);
    const threadId = chat.threadId;
    const revision = active?.streaming?.revision ?? this.previewRevision;
    const scope = { projectId, conversationId: id, revision, checkOrder: ++this.previewCheckOrder };
    if (!active?.streaming || !threadId) {
      publish({ ...scope, state: 'idle' });
      return;
    }
    const { turnId } = active.streaming;
    const preview = await this.verifiedNativePreview(chat, active);
    // A change during verification schedules another snapshot. Never publish the
    // old bytes if that change retired the writer or revoked the model.
    if (this.findEntry(id, projectId) !== chat || this.running.get(id) !== active || chat.threadId !== threadId) return;
    const state = active.rejectedModelTurnId ? 'withdrawn' : active.completedTurn || active.streaming.ended ? 'ended'
      : !preview && active.streaming.receivedCharacters ? 'unverified' : 'active';
    publish({ ...scope, state, threadId, turnId, model: active.expectedModel, messages: state === 'active' ? preview?.messages ?? [] : [],
      ...(state === 'active' && preview?.activities.length && { activities: preview.activities }),
      ...(state === 'active' && preview?.usage && { nativeContextUsage: preview.usage }) });
  }

  async get(id: string, projectId?: string, locateVerifiedTurn?: (messageId: string) => void): Promise<ReturnType<AgentChat['runningDetail']> &
    Pick<ReturnType<AgentChat['qualifiedDetail']>, 'qualifiedReceipt' | 'qualifiedAttempt'> & {
      nativePreviewCheck?: NativePreviewCheck; nativeContextUsage?: NativeContextUsage; nativeProjectPermissionUnverified?: true;
    }> {
    const chat = this.find(id, projectId);
    if (chat.qualifiedOpenAI) return this.qualifiedDetail(chat);
    let active = this.running.get(id);
    if (active) {
      const revision = active.streaming?.revision;
      const hasContent = hasNativePreviewContent(active);
      const check = chat.projectId && revision !== undefined && (hasContent || active.contextUsage?.report)
        ? { revision, checkOrder: ++this.previewCheckOrder } : undefined;
      const partial = await this.verifiedNativePreview(chat, active);
      if (this.findEntry(id, projectId) !== chat || this.running.get(id) !== active) return this.get(id, projectId);
      const detail = this.runningDetail(chat, active, revision);
      if (!active.streaming?.ended && !active.completedTurn && !active.rejectedModelTurnId) {
        if (partial) {
          detail.messages.push(...partial.messages.map((message): Message => ({ ...message, role: 'assistant', preview: true })),
            ...partial.activities.map((message): Message => ({ ...message, role: 'tool', preview: true })));
          detail.messages.sort((first, second) => (first.nativeOrder ?? 0) - (second.nativeOrder ?? 0));
        }
        if (check || partial?.usage) return { ...detail, ...(check && { nativePreviewCheck: active.streaming?.receivedCharacters && !partial ? { ...check, unverified: true } : check }),
          ...(partial?.usage && { nativeContextUsage: partial.usage }) };
      }
      return detail;
    }
    if (!chat.threadId) return this.detail(chat, [], false);
    const connection = this.connect();
    try {
      await connection.initialize(this.version);
      const thread = await this.read(connection, chat.threadId).catch(error => {
        if (chat.nativeProjectDispatch) return undefined;
        throw error;
      });
      this.find(id, projectId);
      active = this.running.get(id);
      if (active) return this.runningDetail(chat, active);
      if (!thread) return this.detail(chat, [], false);
      let rejection: string | undefined;
      let permissionReadback: ReturnType<AgentChat['reconcileNativeDispatch']>;
      try {
        this.reconcileCardDispatch(chat, thread);
        permissionReadback = this.reconcileNativeDispatch(chat, thread);
        if (chat.rejectedModelTurnId && !thread.turns.some(turn =>
          turn.id === chat.verifiedContinuationTurnId || turn.id === chat.legacyContinuationTurnId)) {
          rejection = historyRejectionMessage(chat, thread);
          if (chat.legacyContinuationCheckpoint && (rejection || thread.status.type !== 'active') &&
              this.matchLegacyContinuation(chat, thread, fingerprint(thread))) {
            rejection = undefined;
          }
        }
        if (chat.verifiedContinuationTurnId && this.unsavedRejectionWarnings.has(id)) this.save();
      } catch {
        // Keep history readable. detail() reports any index change still pending.
      }
      const rejectedTurnId = rejection ? chat.rejectedModelTurnId : undefined;
      const { expected, conflicting } = terminalReadbackFacts(chat, thread);
      const lastVisibleTurn = thread.turns.findLast(turn => turn.id !== chat.rejectedModelTurnId);
      const confirmedPermissionIssue = permissionReadback && !rejection && permissionReadback.turnId === lastVisibleTurn?.id &&
        !conflicting.has(permissionReadback.turnId) ? permissionReadback : undefined;
      let nativeTurnUnconfirmed = !!lastVisibleTurn && conflicting.has(lastVisibleTurn.id);
      const failure = this.errors.get(id);
      const readbackErrors: DetailErrorPart[] = [];
      if (!rejection) {
        const unconfirmed = failure?.unconfirmedTurn;
        if (unconfirmed && !conflicting.has(unconfirmed.turnId) && thread.turns.some(turn =>
          turn.id === unconfirmed.turnId && terminalTurnStatus.safeParse(turn.status).success)) delete failure.unconfirmedTurn;
        nativeTurnUnconfirmed ||= !!failure?.unconfirmedTurn;
        const readback = failure?.terminalReadback;
        const readbackExpected = readback && expected.get(readback.turnId);
        const readbackTurn = readback && thread.turns.find(turn => turn.id === readback.turnId);
        if (failure && readbackExpected && readbackTurn?.status === readbackExpected) delete failure.terminalReadback;
        const pendingReadback = readbackExpected ? failure?.terminalReadback : undefined;

        const sourceRestriction = chat.unverifiedResult;
        const sourceTurn = sourceRestriction && thread.turns.find(turn => turn.id === sourceRestriction.turnId);
        const restricted = sourceRestriction && (sourceTurn || sourceRestriction.turnId === failure?.sourceRestrictionTurnId);
        const expectedSourceStatus = sourceRestriction && expected.get(sourceRestriction.turnId);
        const sourceStatus = sourceTurn && (sourceTurn.status === expectedSourceStatus || confirmedPermissionIssue?.turnId === sourceTurn.id)
          ? terminalTurnStatus.safeParse(sourceTurn.status).data : undefined;
        const terminalPending = conflicting.size > 0 || pendingReadback || (restricted && !sourceStatus);
        nativeTurnUnconfirmed ||= !!pendingReadback && (!readbackTurn || readbackTurn === lastVisibleTurn) ||
          !!restricted && !sourceStatus && (!sourceTurn || sourceTurn === lastVisibleTurn);
        if (pendingReadback?.rpcError) readbackErrors.push(pendingReadback.rpcError);
        if (terminalPending) readbackErrors.push(unconfirmedTerminal);
        if (sourceRestriction && restricted) {
          if (!terminalPending && sourceStatus) {
            const outcome = sourceStatus === 'interrupted' ? '已中断' : sourceStatus === 'completed' ? '已完成' : '已结束';
            readbackErrors.push({ turnId: sourceRestriction.turnId, status: sourceStatus, message: `此轮${outcome}。` });
          }
          readbackErrors.push('原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。');
        }
      }
      const nativeTurn = lastVisibleTurn && !conflicting.has(lastVisibleTurn.id) ? lastVisibleTurn : undefined;
      let nativeProjectPermissions: NativeProjectPermissions | undefined;
      const retainedPermission = chat.nativeProjectPermission;
      if (nativeTurn && nativeTurn.status !== 'inProgress' && thread.status.type !== 'active' && !nativeTurnUnconfirmed && !rejection &&
          !chat.nativeProjectDispatch && !chat.unverifiedResult && retainedPermission?.threadId === thread.id &&
          retainedPermission.turnId === nativeTurn.id && this.canUseNativeProjectPlan(chat)) {
        try {
          const directory = this.inferenceDirectory(chat, true);
          const scope = this.nativeProjectScope(directory);
          if (retainedPermission.scopeHash === nativeProjectScopeHash(scope)) {
            const bytes = recording(thread);
            if (digest(bytes) === chat.checkpoint || chat.checkpoint && repeatsNativeProjectSettings(bytes, chat.checkpoint, thread.id,
                retainedPermission.model, scope.cwd, scope, retainedPermission.approvalPolicy)) {
              const valid = readNativeProjectTurnPermission(bytes, retainedPermission.start, nativeTurn.id,
                retainedPermission.model, scope, retainedPermission.approvalPolicy);
              if (valid === 'verified') nativeProjectPermissions = { profile: 'project-read-only', cwd: scope.cwd,
                approvalPolicy: retainedPermission.approvalPolicy, threadId: thread.id, turnId: nativeTurn.id };
            }
          }
        } catch { /* A prior receipt does not establish the permission of unreadable or changed history. */ }
      }
      const retained = this.confirmedContext.get(id);
      let nativeContextUsage: NativeContextUsage | undefined;
      if (retained && !nativeTurnUnconfirmed && !rejection && !chat.unverifiedResult &&
          (thread.status.type === 'idle' || thread.status.type === 'notLoaded') &&
          retained.usage.projectId === projectId && retained.usage.threadId === chat.threadId && thread.model === retained.usage.model &&
          thread.turns.at(-1)?.id === retained.usage.turnId && nativeTurn?.id === retained.usage.turnId &&
          nativeTurn.status === retained.status && thread.path === retained.path && chat.checkpoint === retained.checkpoint) {
        try { if (fingerprint(thread) === retained.checkpoint) nativeContextUsage = retained.usage; }
        catch { /* A prior report cannot confirm a changed or unreadable recording. */ }
      }
      // A restricted earlier turn stays identifiable after another native turn is appended.
      const matchesHistory = ({ turnId, status }: TerminalErrorPart) =>
        turnId !== chat.rejectedModelTurnId && !conflicting.has(turnId) &&
        thread.turns.some(turn => turn.id === turnId && turn.status === status);
      if (confirmedPermissionIssue && !chat.unverifiedResult) readbackErrors.push('原生回合已结束，实际权限尚未核验，暂无法续发。');
      const messages = this.historyMessages(chat, thread, conflicting);
      if (locateVerifiedTurn && nativeTurn && !nativeTurnUnconfirmed && thread.status.type !== 'active') {
        const itemIds = new Set(nativeTurn.items.map(item => item.id));
        const anchor = messages.findLast(message => (message.role === 'user' || message.role === 'assistant') && itemIds.has(message.id));
        if (anchor) locateVerifiedTurn(anchor.id);
      }
      const detail = this.detail(chat, messages, thread.status.type === 'active', thread.model ?? chat.model,
        rejection, nativeTurn, readbackErrors, matchesHistory, !!confirmedPermissionIssue);
      return { ...detail,
        ...(nativeProjectPermissions && { nativeProjectPermissions }),
        ...(confirmedPermissionIssue && detail.nativeDispatch && { nativeProjectPermissionUnverified: true as const,
          ...(confirmedPermissionIssue.mismatch && { nativeProjectPermissionsMismatch: true as const }),
          nativeDispatch: { ...detail.nativeDispatch, status: 'blocked' as const, turnId: confirmedPermissionIssue.turnId } }),
        ...(nativeContextUsage && { nativeContextUsage }),
        ...(nativeTurnUnconfirmed && { nativeTurnUnconfirmed: true as const }),
        ...(rejectedTurnId ? { rejectedTurnId } : {}) };
    } finally { await connection.close(); }
  }

  async candidate(id:string,projectId:string,ref:AnswerReference,paragraph:number) {
    const chat = this.find(id,projectId);
    requireThat(!chat.qualifiedOpenAI, 'CODEX_OPENAI_READ_ONLY', qualifiedReadOnly, 403);
    requireThat(chat.projectId === projectId && chat.threadId,'CHAT_ANSWER_UNAVAILABLE','请选择当前项目对话中的回答。',409);
    const threadId = chat.threadId, connection = this.connect();
    try {
      await connection.initialize(this.version);
      const thread = await this.read(connection,threadId);
      this.find(id,projectId);
      requireThat(!this.running.has(id) && thread.status.type !== 'active' && chat.threadId === thread.id &&
        chat.unverifiedResult?.turnId !== ref.turnId && chat.rejectedModelTurnId !== ref.turnId &&
        !terminalReadbackFacts(chat, thread).conflicting.has(ref.turnId),
        'CHAT_ANSWER_UNAVAILABLE','这条回答尚未完成核验。',409);
      const turn = thread.turns.find(row=>row.id === ref.turnId);
      const item = turn?.items.findLast(row=>row.type === 'agentMessage');
      requireThat(turn?.status === 'completed' && item?.type === 'agentMessage' && item.id === ref.messageId &&
        item.text && (!item.phase || item.phase === 'final_answer') && hashText(item.text) === ref.answerHash,
        'CHAT_ANSWER_CHANGED','已展示的回答与原生历史不一致，请重新查看。',409);
      const bytes = recording(thread);
      requireThat((chat.checkpoint && digest(bytes) === chat.checkpoint) || recordedAnswer(bytes,threadId,ref),'CHAT_ANSWER_UNVERIFIED','原生会话记录已变化，请先确认来源。',409);
      const selected = answerParagraph({id:item.id,text:item.text},paragraph,chat.cardTurns?.[turn.id],projectId);
      const origin:ChatCandidateOrigin = {...ref,projectId,conversationId:id,threadId,paragraph,sources:selected.sources};
      return {text:selected.text,origin};
    } finally { await connection.close(); }
  }

  answer(id: string, token: string, answer: z.infer<typeof nativeAnswer>, projectId?: string) {
    const chat = this.find(id, projectId);
    const active = this.running.get(id);
    requireThat(active?.controls, 'CODEX_REQUEST_EXPIRED', '此原生请求已结束。', 409);
    active.controls.answer(token, answer);
    this.nativePreviewChanged(id);
    return this.runningDetail(chat, active);
  }

  async interrupt(id: string, turnId: string, projectId?: string) {
    const chat = this.find(id, projectId);
    if (chat.qualifiedOpenAI) {
      const active = this.qualifiedRunning.get(id);
      requireThat(active?.turnId === turnId, 'CODEX_TURN_UNKNOWN', '未找到由此对话发起的活动回合。', 409);
      active.controller.abort();
      return this.qualifiedDetail(chat);
    }
    const active = this.running.get(id);
    requireThat(active?.controls, 'CODEX_TURN_UNKNOWN', '未找到由此对话发起的活动回合。', 409);
    await active.controls.interrupt(turnId);
    return this.runningDetail(chat, active);
  }

  async terminal(id: string, projectId?: string, cards?: CardReader) {
    const chat = this.find(id, projectId);
    requireThat(!chat.qualifiedOpenAI, 'CODEX_OPENAI_READ_ONLY', qualifiedReadOnly, 403);
    const nativeProjectPlan = this.canUseNativeProjectPlan(chat);
    const directory = this.inferenceDirectory(chat, nativeProjectPlan);
    const threadId = chat.threadId;
    const expected = chatModelName.safeParse(chat.model).data ?? codexChatModel;
    requireThat(threadId && chat.checkpoint, 'CODEX_HISTORY_UNVERIFIED', '请先在见岔完成可核验的首轮对话。', 403);
    const old = this.terminals.get(id);
    const stale = old?.state === 'idle' && old.directory &&
      (old.directory.path !== directory.path || old.directory.identity !== directory.identity);
    requireThat(!this.running.has(id) && (!old || old.state === 'offered' || old.state === 'expired' || stale),
      'CODEX_TURN_ACTIVE', '请先结束当前回合或终端接续。', 409);
    const owner = Symbol(id);
    let closed = false;
    let reader: CodexConnection | undefined;
    let preparing: CodexConnection | undefined;
    let prepared: PreparedTerminal | undefined;
    let driving: { connection: CodexConnection; turnId: string } | undefined;
    let resumedHistory: NativeThread | undefined;
    let beforeResume: string | null = null;
    const release = async () => {
      closed = true;
      try {
        const connection = prepared?.connection ?? preparing;
        if (connection) {
          await connection.close();
          if (resumedHistory) this.settleResume(chat, resumedHistory, beforeResume, prepared?.openSettings,
            prepared?.nativeProjectPlan ? lease.directory : undefined);
        }
      } finally {
        if (this.terminals.get(id)?.owner === owner) this.terminals.delete(id);
        await reader?.close();
      }
    };
    const lease: TerminalLease = { owner, state: 'offered', close: release };
    this.terminals.set(id, lease);
    try {
      if (old) await old.close();
      const handle = terminalProtocol(threadId, {
        initialize: async () => {
          requireThat(!reader && !closed, 'CODEX_TERMINAL_EXPIRED', '终端接续已结束。', 409);
          reader = this.connect();
          return reader.initialize(this.version);
        },
        query: async (method, params) => {
          requireThat(reader && !closed, 'CODEX_TERMINAL_EXPIRED', '终端接续已结束。', 409);
          if (!method.startsWith('thread/')) return reader.call(method, params);
          requireThat(!this.running.has(id), 'CODEX_HISTORY_UNAVAILABLE', '请在本轮结束后读取会话。', 409);
          const response = await reader.call(method, params);
          if (chat.handoff) {
            cards?.validate();
            this.requireCardHistory(this.find(id,projectId),undefined,undefined,cards);
          }
          requireThat(!this.running.has(id), 'CODEX_HISTORY_UNAVAILABLE', '请在本轮结束后读取会话。', 409);
          return terminalHistory(response, method, chat.rejectedModelTurnId);
        },
        resume: async () => {
          requireThat(!closed && lease.state === 'offered' && !this.running.has(id) && this.terminals.get(id) === lease,
            'CODEX_TURN_ACTIVE', '当前会话已被占用。', 409);
          lease.state = 'resuming';
          try {
            requireThat(!nativeProjectPlan || this.canUseNativeProjectPlan(chat), 'CODEX_PROJECT_CONTEXT_BLOCKED',
              '请移除本段对话的工作台材料后再接续。', 403);
            const directory = this.inferenceDirectory(chat, nativeProjectPlan);
            const cwd = directory.path;
            const connection = preparing = await this.inferenceConnection(chat, directory, expected, nativeProjectPlan);
            requireThat(!closed && this.terminals.get(id) === lease, 'CODEX_TERMINAL_EXPIRED', '终端接续已结束。', 409);
            requireThat(await connection.loggedIn(nativeProjectPlan), 'CODEX_LOGIN_REQUIRED', nativeProjectPlan ? nativeProjectPlanLogin : loginMessage, 401);
            requireThat(await connection.chatModel(expected), 'CODEX_MODEL_UNAVAILABLE', modelUnavailableMessage, 503);
            await this.verifiedHistory(connection, chat, threadId, false, undefined, expected, cards, nativeProjectPlan ? directory : undefined);
            this.requireCurrentDirectory(chat, directory, nativeProjectPlan);
            cards?.validate();
            beforeResume = chat.checkpoint;
            const result = await connection.call('thread/resume', { threadId, cwd, model: expected,
              ...(nativeProjectPlan ? nativeProjectPlanSettings : {}),
              ...(connection.derivedProfile ? { permissions: connection.derivedProfile } : {}) });
            if (chat.handoff) {
              cards?.validate();
              this.requireCardHistory(this.find(id,projectId),expected,undefined,cards);
            }
            connection.checkProfile(result);
            const opened = openResult.safeParse(result);
            requireThat(opened.success && opened.data.thread.id === threadId && opened.data.model === expected,
              'CODEX_THREAD_UNAVAILABLE', '无法核验终端接续的原生会话和模型。', 503);
            if (chat.projectId || chat.external || opened.data.cwd !== undefined) {
              requireThat(opened.data.cwd === cwd || (!chat.projectId && opened.data.cwd === realpathSync(cwd)), 'CODEX_CWD_MISMATCH', 'Codex 回报的工作目录与项目不符。', 503);
              if (chat.projectId) {
                if (chat.external) chat.lastExecutionCwd = cwd;
                else chat.nativeCwd = cwd;
                this.save();
              }
            }
            resumedHistory = opened.data.thread;
            lease.directory = directory;
            prepared = { connection, nativeProjectPlan, permissions: opened.data, openSettings: rolloutOpenSettings(result, cwd, expected, connection.recordedScope()) };
            lease.state = 'idle';
            return terminalHistory(result, 'thread/resume', chat.rejectedModelTurnId);
          } catch (error) {
            await preparing?.close();
            prepared = undefined;
            lease.state = 'offered';
            throw error;
          } finally {
            preparing = undefined;
          }
        },
        turn: async (text, clientUserMessageId, settings, notify, signal) => {
          requireThat(lease.state !== 'expired', 'CODEX_TERMINAL_DIRECTORY_CHANGED', '工作目录已更换或不可用，请在工作台重新生成终端接续命令。', 409);
          requireThat(!closed && lease.state === 'idle' && lease.directory && this.terminals.get(id) === lease,
            'CODEX_TERMINAL_EXPIRED', '终端接续已结束。', 409);
          let startedTurn: Turn | undefined;
          const native = prepared;
          if (native) requireTerminalPermissions(settings, native.permissions);
          prepared = undefined;
          try {
            await this.send(id, text, projectId, { owner, directory: lease.directory, prepared: native, clientUserMessageId, settings, notify, signal,
              started(connection, turn) {
                driving = { connection, turnId: turn.id };
                startedTurn = turn;
              },
            }, expected, false, cards);
          } catch (error) {
            if (native && resumedHistory) this.settleResume(chat, resumedHistory, beforeResume, native.openSettings,
              native.nativeProjectPlan ? lease.directory : undefined);
            if (error instanceof DomainError && ['PROJECT_DIRECTORY_CHANGED', 'PROJECT_DIRECTORY_UNAVAILABLE',
                'PROJECT_DIRECTORY_REQUIRED', 'CODEX_PROJECT_CONTEXT_BLOCKED', 'CODEX_PROJECT_SCOPE_CHANGED'].includes(error.code)) {
              lease.state = 'expired';
              const message = error.code === 'CODEX_PROJECT_SCOPE_CHANGED'
                ? '项目文件夹的访问范围已变化，请在工作台重新生成终端接续命令。'
                : '工作目录已更换或不可用，请在工作台重新生成终端接续命令。';
              throw new DomainError('CODEX_TERMINAL_DIRECTORY_CHANGED', message, 409);
            }
            throw error;
          }
          return { turn: startedTurn };
        },
        interrupt: async turnId => {
          requireThat(driving?.turnId === turnId && this.running.has(id),
            'CODEX_TURN_UNKNOWN', '找不到此终端发起的活动回合。', 409);
          return driving.connection.call('turn/interrupt', { threadId, turnId });
        },
      }, expected);
      const socket = await openTerminalSocket(handle, release);
      lease.close = socket.close;
      if (closed || this.closing || this.terminals.get(id) !== lease) {
        await socket.close();
        throw new DomainError('CODEX_TERMINAL_EXPIRED', '终端接续已结束。', 409);
      }
      return { command: ['codex', '--remote', terminalQuote(socket.url), 'resume', '--model', expected,
        terminalQuote(threadId)].join(' '), expiresAt: socket.expiresAt };
    } catch (error) {
      await release();
      throw error;
    }
  }

  private verifyConfirmedMaterials(chat: SavedChat, reader: CardReader, expected: ConfirmedMaterial[], parts?: QuestionPart[]) {
    const context = this.context(chat.id, reader.projectId, reader);
    const cardIds = new Set([
      ...context.pendingCards.map(card => card.cardId),
      ...context.pinnedCards.filter(card => !card.deleted).map(card => card.cardId),
      ...(parts ?? []).flatMap(part => typeof part === 'string' ? [] : [part.cardId]),
    ]);
    const objects = [...context.pendingObjects, ...context.pinnedObjects].filter(object => !object.deleted);
    const state = cardIds.size || objects.length ? reader.project() : undefined;
    const materials = new Map<string, ConfirmedMaterial>();
    if (state) {
      for (const id of cardIds) {
        const row = projectDisclosureMaterial(state, 'card', id);
        if (row) materials.set(materialKey(row.material), row.material);
      }
      for (const { kind, id } of objects) {
        const row = projectDisclosureMaterial(state, kind, id);
        if (row) materials.set(materialKey(row.material), row.material);
      }
    }
    for (const pdf of context.pinnedPdfs) if (!pdf.deleted) {
      const material = { kind: 'pdf' as const, id: pdf.assetId, version: pdf.version };
      materials.set(materialKey(material), material);
    }
    requireThat(materialFingerprint(materials.values()) === materialFingerprint(expected),
      'CODEX_DISCLOSURE_CHANGED', '本轮确认的外传材料已变化，请重新核对后发送。', 409);
    return state;
  }

  private async prepareCardTurn(chat: SavedChat, cards: CardReader | undefined, model: ChatModel, question: string, raisedCards:string[],
    imageLayout?:ImageLayout, questionParts?:QuestionPart[], confirmation?:ConfirmedMaterial[]): Promise<{input:string;context?: CardTurnContext;record?:CardTurn}> {
    const projectId = chat.projectId!;
    const pending = this.pendingObjects.get(chat.id) ?? [];
    if (chat.pinnedObjects?.length || pending.length)
      requireThat(cards && cards.projectId === projectId,'CODEX_SELECTION_BLOCKED','本轮缺少当前项目的选区读取权限。',403);
    if (cards || questionParts) requireThat(cards?.projectId === projectId,'CODEX_CARD_CONTEXT_BLOCKED','本轮缺少当前项目的卡片读取权限。',403);
    const confirmedState = confirmation && cards ? this.verifyConfirmedMaterials(chat, cards, confirmation, questionParts) : undefined;
    const inline = questionParts && cards?.resolveQuestion(questionParts,question);
    const pins = cards?.resolvePins(chat.pinnedCards ?? []);
    const deleted = new Set(pins?.cards.filter(pin => pin.deleted).map(pin => pin.cardId));
    const temporary = (this.pendingCards.get(chat.id) ?? []).filter(card => !deleted.has(card.cardId) && !inline?.deletedCards.has(card.cardId));
    const targets = [...pending,...(chat.pinnedObjects ?? [])];
    const resolve = (rows:CanvasChip[] = []) => rows.flatMap(row=>row.kind === 'image' ? [] : cards?.selection({kind:row.kind,id:row.id}) ?? []);
    const pendingObjects = resolve(pending), pinnedObjects = resolve(chat.pinnedObjects);
    const fixedSnapshot:FixedMaterial[] = [];
    if (cards) {
      const versions = new Map(pins?.available.map(card=>[card.cardId,card]));
      for (const row of pins?.cards ?? []) {
        const version = versions.get(row.cardId);
        fixedSnapshot.push({ ...row, kind:'card', projectId, ...(version && {titleVersion:version.titleVersion,bodyVersion:version.bodyVersion}) });
      }
      const pinnedImages = (chat.pinnedObjects ?? []).filter(row=>row.kind === 'image');
      const images = pinnedImages.length ? cards.imagePins(pinnedImages.map(row=>row.id)) : [];
      const objects = new Map([...pinnedObjects,...images].map(row => [row.kind+':'+row.id,row]));
      for (const row of chat.pinnedObjects ?? []) {
        const current = objects.get(row.kind+':'+row.id);
        fixedSnapshot.push(current ? {...row,projectId,title:current.title,version:current.version} : {...row,projectId,deleted:true});
      }
    }
    const resolvedPdfs:PinnedPdf[] = cards?.resolvePdfPins(chat.pinnedPdfs ?? []) ?? chat.pinnedPdfs ?? [];
    const pdfPins = resolvedPdfs.filter(pdf=>!pdf.deleted);
    if (cards) for (const pdf of resolvedPdfs) fixedSnapshot.push({...pdf,projectId,kind:'pdf'});
    const hasImages = targets.some(t=>t.kind === 'image') || [...pendingObjects,...pinnedObjects].some(t=>t.hasImages);
    const image = hasImages ? await cards?.images(targets,raisedCards,imageLayout,confirmedState) : undefined;
    if (hasImages && confirmation && cards) this.verifyConfirmedMaterials(chat, cards, confirmation, questionParts);
    const withObjects = pendingObjects.length + pinnedObjects.length > 0;
    if (withObjects) requireThat(this.host?.allowSyntheticSelection,'CODEX_SELECTION_BLOCKED',selectionUnavailable,403);
    const allow = this.host?.allowSyntheticCard, allowPdf = this.host?.allowSyntheticPdf;
    if (pdfPins.length) requireThat(allowPdf, 'CODEX_PDF_CONTEXT_BLOCKED',pdfUnavailable,403);
    const hasCards = Boolean(temporary.length || pins?.available.length || inline?.hasAvailable);
    // A received handoff can carry separately granted material even when all local inline cards are gone.
    const hasHandoffMaterials = chat.handoff?.grants.some(grant=>grant.kind === 'card' ? allow : allowPdf);
    const needsProjectContext = cards && (allow || allowPdf) && (!inline || hasHandoffMaterials);
    if (!image && !withObjects && !hasCards && !pdfPins.length && !needsProjectContext) {
      const input = inline ? inline.text + inline.context : question;
      const record:CardTurn | undefined = inline || fixedSnapshot.length ? {
        questionLength:(inline?.text ?? question).length,inputHash:hashText(input),attached:[],reads:[],metadataOnly:true,
        ...(fixedSnapshot.length && {fixedSnapshot}),
        ...(inline && {questionParts:inline.recorded,missingReferences:inline.missingReferences}),
      } : undefined;
      return record ? {input,record} : {input};
    }
    requireThat(cards && (allow || ((allowPdf || withObjects || image) && !hasCards)), 'CODEX_CARD_CONTEXT_BLOCKED', '本轮模型尚未获准读取项目卡片。', 403);
    const confirmedCardIds = new Set(confirmation?.flatMap(row => row.kind === 'card' ? [row.id] : []));
    const memberIds = new Set([...pendingObjects, ...pinnedObjects].flatMap(row => row.members.map(member => member.cardId)));
    const confirmed = confirmedState && {
      cards: confirmedState.cards.filter(card => confirmedCardIds.has(card.id)).map(card => ({
        cardId: card.id, reference: formatCardReference(projectId, card.id), title: card.title, titleVersion: card.versionId,
        bodyId: card.body.id, bodyVersion: card.body.versionId,
      })),
      attachments: new Map(confirmedState.cards
        .filter(card => confirmedCardIds.has(card.id) || memberIds.has(card.id))
        .map(card => [card.id, (card.attachments?.items ?? []).flatMap(item => {
          const pdf = cards.pdfMetadata(item.assetId);
          return pdf ? [{ assetId: pdf.assetId, version: pdf.version }] : [];
        })])),
    };
    const context = new CardTurnContext(cards,model,sample => this.host?.allowSyntheticCard?.(sample) === true,question,temporary,pins?.available,pdfPins,
      allowPdf ? sample => this.host?.allowSyntheticPdf?.(sample) === true : undefined,
      {pending:pendingObjects,pinned:pinnedObjects,allow:sample=>this.host?.allowSyntheticSelection?.(sample) === true},
      chat.handoff ? {reader:cards.forProject(chat.handoff.sourceProjectId),handoff:chat.handoff} : undefined, inline, confirmed);
    if (image) {
      context.setImage(image,this.host?.allowSyntheticImage);
      const temporaryImages = pending.filter(t=>t.kind === 'image' && (image.grant.images.some(i=>i.itemId === t.id) || image.grant.annotations?.some(i=>i.itemId === t.id)));
      if (temporaryImages.length) context.record.attachedObjects = [...(context.record.attachedObjects ?? []),...temporaryImages];
    }
    if (fixedSnapshot.length) context.record.fixedSnapshot = fixedSnapshot;
    return {input:context.input,context,record:context.record};
  }

  async send(id: string, text: string, projectId?: string, terminal?: TerminalTurn, selectedModel?: ChatModel, plan = false, cards?: CardReader,
    raisedCards:string[] = [], imageLayout?:ImageLayout, questionParts?:QuestionPart[], http?: {
      confirmedMaterials: ConfirmedMaterial[] | undefined;
      nativeRequestId?: string | undefined;
      approvalPolicy?: NativeProjectApprovalPolicy | undefined;
      onDispatchNotStarted: () => void;
    }) {
    const chat = this.findEntry(id, projectId);
    const confirmation = http && chat.external && projectId ? http.confirmedMaterials ?? [] : undefined;
    let dispatchAttempted = false;
    let newNativeProjectDispatch = false;
    try {
      this.loadCardHistory(chat);
      requireThat(!chat.qualifiedOpenAI, 'CODEX_OPENAI_READ_ONLY', qualifiedReadOnly, 403);
      requireThat(!http?.confirmedMaterials || confirmation, 'CODEX_DISCLOSURE_CHANGED', '目标已变化，请重新核对外部项目会话。', 409);
      if (!this.running.has(id) && chat.nativeProjectDispatch?.phase === 'opening') {
        await this.get(id, projectId);
        requireThat(this.find(id, projectId) === chat, 'CODEX_CONVERSATION_NOT_FOUND', '找不到这段见岔对话。', 404);
      }
      const requestId = http?.nativeRequestId;
      const approvalPolicy = http?.approvalPolicy;
      const pending = chat.nativeProjectDispatch;
      const receipt = chat.nativeProjectReceipt;
      const previous = pending?.clientId === requestId ? pending : receipt?.requestId === requestId ? receipt : undefined;
      if (requestId && previous) {
        requireThat(previous.inputHash === hashText(text), 'CODEX_DISPATCH_INPUT_CHANGED', '该发送记录对应另一条消息。请重新读取对话。', 409);
        const defaultPolicy = nativeProjectPlanSettings.approvalPolicy;
        requireThat((previous.approvalPolicy ?? defaultPolicy) === (approvalPolicy ?? defaultPolicy),
          'CODEX_DISPATCH_PERMISSION_CHANGED', '该发送记录对应另一项权限。请重新读取对话。', 409);
        if (previous === receipt) return this.get(id, projectId);
      }

      const projectTurn = !terminal && !questionParts && !imageLayout && this.canUseNativeProjectPlan(chat);
      requireThat(!approvalPolicy || (requestId && projectTurn), 'CODEX_PERMISSION_UNAVAILABLE',
        '当前回合无法核验所选权限，请移除本轮材料或恢复默认发送设置。', 409);
      newNativeProjectDispatch = !!requestId && projectTurn && !pending && !this.running.has(id);
      return await this.sendTurn(chat, text, terminal, selectedModel, plan, cards, raisedCards, imageLayout, questionParts, confirmation,
        () => { dispatchAttempted = true; }, requestId, approvalPolicy);
    } catch (error) {
      const nativeProjectPreflight = newNativeProjectDispatch && !chat.nativeProjectDispatch;
      if (!dispatchAttempted && (confirmation || nativeProjectPreflight)) {
        if (error instanceof DomainError) {
          if (error.status === 503) {
            // Keep the original preflight error when the request has a native dispatch identity.
            if (nativeProjectPreflight) http?.onDispatchNotStarted();
            else if (!knownExternalSendRejections.has(error.code)) {
              const message = error.code === 'CODEX_TIMEOUT' ? '本机 Codex 在发送前等待超时，本轮未发送。请重试。' : error.message;
              throw new DomainError('CODEX_DISPATCH_NOT_STARTED', message, error.status, error.details);
            }
          }
        } else if (error instanceof Error && !(error instanceof SyntaxError || error instanceof ZodError)) {
          // The HTTP error handler otherwise maps unexpected errors during preparation to SAVE_FAILED.
          throw new DomainError('CODEX_DISPATCH_NOT_STARTED', '发送准备失败，本轮未发送。请重试。', 503);
        }
      } else if (http && !projectId && chat.external && !dispatchAttempted && error instanceof DomainError &&
          error.status === 503 && error.code === 'CODEX_TIMEOUT') {
        http.onDispatchNotStarted();
      }
      throw error;
    }
  }

  private async sendTurn(chat: SavedChat, text: string, terminal: TerminalTurn | undefined, selectedModel: ChatModel | undefined,
    plan: boolean, cards: CardReader | undefined, raisedCards: string[], imageLayout: ImageLayout | undefined,
    questionParts: QuestionPart[] | undefined, confirmation: ConfirmedMaterial[] | undefined, beforeDispatch: () => void,
    nativeRequestId?: string, approvalPolicy?: NativeProjectApprovalPolicy) {
    const { id, projectId } = chat;
    if (chat.nativeProjectDispatch && !this.running.has(id)) {
      if (chat.unverifiedResult) throw blockedNativeHistory();
      throw nativeDispatchUnknown();
    }
    const nativeProjectPlan = !questionParts && !imageLayout && this.canUseNativeProjectPlan(chat);
    const directory = terminal?.directory ?? this.inferenceDirectory(chat, nativeProjectPlan);
    const cwd = directory.path;
    const expected = selectedModel ?? chatModelName.safeParse(chat.model).data ?? codexChatModel;
    const lease = this.terminals.get(id);
    const existing = this.running.get(id);
    requireThat(!existing, 'CODEX_TURN_ACTIVE', existing?.controls?.hasPendingApproval() ? '请先处理待批准请求。' : '请等待当前回合结束。', 409);
    requireThat(lease?.state !== 'resuming', 'CODEX_TURN_ACTIVE', '请等待终端恢复当前会话。', 409);
    const active: RunningChat = { expectedModel: expected, plan,
      ...(nativeProjectPlan && { nativeProjectPlan: { cwd, ...(approvalPolicy && { approvalPolicy }) } }),
      messages: [], previousTurnIds: [], agentMessages: new Map(), nativeOrder: new Map(), usageUpdates: [],
      ...(!terminal && { contextUsage: { compactions: new Set<string>(), compacting: new Set<string>() } }) };
    this.running.set(id, active);
    this.confirmedContext.delete(id);
    this.errors.delete(id);
    let connection = terminal?.prepared?.connection;
    let turn: (Turn & { items: [] }) | undefined;
    let confirmedTurnCwd: string | undefined;
    let confirmedPrivateCwd: string | undefined;
    let reopenedTerminal: { history: NativeThread; checkpoint: string | null } | undefined;
    let previousNativeHistory: NativeThread | undefined;
    let verifiedPermissions: ReturnType<CodexConnection['checkProfile']>;
    let rerouteDeadline: ReturnType<typeof setTimeout> | undefined;
    let beginFinish: () => void = () => {};
    const terminalEvents: { method: string; params: unknown }[] = [];
    let earlyEvents: { method: string; params: unknown }[] | undefined;
    const earlyTextItems = new Set<string>();
    let earlyRerouteId: string | undefined;
    const priorNativeThread = { threadId: chat.threadId, model: chat.model, nativeCwd: chat.nativeCwd, derivedReadOnly: chat.derivedReadOnly,
      nativeProjectDirectoryIdentity: chat.nativeProjectDirectoryIdentity };
    let journaledNative = false;
    let attemptedNativeFrame = false;
    let opening: NativeProjectDispatch | undefined;
    const readyToFinish = new Promise<void>(resolve => { beginFinish = () => { active.cardTools?.cancelReads(); resolve(); }; });
    const rememberOrder = (turnId: string, kind: 'text' | 'tool' | 'approval', itemId: string) => {
      const key = nativeOrderKey(turnId, kind, itemId);
      if (!active.nativeOrder.has(key)) active.nativeOrder.set(key, active.nativeOrder.size + 1);
    };
    const rejectModelTurn = (turnId: string) => {
      active.cardTools?.cancelReads();
      active.controls?.stop();
      active.rejectedModelTurnId = turnId;
      this.nativePreviewChanged(id, true);
      this.saveModelRejection(chat, turnId, active.previousTurnIds.at(-1) ?? null);
      // Give turn/completed a short window even if the interrupt RPC fails or never replies.
      rerouteDeadline = setTimeout(beginFinish, rerouteGraceMs);
    };
    try {
      if (!terminal && lease && (lease.state === 'idle' || lease.state === 'expired' || selectedModel && selectedModel !== chat.model)) await lease.close();
      const onEvent = (method: string, params: unknown) => {
        active.cardTools?.observe(method, params);
        active.controls?.observe(method, params);
        if (method === 'serverRequest/resolved' && active.streaming) this.nativePreviewChanged(id);
        if (method === 'model/rerouted') {
          const reroute = modelRerouted.safeParse(params);
          if (!reroute.success || reroute.data.threadId !== chat.threadId || reroute.data.toModel === expected) return;
          const { threadId, turnId } = reroute.data;
          if (turn) {
            if (turn.id !== turnId || active.rejectedModelTurnId) return;
            rejectModelTurn(turnId);
          } else {
            if (!earlyEvents || earlyRerouteId || active.previousTurnIds.at(-1) === turnId) return;
            // A missing start reply must not delay an interrupt requested after dispatch.
            earlyRerouteId = turnId;
          }
          void connection?.call('turn/interrupt', { threadId, turnId }).catch(() => {});
          return;
        }
        const terminalContent = terminal && (method === 'turn/completed' ||
          method === 'item/started' || method === 'item/completed');
        const itemEvent = method === 'item/started' || method === 'item/completed';
        const tool = itemEvent ? nativeToolEvent.safeParse(params).data : undefined;
        const agent = method === 'item/started' ? startedAgentItem.safeParse(params).data : undefined;
        const delta = method === 'item/agentMessage/delta' ? agentDelta.safeParse(params).data : undefined;
        const completedTool = method === 'item/completed';
        const hasToolStatus = completedTool ? ['completed', 'failed', 'declined'].includes(tool?.item.status ?? '') : tool?.item.status === 'inProgress';
        if (tool && hasToolStatus && tool.threadId === chat.threadId && (!turn || tool.turnId === turn.id))
          rememberOrder(tool.turnId, 'tool', tool.item.id);
        if (!turn) {
          if (agent && agent.threadId === chat.threadId) earlyTextItems.add(nativeOrderKey(agent.turnId, 'text', agent.item.id));
          if (delta?.delta && delta.threadId === chat.threadId && earlyTextItems.has(nativeOrderKey(delta.turnId, 'text', delta.itemId)))
            rememberOrder(delta.turnId, 'text', delta.itemId);
          if (terminalContent || method === 'turn/completed' || method === 'item/completed' || method === 'item/started' ||
              method === 'item/agentMessage/delta' || method === 'thread/tokenUsage/updated')
            earlyEvents?.push({ method, params });
          return;
        }
        const streaming = active.streaming;
        if (streaming && !streaming.ended && !active.unconfirmedStart && !active.completedTurn && !active.rejectedModelTurnId &&
            itemEvent) {
          if (tool && hasToolStatus && tool.threadId === chat.threadId && tool.turnId === turn.id) {
            const key = 'tool-' + tool.item.id;
            const previous = streaming.items.get(key);
            if (!previous || previous.kind === 'tool' && previous.item.type === tool.item.type && !previous.completed && completedTool) {
              streaming.items.set(key, { kind: 'tool', item: tool.item, completed: completedTool });
              this.nativePreviewChanged(id);
            }
          }
          if (agent) {
            const key = 'text-' + agent.item.id;
            if (agent.threadId === chat.threadId && agent.turnId === turn.id && !streaming.items.has(key))
              streaming.items.set(key, { kind: 'text', id: agent.item.id, text: '' });
          }
        }
        if (method === 'item/agentMessage/delta' && streaming && !streaming.ended && !active.unconfirmedStart && !active.rejectedModelTurnId && !active.completedTurn) {
          if (delta && delta.threadId === chat.threadId && delta.turnId === turn.id) {
            const { itemId, delta: text } = delta;
            const previous = streaming.items.get('text-' + itemId);
            if (previous?.kind === 'text' && text) {
              rememberOrder(turn.id, 'text', itemId);
              previous.text += text;
              streaming.receivedCharacters += [...text].length;
              this.nativePreviewChanged(id);
            }
          }
          return;
        }
        if (method === 'thread/tokenUsage/updated') {
          const usage = contextUsageNotification.safeParse(params).data;
          const scope = usage ?? (active.contextUsage && contextUsageScope.safeParse(params).data);
          if (scope && scope.threadId === chat.threadId && scope.turnId === turn.id) {
            const report = usage?.tokenUsage;
            if (report && report.modelContextWindow !== null)
              active.usageUpdates.push({ ...report, modelContextWindow: report.modelContextWindow });
            const observed = active.contextUsage;
            if (observed && !active.unconfirmedStart && !active.completedTurn && !active.streaming?.ended && !active.rejectedModelTurnId &&
                !(observed.checked?.usage && observed.checked.report === observed.report && isDeepStrictEqual(observed.report, report))) {
              if (report) observed.report = report;
              else delete observed.report;
              this.nativePreviewChanged(id, !report || report.modelContextWindow === null);
            }
          }
        }
        if (active.contextUsage && !active.unconfirmedStart && !active.completedTurn && !active.streaming?.ended &&
            !active.rejectedModelTurnId && (method === 'item/started' || method === 'item/completed')) {
          const context = active.contextUsage;
          const compaction = contextCompactionItem.safeParse(params).data;
          if (compaction && compaction.threadId === chat.threadId && compaction.turnId === turn.id) {
            const itemId = compaction.item.id;
            if (!context.compactions.has(itemId)) {
              delete context.report;
              context.compactions.add(itemId);
              if (method === 'item/started') context.compacting.add(itemId);
              this.nativePreviewChanged(id, true);
            } else if (method === 'item/completed' && context.compacting.delete(itemId)) {
              this.nativePreviewChanged(id, true);
            }
          }
        }
        if (terminalContent) {
          const event = z.object({ threadId: z.string(), turnId: z.string().optional(),
            turn: z.object({id: z.string()}).optional(), item: z.object({type: z.string()}).optional() }).safeParse(params);
          if (event.success && event.data.threadId === chat.threadId) {
            const eventTurn = event.data.turn?.id ?? event.data.turnId;
            if (eventTurn === turn.id && (!event.data.item || ['userMessage', 'agentMessage'].includes(event.data.item.type)))
              terminalEvents.push({ method, params });
          }
        }
        if (method === 'item/completed') {
          const message = completedTextItem.safeParse(params);
          if (message.success && message.data.threadId === chat.threadId && message.data.turnId === turn.id) {
            const { item } = message.data;
            if (item.type === 'agentMessage') active.agentMessages.set(item.id, item);
            else if (item.content[0].text === active.question?.text && item.content[1]?.url === active.cardContext?.image?.url) active.userMessageId = item.id;
          }
        }
        // Keep terminal content buffered until native history confirms the turn's final status.
        if (method === 'turn/completed') {
          const completed = matchingCompletion(params, chat.threadId, turn.id);
          if (completed) {
            active.controls?.stop();
            active.completedTurn = completed;
            this.nativePreviewChanged(id, true);
            beginFinish();
          }
        }
      };
      if (chat.handoff) {
        this.requireCardHistory(chat,expected,undefined,cards);
        if (!chat.checkpoint) text += '\n\n【交接说明】\n'+chat.handoff.text;
      }
      const question = text;
      if (!terminal && chat.projectId && !nativeProjectPlan) {
        const prepared = await this.prepareCardTurn(chat,cards,expected,question,raisedCards,imageLayout,questionParts,confirmation);
        active.cardContext = prepared.context;
        active.cardRecord = prepared.record;
        text = prepared.input;
      }
      if (active.cardContext) {
        const receipts: CardToolReceipt[] = active.cardToolReceipts = [];
        active.cardTools = await openCardTools(() => active.cardContext!, () => {
          if (this.closing || !turn || !chat.threadId || this.running.get(id) !== active || !active.controls?.acceptsTools(turn.id) ||
              active.completedTurn || active.rejectedModelTurnId) return;
          try { this.requireCurrentDirectory(chat, directory); } catch { return; }
          return { thread: chat.threadId, turn: turn.id, model: expected };
        }, receipts, () => {
          active.cardContext!.reauthorize();
          this.requireCardHistory(chat,expected,active.recordingStart?.checkpoint,cards);
          this.saveCardHistory(chat);
        });
      }
      if (terminal) {
        requireThat(!terminal.prepared || terminal.prepared.nativeProjectPlan === nativeProjectPlan, 'CODEX_PROJECT_CONTEXT_BLOCKED',
          '对话材料或工作目录已变化，请重新接续。', 403);
        this.requireCurrentDirectory(chat, directory, nativeProjectPlan);
      }
      if (connection) {
        connection.observe(onEvent, beginFinish);
      } else {
        connection = await this.inferenceConnection(chat, directory, expected, nativeProjectPlan, onEvent, beginFinish, active.cardTools);
      }
      requireThat(await connection.loggedIn(nativeProjectPlan), 'CODEX_LOGIN_REQUIRED', nativeProjectPlan ? nativeProjectPlanLogin : loginMessage, 401);
      const model = await connection.chatModel(expected);
      requireThat(model, 'CODEX_MODEL_UNAVAILABLE', `当前 Codex 模型列表未提供 ${expected}。`, 503);
      if (plan) {
        const presets = z.object({ data: z.array(z.object({ mode: z.string().nullish(), model: z.string().nullish() })) })
          .safeParse(await connection.call('collaborationMode/list', {}));
        requireThat(presets.success && presets.data.data.some(preset => preset.mode === 'plan' && (!preset.model || preset.model === expected)),
          'CODEX_PLAN_UNAVAILABLE', `当前原生 Codex 未提供适用于 ${expected} 的计划模式。`, 409);
      }
      active.openSettings = terminal?.prepared?.openSettings;
      const effort = terminal?.settings.effort;
      if (effort) active.effort = effort;
      requireThat(!effort || effort === model.defaultReasoningEffort ||
        model.supportedReasoningEfforts.some(option => option.reasoningEffort === effort),
      'CODEX_TERMINAL_PARAMS', `当前 ${expected} 模型不支持所选推理强度。`, 400);
      const previous = chat.threadId;
      if (previous) {
        const { history, start } = await this.verifiedHistory(connection, chat, previous, Boolean(terminal?.prepared),
          terminal?.prepared?.openSettings, expected, cards, nativeProjectPlan ? directory : undefined);
        active.recordingStart = start;
        if (active.nativeProjectPlan && history.path) {
          active.nativeProjectPlan.path = history.path;
          previousNativeHistory = history;
        }
        const sources = new Map<string, { server_name: string; tool_name: string; first_turn_id: string }>();
        for (const prior of history.turns) for (const tool of chat.cardTurns?.[prior.id]?.tools ?? [])
          if (!sources.has(tool)) sources.set(tool, { server_name: 'forkwise_cards', tool_name: tool, first_turn_id: prior.id });
        active.priorToolSources = [...sources.values()];
        const previousCardRecord = chat.cardTurns?.[history.turns.at(-1)?.id ?? ''];
        active.previousCardTools = !!previousCardRecord && !previousCardRecord.metadataOnly;
        active.messages = this.historyMessages(chat, history);
        active.previousTurnIds = history.turns.map(turn => turn.id);
      }
      if (!terminal?.prepared) {
        const checkpoint = chat.checkpoint;
        this.requireCurrentDirectory(chat, directory, nativeProjectPlan);
        requireThat(approvalPolicy !== 'never' || connection.canVerifyNativeProjectPermissions, 'CODEX_PERMISSION_UNAVAILABLE',
          '当前 Codex 无法核验所选权限，本轮未发送。', 409);
        if (previous && previousNativeHistory?.path && active.recordingStart && nativeRequestId && approvalPolicy &&
            connection.canVerifyNativeProjectPermissions && connection.projectPlanScope) {
          this.requireNativeProjectScope(connection, directory);
          opening = { phase: 'opening', threadId: previous, clientId: nativeRequestId, inputHash: hashText(text),
            model: expected, openingModel: chatModelName.safeParse(previousNativeHistory.model).data, previousTurnIds: active.previousTurnIds,
            start: active.recordingStart, cwd, directoryIdentity: directory.identity, scopeHash: nativeProjectScopeHash(connection.projectPlanScope),
            path: previousNativeHistory.path, instructionSources: false, approvalPolicy };
          chat.nativeProjectDispatch = opening;
          try { this.save(); } catch {
            opening = undefined;
            delete chat.nativeProjectDispatch;
            throw new DomainError('CODEX_DISPATCH_NOT_STARTED', '发送准备失败，本轮未发送。请重试。', 503);
          }
        }
        const result = await connection.call(previous ? 'thread/resume' : 'thread/start', {
          ...(previous ? { threadId: previous, excludeTurns: true } : {}),
          cwd, model: expected, ...(nativeProjectPlan ? nativeProjectPlanSettings : {}),
          ...(approvalPolicy && { approvalPolicy }),
          ...(connection.derivedProfile ? { permissions: connection.derivedProfile } : {}),
        });
        verifiedPermissions = connection.checkProfile(result, approvalPolicy);
        const opened = openResult.safeParse(result);
        requireThat(opened.success && (!previous || opened.data.thread.id === previous),
          'CODEX_THREAD_UNAVAILABLE', '无法启动或恢复这段原生 Codex 会话。', 503);
        if (!previous) {
          const fresh = opened.data.thread;
          requireThat(fresh.turns.length === 0 && !this.chats.some(other => other.threadId === fresh.id),
            'CODEX_THREAD_NOT_NEW', 'Codex 未返回独立的空会话，本轮未发送。', 503);
        }
        requireThat(opened.data.model === expected, 'CODEX_MODEL_MISMATCH',
          `见岔只允许 ${expected}，本轮未发送。`, 503);
        if (!chat.projectId && (opened.data.cwd === this.cwd || opened.data.cwd === realpathSync(this.cwd))) confirmedPrivateCwd = this.cwd;
        if (chat.projectId || chat.external || opened.data.cwd !== undefined) {
          requireThat(opened.data.cwd === cwd || (!chat.projectId && opened.data.cwd === realpathSync(cwd)), 'CODEX_CWD_MISMATCH', 'Codex 回报的工作目录与项目不符。', 503);
          confirmedTurnCwd = opened.data.cwd;
          if (chat.projectId) {
            if (chat.external) chat.lastExecutionCwd = cwd;
            else chat.nativeCwd = cwd;
          }
        }
        active.openSettings = rolloutOpenSettings(result, cwd, expected, connection.recordedScope());
        if (terminal) {
          reopenedTerminal = { history: opened.data.thread, checkpoint };
          requireTerminalPermissions(terminal.settings, opened.data);
        }
        if (!previous) {
          // The native writer may defer creating a new rollout until there is input.
          active.recordingStart = { size: 0, checkpoint: digest(Buffer.alloc(0)) };
          const { thread: { path, source, originator, cliVersion, historyMode }, cwd, modelProvider } = opened.data;
          if (active.nativeProjectPlan && path) active.nativeProjectPlan.path = path;
          if (path && typeof source === 'string' && cwd && modelProvider && originator && cliVersion && historyMode &&
              !lstatSync(path, { throwIfNoEntry: false })) {
            active.createdRecording = { model: expected, path, cwd, source: source === 'appServer' ? 'mcp' : source,
              modelProvider, originator, cliVersion, historyMode };
          }
        }
        if (!terminal && !nativeProjectPlan && (confirmation || this.hasWorkbenchContext(chat) || questionParts)) {
          const prepared = await this.prepareCardTurn(chat,cards,expected,question,raisedCards,imageLayout,questionParts,confirmation);
          requireThat(Boolean(prepared.context) === Boolean(active.cardTools),'CODEX_CARD_CONTEXT_CHANGED','取材期间可用材料已变更，请重新发送。',409);
          active.cardContext = prepared.context;
          active.cardRecord = prepared.record;
          text = prepared.input;
        }
        requireThat(!nativeProjectPlan || !this.hasWorkbenchContext(chat), 'CODEX_CARD_CONTEXT_CHANGED',
          '本轮材料已变更，请重新发送。', 409);
        if (nativeProjectPlan) this.requireNativeProjectScope(connection, directory);
        active.cardContext?.reauthorize();
        chat.threadId = opened.data.thread.id;
        chat.model = opened.data.model;
        if (connection.derivedProfile) chat.derivedReadOnly = true;
        else delete chat.derivedReadOnly;
        if (!nativeProjectPlan) this.save();
      }
      terminal?.signal.throwIfAborted();
      if (active.nativeProjectPlan) {
        active.nativeProjectPlan.verifiedInstructionSources = connection.projectPlanHasInstructionSources;
        if (connection.canWitnessNativeProjectThread(chat.threadId!))
          active.nativeProjectPlan.rolloutVersion = nativeProjectRolloutVersion;
        if (!terminal && connection.canWitnessNativeProjectThread(chat.threadId!)) {
          if (previousNativeHistory) {
            // thread/resume has acquired the writer since our first read.
            // Recheck the projection and the entire rollout under that writer.
            const held = await this.read(connection, chat.threadId!);
            const start = active.recordingStart!;
            if (!connection.canWitnessNativeProjectThread(held.id) || held.status.type !== 'idle' || held.cwd !== cwd ||
                held.path !== previousNativeHistory.path || !isDeepStrictEqual(held.turns, previousNativeHistory.turns))
              throw blockedNativeHistory();
            const bytes = recording(held), checkpoint = digest(bytes);
            if (checkpoint !== start.checkpoint &&
                !repeatsNativeProjectSettings(bytes, start.checkpoint, held.id, expected, cwd, connection.projectPlanScope!, approvalPolicy))
              throw blockedNativeHistory();
            active.nativeProjectPlan.ownedStart = { size: bytes.length, checkpoint };
          } else active.nativeProjectPlan.ownedStart = active.recordingStart!;
        }
      }
      requireThat(approvalPolicy !== 'never' || active.nativeProjectPlan?.ownedStart, 'CODEX_PERMISSION_UNAVAILABLE',
        '当前 Codex 无法核验所选权限，本轮未发送。', 409);
      if (active.nativeProjectPlan && !active.nativeProjectPlan.ownedStart) delete active.nativeProjectPlan.approvalPolicy;
      earlyEvents = [];
      if (!terminal) {
        const native = connection;
        const threadId = chat.threadId!;
        // A verified default profile does not bound an elevated one-shot command or file grant.
        active.controls = new TurnControls(threadId, !nativeProjectPlan && this.host?.allowSyntheticTools?.(cwd, expected) === true,
          turnId => {
            active.cardTools?.cancelReads();
            return native.call('turn/interrupt', { threadId, turnId });
          }, { turn: confirmedTurnCwd, privateChat: confirmedPrivateCwd }, receipt => {
            const approvalOrder = active.nativeOrder.get(nativeOrderKey(receipt.turnId, 'approval', 'approval-' + receipt.id));
            const preceding = approvalOrder === undefined ? undefined
              : nativeItemAnchors(active, receipt.turnId).findLast(anchor => anchor.order < approvalOrder);
            this.saveApproval(chat, { ...receipt, ...(preceding && { afterItemId: preceding.itemId }), nativeOrder: approvalOrder });
          });
        native.onRequest = request => {
          if (active.cardTools?.approve(request)) return;
          const observed = active.controls!.request(request);
          if (observed) rememberOrder(observed.turnId, observed.kind, observed.itemId);
          if (active.streaming) this.nativePreviewChanged(id);
        };
      }
      this.requireCurrentDirectory(chat, directory, nativeProjectPlan);
      requireThat(!nativeProjectPlan || !this.hasWorkbenchContext(chat), 'CODEX_CARD_CONTEXT_CHANGED',
        '本轮材料已变更，请重新发送。', 409);
      cards?.validate();
      this.requireCardHistory(chat,expected,active.recordingStart?.checkpoint,cards);
      if (confirmation && cards) this.verifyConfirmedMaterials(chat, cards, confirmation, questionParts);
      active.question = { id: randomUUID(), role: 'user', text };
      const record = active.cardRecord;
      const clientUserMessageId = record?.metadataOnly ? active.question.id
        : terminal?.clientUserMessageId ?? (nativeProjectPlan ? nativeRequestId ?? active.question.id : undefined);
      if (record) {
        active.cardContext?.reauthorize();
        const objects = this.pendingObjects.get(id);
        if (objects) this.attemptedObjects.set(record,objects);
        const pending = this.pendingCards.get(id);
        if (pending) this.attemptedCards.set(record, pending);
        const dispatches = chat.cardDispatches ??= [];
        dispatches.push({ threadId: chat.threadId!, before: active.recordingStart!.checkpoint, count: active.previousTurnIds.length,
          predecessor: active.previousTurnIds.at(-1) ?? null, record,
          ...(record.metadataOnly ? {textDispatch:{clientId:active.question.id,beforeSize:active.recordingStart!.size}} : {}) });
        try { this.saveCardHistory(chat); this.save(); } catch (error) { dispatches.pop(); throw error; }
      }
      if (active.nativeProjectPlan) {
        this.requireNativeProjectScope(connection, directory);
        const start = active.recordingStart!;
        chat.nativeProjectDispatch = { threadId: chat.threadId!, clientId: clientUserMessageId!, inputHash: hashText(text),
          model: expected, previousTurnIds: active.previousTurnIds, start: { size: start.size, checkpoint: start.checkpoint },
          cwd, directoryIdentity: directory.identity, scopeHash: nativeProjectScopeHash(connection.projectPlanScope!),
          path: active.nativeProjectPlan.path, instructionSources: connection.projectPlanHasInstructionSources,
          rolloutVersion: active.nativeProjectPlan.rolloutVersion, approvalPolicy: active.nativeProjectPlan.approvalPolicy };
        chat.nativeProjectDirectoryIdentity = directory.identity;
        try { this.save(); } catch {
          if (opening) chat.nativeProjectDispatch = opening;
          else delete chat.nativeProjectDispatch;
          throw new DomainError('CODEX_DISPATCH_NOT_STARTED', '发送准备失败，本轮未发送。请重试。', 503);
        }
        journaledNative = true;
      }
      beforeDispatch();
      attemptedNativeFrame = journaledNative;
      const response = await connection.call('turn/start', { threadId: chat.threadId, model: expected,
        ...(plan ? { collaborationMode: { mode: 'plan', settings: { model: expected, reasoning_effort: null, developer_instructions: null } } } : {}),
        ...(clientUserMessageId ? { clientUserMessageId } : {}),
        ...(effort ? { effort } : {}),
        input: [{ type: 'text', text, text_elements: [] }, ...(active.cardContext?.image ? [{type:'image',url:active.cardContext.image.url,detail:'original'}] : [])] });
      const started = z.object({ turn: z.object({ id: z.string(), status: z.string() }) }).safeParse(response);
      requireThat(started.success, 'CODEX_TURN_UNKNOWN', '无法确认发送结果，请重新读取会话后再试。', 503);
      turn = { id: started.data.turn.id, status: 'inProgress', items: [] };
      const verifiedStart = started.data.turn.status === 'inProgress' && !!turn.id.trim() && !active.previousTurnIds.includes(turn.id);
      if (!verifiedStart) active.unconfirmedStart = true;
      if (!approvalPolicy && !terminal && verifiedPermissions && chat.threadId && verifiedStart) {
        active.nativeProjectPermissions = { ...verifiedPermissions, threadId: chat.threadId, turnId: turn.id };
      }
      if (chat.nativeProjectDispatch) {
        chat.nativeProjectDispatch.turnId = turn.id;
        try { this.save(); } catch { /* The durable client input identity can still reconcile this turn. */ }
      }
      if (record) {
        (chat.cardTurns ??= {})[turn.id] = record;
        this.pendingCards.delete(id);
        this.pendingObjects.delete(id);
        chat.cardDispatches = chat.cardDispatches?.filter(dispatch => dispatch.record !== record);
        if (!chat.cardDispatches?.length) delete chat.cardDispatches;
        // The pre-dispatch journal already binds the exact input. Finish still tracks this accepted native turn.
        try { this.saveCardHistory(chat); this.save(); } catch { this.errors.set(id, { message: pendingCardReceipt }); }
      }
      if (!terminal) {
        this.pendingCards.delete(id);
        this.pendingObjects.delete(id);
        const writer = connection, threadId = chat.threadId!, turnId = turn.id;
        active.streaming = { writer, turnId, revision: this.previewRevision, items: new Map(), receivedCharacters: 0, rejectModel: () => {
          rejectModelTurn(turnId);
          void writer.call('turn/interrupt', { threadId, turnId }).catch(() => {});
        } };
        this.nativePreviewChanged(id);
      }
      active.controls?.started(turn.id);
      if (earlyRerouteId === turn.id) rejectModelTurn(turn.id);
      terminal?.started(connection, turn);
      terminal?.notify('turn/started', { threadId: chat.threadId, turn });
      for (const event of earlyEvents) onEvent(event.method, event.params);
      earlyEvents = undefined;
      void this.finish(chat, active, connection, readyToFinish, turn, clientUserMessageId).then(verified => {
        if (terminal && verified) {
          const completion = terminalEvents.find(event => event.method === 'turn/completed' &&
            matchingCompletion(event.params, chat.threadId, verified.id)?.status === verified.status);
          for (const event of terminalEvents) {
            if (event.method !== 'turn/completed') terminal.notify(event.method, event.params);
          }
          terminal.notify('turn/completed', completion?.params ?? { threadId: chat.threadId, turn: {
            id: verified.id, status: verified.status, error: verified.error ?? null, itemsView: 'summary',
            items: [verified.items.find(item => item.type === 'userMessage'),
              verified.items.findLast(item => item.type === 'agentMessage')].filter(item => item !== undefined),
          } });
        } else if (terminal) {
          terminal.notify('error', { threadId: chat.threadId, turnId: started.data.turn.id, willRetry: false,
            error: { message: '见岔未能核验本轮结果。请回到右栏查看。', codexErrorInfo: null, additionalDetails: null } });
          if (lease?.owner === terminal.owner) void lease.close().catch(() => {});
        }
      }).finally(() => clearTimeout(rerouteDeadline));
      return this.runningDetail(chat, active);
    } catch (error) {
      active.controls?.stop();
      await active.cardTools?.close();
      if (connection) await connection.close();
      // A reroute can arrive while the connection drains after a failed start.
      if (!turn && earlyRerouteId) {
        let status: string | undefined;
        for (const event of earlyEvents ?? []) {
          if (event.method !== 'turn/completed') continue;
          const completed = matchingCompletion(event.params, chat.threadId, earlyRerouteId);
          if (completed) status = completed.status;
        }
        this.saveModelRejection(chat, earlyRerouteId, active.previousTurnIds.at(-1) ?? null, status);
      }
      if (reopenedTerminal) this.settleResume(chat, reopenedTerminal.history, reopenedTerminal.checkpoint,
        active.openSettings, nativeProjectPlan ? directory : undefined);
      clearTimeout(rerouteDeadline);
      this.running.delete(id);
      this.nativePreviewChanged(id, true);
      const rejection = error instanceof DomainError && error.code === 'CODEX_DISPATCH_NOT_STARTED' ? error : undefined;
      if (opening && !turn && !earlyRerouteId && (!attemptedNativeFrame || rejection)) {
        const previous = { ...chat };
        Object.assign(chat, priorNativeThread, { nativeProjectDispatch: opening });
        try { this.save(); } catch { Object.assign(chat, previous); throw nativeDispatchUnknown(); }
        await this.get(id, projectId).catch(() => {});
        throw error;
      }
      if (journaledNative && !turn && !earlyRerouteId) {
        if (attemptedNativeFrame && !rejection)
          throw nativeDispatchUnknown();
        const previous = { ...chat };
        const dispatch = chat.nativeProjectDispatch!;
        delete chat.nativeProjectDispatch;
        Object.assign(chat, priorNativeThread);
        chat.nativeProjectReceipt = { requestId: dispatch.clientId, inputHash: dispatch.inputHash, status: 'not-sent',
          message: rejection?.message ?? '本轮未发送。请重试。', approvalPolicy: dispatch.approvalPolicy };
        try { this.save(); } catch (saveError) {
          Object.assign(chat, previous);
          throw nativeDispatchUnknown();
        }
      }
      if (nativeProjectPlan && !journaledNative) Object.assign(chat, priorNativeThread);
      throw error;
    }
  }

  private async witnessNativeRecording(thread: NativeThread, active: RunningChat, writer: CodexConnection,
    clientId: string | undefined) {
    const scope = active.nativeProjectPlan, start = scope?.ownedStart;
    const turn = thread.turns.at(-1)!;
    const users = turn.items.filter(item => item.type === 'userMessage');
    const input = users[0];
    if (!scope || !start || !scope.path || scope.path !== thread.path || thread.cwd !== scope.cwd || thread.status.type !== 'idle' ||
        !clientId || !writer.canWitnessNativeProjectThread(thread.id) || users.length !== 1 || input?.clientId !== clientId ||
        input.content?.length !== 1 || input.content[0]?.type !== 'text' || input.content[0].text !== active.question?.text ||
        turn.items.some(item => item.type === 'fileChange' || item.type === 'unprojected' && item.nativeType !== 'reasoning'))
      return;

    const bytes = recording(thread);
    if (bytes.length <= start.size || bytes.at(-1) !== 10 || digest(bytes.subarray(0, start.size)) !== start.checkpoint) return;

    // A reader that never resumed this thread sees the durable Codex projection.
    // After that read, the private writer must still hold the same loaded thread.
    const reader = this.connect();
    try {
      await reader.initialize(this.version);
      const durable = await this.read(reader, thread.id);
      const stillOwned = await this.read(writer, thread.id);
      const matches = (other: NativeThread) => other.path === thread.path && other.cwd === thread.cwd &&
        other.model === thread.model && isDeepStrictEqual(other.turns, thread.turns);
      if (durable.status.type !== 'active' && matches(durable) && stillOwned.status.type === 'idle' && matches(stillOwned) &&
          writer.canWitnessNativeProjectThread(thread.id) && recording(stillOwned).equals(bytes)) return bytes;
    } finally { await reader.close(); }
  }

  private async finish(chat: SavedChat, active: RunningChat, connection: CodexConnection, readyToFinish: Promise<void>, started: Turn,
    clientUserMessageId?: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pendingLocalSources = false;
    let draftFailureTurnId: string | undefined;
    let pendingTerminalStatus: z.infer<typeof terminalTurnStatus> | undefined;
    let verifiedInterruption = false;
    let terminalReadbackError: DomainError | undefined;
    let poll: ReturnType<typeof setTimeout> | undefined;
    let checking = !!active.nativeProjectPlan;
    let readbackCompletion: RunningChat['completedTurn'];
    let inputTurnStatus: InputActivityReceipt['turnStatus'];
    const monitor = new Promise<void>(resolve => {
      if (!checking) return;
      const check = async () => {
        const history = await this.read(connection, chat.threadId!).catch(() => undefined);
        if (!checking) return;
        const turn = history?.turns[active.previousTurnIds.length];
        if (history && turn?.id === started.id && terminalTurnStatus.safeParse(turn.status).success &&
            history.status.type === 'idle' && history.turns.length === active.previousTurnIds.length + 1 &&
            active.previousTurnIds.every((id, index) => history.turns[index]?.id === id)) {
          readbackCompletion = turn;
          resolve();
        } else poll = setTimeout(check, 1000);
      };
      poll = setTimeout(check, 750);
    });
    try {
      await Promise.race([readyToFinish, monitor, new Promise<void>(resolve => {
        const timeout = 10 * 60 * 1000;
        const started = Date.now();
        const check = () => {
          const remaining = active.controls?.remainingWait(started, timeout) ?? 0;
          if (remaining > 0) timer = setTimeout(check, remaining);
          else resolve();
        };
        timer = setTimeout(check, timeout);
      })]);
      checking = false;
      clearTimeout(poll);
      if (active.streaming && !active.completedTurn && !active.rejectedModelTurnId) {
        active.streaming.ended = true;
        this.nativePreviewChanged(chat.id, true);
      }
      const confirmed = active.completedTurn?.id === started.id ? active.completedTurn : readbackCompletion;
      const notifiedStatus = terminalTurnStatus.safeParse(confirmed?.status).data;
      pendingTerminalStatus = notifiedStatus;
      const previousTurnId = active.previousTurnIds.at(-1) ?? null;
      let thread: NativeThread | undefined;
      let witnessedBytes: Buffer | undefined;
      let retried = false;
      let rejectedFromHistory = false;
      try {
        if (confirmed) {
          for (let attempt = 1; attempt <= turnHistoryReadAttempts; attempt++) {
            if (attempt > 1) await delay(turnHistoryRetryMs);
            if (active.rejectedModelTurnId && !rejectedFromHistory) break;
            const history = await this.read(connection, chat.threadId!).catch(error => {
              if (notifiedStatus && error instanceof DomainError &&
                  (error.code === 'CODEX_UNAVAILABLE' || error.code === 'CODEX_TIMEOUT')) terminalReadbackError = error;
              throw error;
            });
            if (!notifiedStatus) break;
            // Attribute the thread model only to the sole new turn we can identify.
            // A status conflict prevents confirmation. The transcript can still show its content.
            const count = active.previousTurnIds.length;
            const last = history.turns[count];
            if (active.previousTurnIds.some((id, index) => history.turns[index]?.id !== id) ||
                history.turns.length > count + 1 || (last && last.id !== started.id)) throw blockedHistory();
            if (!last) continue;
            if (rejectedFromHistory || history.model !== active.expectedModel) {
              const status = last.status === confirmed.status ? confirmed.status : undefined;
              if (!rejectedFromHistory || chat.rejectedModelTurnStatus !== status) {
                this.saveModelRejection(chat, started.id, previousTurnId, status);
              }
              rejectedFromHistory = true;
              active.rejectedModelTurnId = started.id;
              if (last.status === 'inProgress') continue;
              break;
            }
            if (last.status !== notifiedStatus) continue;
            pendingTerminalStatus = undefined;
            thread = history;
            retried = attempt > 1;
            break;
          }
        }
        if (thread && active.nativeProjectPlan?.ownedStart) {
          witnessedBytes = await this.witnessNativeRecording(thread, active, connection, clientUserMessageId).catch(() => undefined);
        }
      } finally {
        active.controls?.stop();
        await connection.close();
        if (active.rejectedModelTurnId === started.id) {
          // A matching notification can arrive while the child drains stdout after stdin EOF.
          const status = rejectedFromHistory ? chat.rejectedModelTurnStatus
            : active.completedTurn?.id === started.id ? active.completedTurn.status : undefined;
          if (chat.rejectedModelTurnStatus !== status || this.unsavedRejectionWarnings.has(chat.id)) {
            this.saveModelRejection(chat, started.id, previousTurnId, status);
          }
        }
      }
      if (chat.rejectedModelTurnId === started.id) return;
      const lateStatus = terminalTurnStatus.safeParse(active.completedTurn?.status).data;
      if (lateStatus && confirmed && lateStatus !== confirmed.status) {
        pendingTerminalStatus = lateStatus;
        return;
      }
      requireThat(confirmed, 'CODEX_TURN_UNKNOWN', 'Codex 连接已结束。请读取原生会话确认回合结果。', 503);
      if (!thread && pendingTerminalStatus) {
        this.errors.set(chat.id, { ...this.errors.get(chat.id), terminalReadback: { turnId: started.id } });
        return;
      }
      requireThat(thread, 'CODEX_TURN_UNKNOWN', unconfirmedTerminal, 503);
      inputTurnStatus = notifiedStatus;
      active.terminalActivityModel = active.expectedModel;
      // Recovery needs matching terminal evidence, even when history can display
      // a status that disagrees with the notification received by this connection.
      if (active.streaming?.turnId === started.id && (confirmed.status === 'failed' || confirmed.status === 'interrupted'))
        draftFailureTurnId = started.id;
      // Classify, verify and hash the same bytes, even if another native writer appends later.
      const bytes = witnessedBytes ?? recording(thread);
      const actual = thread.turns[active.previousTurnIds.length]!;
      const confirmAnswers = (delivered?: ReadonlySet<string>) => {
        if (!active.cardContext || confirmed.status !== 'completed') return;
        for (const item of actual?.items ?? []) {
          if (item.type === 'agentMessage' && item.text && active.agentMessages.get(item.id)?.text === item.text)
            active.cardContext.confirm({ id: item.id, text: item.text }, delivered);
        }
      };
      let checkpoint: string;
      let verifiedPermission = false;
      if (active.nativeProjectPlan) {
        const { approvalPolicy, ownedStart } = active.nativeProjectPlan;
        if (approvalPolicy) {
          if (!ownedStart || !connection.projectPlanScope) throw blockedNativeHistory();
          const permission = readNativeProjectTurnPermission(bytes, ownedStart, started.id, active.expectedModel,
            connection.projectPlanScope, approvalPolicy);
          verifiedPermission = permission === 'verified';
          const emptyInterruption = confirmed.status === 'interrupted' && actual.items.length === 0 &&
            !active.userMessageId && !active.unconfirmedStart;
          if (!verifiedPermission && !(permission === 'unconfirmed' && emptyInterruption)) throw blockedNativeHistory();
        }
        checkpoint = witnessedBytes ? digest(witnessedBytes) : nativeProjectPlanCheckpoint(thread, confirmed, {
          ...active.nativeProjectPlan, start: active.recordingStart, model: active.expectedModel,
          question: active.question?.text, userMessageId: active.userMessageId, clientId: clientUserMessageId,
          requireClientIdentity: active.nativeProjectPlan.ownedStart !== undefined,
          recoveryScope: active.nativeProjectPlan.ownedStart ? connection.projectPlanScope : undefined, knownTurnId: started.id,
          answeredQuestions: active.controls?.answeredQuestions, verifiedOpen: !!approvalPolicy && !verifiedPermission,
        }, bytes);
      } else if (active.cardContext?.image || retried || chat.cardDispatches?.length || active.cardToolReceipts?.length || needsContentVerification(bytes, active)) {
        if (active.createdRecording) {
          const start = createdRecordingStart(thread, active.createdRecording, bytes);
          if (start) active.recordingStart = start;
        }
        try {
          checkpoint = retriedTurnCheckpoint(thread, confirmed, active, bytes, clientUserMessageId);
        } catch (error) {
          // An imported TUI may have a different bootstrap. Locally witnessed sources do not authorize its full history.
          const prefix = active.recordingStart;
          if (error instanceof DomainError && error.code === 'CODEX_HISTORY_UNVERIFIED' && chat.external && chat.projectId &&
              active.cardContext && !active.cardContext.image && prefix && digest(bytes.subarray(0,prefix.size)) === prefix.checkpoint &&
              actual?.items.some(item => item.type === 'userMessage' && item.id === active.userMessageId &&
                item.content?.length === 1 && item.content[0]?.type === 'text' && item.content[0].text === active.question?.text)) {
            const delivered = active.cardToolReceipts?.filter(row => row.confirmed && !row.result.isError).flatMap(row => row.citations) ?? [];
            confirmAnswers(new Set(delivered));
            pendingLocalSources = true;
          }
          throw error;
        }
      } else {
        checkpoint = digest(bytes);
      }
      verifiedInterruption = confirmed.status === 'interrupted';
      const hadDispatches = !!chat.cardDispatches?.length;
      if (chat.cardDispatches?.length) {
        // This verified suffix contains exactly the current turn, and started at the untouched pre-dispatch hash.
        chat.cardDispatches = chat.cardDispatches.filter(dispatch => dispatch.before !== active.recordingStart?.checkpoint);
        if (!chat.cardDispatches.length) delete chat.cardDispatches;
      }
      if (active.cardContext && active.cardToolReceipts?.length)
        active.cardContext.record.tools = [...new Set(active.cardToolReceipts.map(row => row.tool))];
      confirmAnswers();
      // Publish the verified checkpoint only after the corresponding release receipts are durable.
      if (active.cardRecord || hadDispatches) this.saveCardHistory(chat);
      const priorCheckpoint = chat.checkpoint;
      const priorPlanThread = chat.nativeProjectPlanThreadId;
      const priorNativeDispatch = chat.nativeProjectDispatch;
      const priorNativeReceipt = chat.nativeProjectReceipt;
      const priorNativePermission = chat.nativeProjectPermission;
      const failureReason = active.nativeProjectPlan
        ? nativeFailureReason.safeParse(confirmed.error?.codexErrorInfo ?? actual?.error?.codexErrorInfo).data : undefined;
      chat.checkpoint = checkpoint;
      if (active.nativeProjectPlan) {
        chat.nativeProjectPlanThreadId = thread.id;
        if (priorNativeDispatch && notifiedStatus) chat.nativeProjectReceipt = { requestId: priorNativeDispatch.clientId,
          inputHash: priorNativeDispatch.inputHash, turnId: started.id, status: notifiedStatus, failureReason,
          approvalPolicy: priorNativeDispatch.approvalPolicy };
        if (verifiedPermission && priorNativeDispatch?.approvalPolicy && active.nativeProjectPlan.ownedStart)
          chat.nativeProjectPermission = { threadId: thread.id, turnId: started.id, model: active.expectedModel,
            scopeHash: priorNativeDispatch.scopeHash, approvalPolicy: priorNativeDispatch.approvalPolicy, start: active.nativeProjectPlan.ownedStart };
        delete chat.nativeProjectDispatch;
      }
      delete chat.unverifiedResult;
      chat.model = thread.model ?? chat.model;
      // Keep the first verified continuation still in history across later sends and native rollbacks.
      // A delayed rejected turn can appear after it in the recording.
      if (chat.rejectedModelTurnId && confirmed.status === 'completed' &&
          !thread.turns.some(turn => turn.id === chat.verifiedContinuationTurnId)) {
        chat.verifiedContinuationTurnId = started.id;
      }
      try { this.save(); } catch (error) {
        if (active.nativeProjectPlan) {
          chat.checkpoint = priorCheckpoint;
          if (priorNativeDispatch) chat.nativeProjectDispatch = priorNativeDispatch;
          chat.nativeProjectReceipt = priorNativeReceipt;
          chat.nativeProjectPermission = priorNativePermission;
          if (priorPlanThread === undefined) delete chat.nativeProjectPlanThreadId;
          else chat.nativeProjectPlanThreadId = priorPlanThread;
        }
        throw error;
      }
      const usage = !chat.unverifiedResult && this.readContextUsage(chat, active, thread, started.id, bytes);
      if (usage && thread.path && notifiedStatus)
        this.confirmedContext.set(chat.id, { usage, checkpoint, path: thread.path, status: notifiedStatus });
      if (this.errors.get(chat.id)?.message === pendingCardReceipt) this.errors.delete(chat.id);
      if (confirmed.status !== 'completed') {
        const status = confirmed.status === 'interrupted' ? 'interrupted' : 'failed';
        const message = status === 'interrupted' ? '此回合已中断。' : nativeFailureMessage(failureReason);
        this.errors.set(chat.id, {
          terminal: { turnId: started.id, status, message, announcement: message },
          draftFailureTurnId,
        });
      }
      return actual;
    } catch (error) {
      const message = error instanceof DomainError ? error.message : '无法确认原生会话结果，请重新读取。';
      if (terminalReadbackError && error === terminalReadbackError) {
        this.errors.set(chat.id, { ...this.errors.get(chat.id), terminalReadback: { turnId: started.id, rpcError: message } });
        return;
      }
      if (error instanceof DomainError && error.code === 'CODEX_HISTORY_UNVERIFIED' && active.completedTurn?.id === started.id) {
        chat.unverifiedResult = { turnId: started.id, ...(!pendingTerminalStatus ? { status: active.completedTurn.status } : {}) };
        let warning = '';
        try { this.save(); } catch { warning += '历史状态未能保存。'; }
        if (pendingLocalSources) {
          try { this.saveCardHistory(chat); } catch { warning += '本轮来源记录未能保存。'; }
        }
        const previous = this.errors.get(chat.id);
        this.errors.set(chat.id, { ...previous, sourceRestrictionTurnId: started.id, draftFailureTurnId,
          ...(warning ? { message: (previous?.message ?? '') + warning } : {}) });
      } else if (error instanceof DomainError && error.code === 'CODEX_TURN_UNKNOWN') {
        this.errors.set(chat.id, { unconfirmedTurn: { turnId: started.id, message }, draftFailureTurnId });
      } else {
        this.errors.set(chat.id, { message, draftFailureTurnId });
      }
    } finally {
      checking = false;
      clearTimeout(poll);
      clearTimeout(timer);
      active.controls?.finishCancellation(started.id, verifiedInterruption);
      if (chat.threadId && !active.rejectedModelTurnId) this.saveInputActivities(chat, active, chat.threadId, started.id, inputTurnStatus);
      // Retain the notification even when retrying readback ends in an RPC error.
      if (pendingTerminalStatus && active.rejectedModelTurnId !== started.id && chat.rejectedModelTurnId !== started.id) {
        chat.terminalStatusConflict = { turnId: started.id, notifiedStatus: pendingTerminalStatus };
        try { this.save(); } catch { this.unsavedTerminalStatusConflicts.add(chat.id); }
      }
      await active.cardTools?.close();
      this.running.delete(chat.id);
      this.nativePreviewChanged(chat.id, true);
    }
  }

  get busy() { return !!(this.running.size || this.qualifiedRunning.size || this.publicVerifications?.busy); }

  async close() {
    this.closing = true;
    const closingPublicVerification = this.publicVerifications?.close();
    for (const observers of this.previewObservers.values()) for (const observer of observers) observer.close();
    const qualified = [...this.qualifiedRunning.values()];
    for (const active of qualified) active.controller.abort();
    for (const active of this.running.values()) active.cardTools?.cancelReads();
    await Promise.all([...this.terminals.values()].map(terminal => terminal.close()));
    await Promise.all([...this.processes].map(connection => connection.close()));
    await Promise.all([...this.running.values()].map(active => active.cardTools?.close()));
    await Promise.all(qualified.map(active => active.done));
    await closingPublicVerification;
  }
}

export function openAgentChatDirectory(workspaceDirectory: string, generation?: string) {
  const root = privateDirectory(join(workspaceDirectory, 'agent-chat'));
  return generation ? privateDirectory(join(root, generation)) : root;
}
