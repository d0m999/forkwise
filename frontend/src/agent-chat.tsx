import { toolRecordText, chatFeedback, useChatText } from './chat-language';
import { useTooltips } from './workspace-appearance';
import { formatPdfReference, parseCardReference } from '../../backend/src/mapping/card-reference';
import { HandoffPicker, ReceivedHandoff, type HandoffView } from './chat-handoff';
import { DiagnosticDisclosure, DiagnosticField, DiagnosticValue } from './agent-chat-diagnostics';
import { candidateParagraph, type AnswerReference, type ChatCandidateOrigin } from '../../backend/src/mapping/chat-candidate';
import type { Receipt } from '../../backend/src/mapping/contracts';
import type { CanvasChip, CanvasTarget, ContextTarget } from '../../backend/src/mapping/canvas-context';
import { api } from './api';
import type { ImageLayout } from '../../backend/src/agent-chat/image-context';
import type { PdfChip, PdfSource } from '../../backend/src/agent-chat/pdf-context';
import { openCardAttachment } from './card-attachments';
import { createPortal } from "react-dom";
import { ChatCardLinks, ChatQuestion, type NavigateChatSource, type OpenChatCard } from "./chat-card-links";
import { BackgroundApprovalStatus, ChatHeader, RemoveConversationDialog } from './agent-chat-header';
import { ConversationList, type ConversationListRow, type ConversationListState } from './agent-chat-conversation-list';
import { ChatConversationSearch, chatMessageMatchesSearch, type ChatSearchState } from './agent-chat-search';
import { ChatMetaBar, type ChatRunState } from './agent-chat-meta-bar';
import type { CardChip, CardSource, FixedMaterial, PinnedPdf, QuestionPart, RecordedQuestionPart } from "../../backend/src/agent-chat/card-context";
import { readNativePreview } from './agent-chat-preview';
import { PublicVerificationDetails, PublicVerificationForm, publicVerificationLabel, usePublicVerificationActivities } from './agent-chat-public-verification';
import type { PublicVerificationActivity } from '../../backend/src/agent-chat/public-verification';
import type { ChatErrorPresentation, MaterialStatus, NativePreviewCheck, NativePreviewUpdate, NativePreviewVersion, NativeProjectPermissions, NativeTurnReceipt } from '../../backend/src/agent-chat/chat';
import type { NativeContextUsage } from '../../backend/src/agent-chat/native-context-usage';
import { knownExternalSendRejections, materialFingerprint, materialKey as disclosureMaterialKey, type ConfirmedMaterial } from '../../backend/src/agent-chat/disclosure';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject, type SetStateAction } from "react";
import { ChatDraftEditor, editDraft, emptyDraft, insertDraft, type ChatDraft, type DraftPart } from "./chat-draft";
import type { ChatMentionCandidate } from "./chat-mention-picker";
import "./agent-chat.css";

const luna = "gpt-6-luna";
const terra = "gpt-6.1-terra";
const modelLabels: Readonly<Record<string, string>> = { [luna]: 'Luna', [terra]: 'Terra' };
type ChatStatus = { loggedIn: boolean; modelAvailable: boolean; availableModels?: string[]; message?: string;
  nativeProjectPermissionSelection?: boolean };
type Conversation = { projectId?: string; title?: string; external?: boolean; pendingApproval?: boolean; nativeCwd?: string; id: string; threadId: string | null; model: string | null; qualifiedOpenAI?: true; publicVerification?: true };
type ConversationRead = { threadId: string | null; state: 'running' | 'failed'; follow: boolean };
type TranscriptPosition = { top: number; following: boolean; expanded?: ReadonlyMap<string, string[]>; toolTops?: ReadonlyMap<string, number> };
type ChatLayoutControl = { full: boolean; toggleFull: () => void; close: () => void; opened: number;
  closedApprovalsReady: boolean; setSidebarWidth: ((width: number) => void) | undefined; scope: 'loading' | 'ready' | 'unavailable' };
type ExternalPage = { sessions: { threadId: string; cwd: string }[]; nextCursor: string | null };
type ImageSource = import("../../backend/src/agent-chat/card-context").ImageSource;
type ApprovalCard = import("../../backend/src/agent-chat/turn-controls").ApprovalCard;
type NativeToolActivity = import("../../backend/src/agent-chat/tool-activity").NativeToolActivity;
type Message = { questionParts?: RecordedQuestionPart[]; fixedSnapshot?:FixedMaterial[]; answerRef?:AnswerReference; imageSources?:ImageSource[]; attachedObjects?:CanvasChip[]; selectionSources?:(CanvasTarget & {version:string})[]; attached?: CardChip[]; sources?: CardSource[]; pdfSources?: PdfSource[]; preview?: boolean; interruptedPreview?: true; id: string; role: "user" | "assistant" | "tool" | "approval" | "turn-status"; text: string; approval?: ApprovalCard; tool?: NativeToolActivity; nativeOrder?: number; turnStatus?: 'completed' | 'interrupted' | 'failed' };
type InputPrompt = { token: string; type: "input"; questions: { id: string; header: string; question: string; isSecret?: boolean; isOther?: boolean;
  options?: { label: string; description: string }[] | null }[] };
type NativePrompt = InputPrompt | Extract<ApprovalCard, {state:'pending'}>;
const decisionLabels = { accept: '已批准', decline: '已拒绝', cancel: '已提交取消，本轮已中断' };
const approvalActionLabels = { accept: '批准', decline: '拒绝', cancel: '取消本轮' };
const approvalActions = ['accept', 'decline', 'cancel'] as const;
const expiredApprovalMessage = '这项待批准请求已结束或暂时不可读取。';
const turnStatusLabels = { completed: '本轮已完成', interrupted: '本轮已中断', failed: '本轮失败' };
const unknownNativeDispatch = '暂无法确认发送结果。请重新读取这段对话，核对此次发送。';
const turnStatusPrefix = 'turn-status-';
type LiveAnswerModel = { turnId: string; messageId: string; model: string };
type TurnDivider = { turnId: string; status: NonNullable<Message['turnStatus']> };
type AnchoredTurnDivider = TurnDivider & { afterMessageId: string; answerMessageId?: string | undefined };
type ApprovalScopeText = Pick<Extract<ApprovalCard, { state: 'pending' }>, 'description' | 'reason' | 'details'>;
type ApprovalSubmission = { pending: true; accepted?: true; error?: string } | { pending: false; error: string };
type TranscriptEvidence = {
  models: Map<string, readonly LiveAnswerModel[]>;
  dividers: Map<string, readonly AnchoredTurnDivider[]>;
  approvals: Map<string, ApprovalScopeText>;
  interruptedPreviews: Map<string, readonly Message[]>;
};
type PinnedCard = CardChip & { deleted?: boolean };
type ObjectChip = CanvasChip & {deleted?:boolean};
type ChatContext = {
  pendingCards: CardChip[];
  pinnedCards: PinnedCard[];
  pinnedPdfs: PinnedPdf[];
  pinnedObjects: ObjectChip[];
  pendingObjects: ObjectChip[];
};
type ContextChange =
  | { add: string[] } | { remove: string } | { pin: string[] } | { unpin: string }
  | { pinPdf: string } | { unpinPdf: string }
  | { addObject: CanvasTarget } | { pinObject: CanvasTarget } | { unpinObject: ContextTarget } | { removeObject: ContextTarget }
  | { addImages: string[]; cards?: string[] } | { pinImages: string[]; cards?: string[] };
type PinScope = { projectId: string; conversationId: string };
type PinTarget = { kind: 'card' | 'pdf' | ContextTarget['kind']; id: string; title: string; deleted?: boolean | undefined };
type PinRemoval = { key: string; scope: PinScope; target: PinTarget };
type PinWrite = 'removing' | 'restoring' | 'committing';
type PinReadback = PinRemoval & { phase: 'checking' | 'unconfirmed'; action: PinWrite; writeOrder: number; retrying?: true };
type PinOperation = PinRemoval & (
  | { phase: PinWrite }
  | { phase: 'undoable'; deadline: number; timer: number }
) | PinReadback;
type PinFocus = { conversationId: string; targetKey: string; node: HTMLElement; stage: 'awaiting-undo' | 'action' };
type ConversationDetail = Conversation & { nativePreviewRevision?: number; nativePreviewCheck?: NativePreviewCheck; previewReadOrder?: number; handoff?:HandoffView; pendingObjects?:ObjectChip[]; pinnedObjects?:ObjectChip[]; pinnedCards?: PinnedCard[]; pinnedPdfs?: PinnedPdf[]; pendingCards?: CardChip[]; receivedCharacters?: number; activeTurnId?: string; interrupting?: boolean; request?: NativePrompt; busy: boolean; messages: Message[]; error?: string; resumeCommand?: string;
  approvalWarning?: string; toolActivityWarning?: string; errorPresentation?: ChatErrorPresentation; nativeTurn?: NativeTurnReceipt; draftFailureTurnId?: string; rejectedTurnId?: string;
  nativeProject?: true;
  nativeProjectPermissions?: NativeProjectPermissions;
  nativeProjectPermissionsMismatch?: true;
  nativeProjectPermissionUnverified?: true;
  nativeContextUsage?: NativeContextUsage;
  nativeTurnUnconfirmed?: true;
  nativeDispatch?: { requestId: string; turnId?: string; phase?: 'opening';
    status: 'checking' | 'blocked' | 'completed' | 'interrupted' | 'failed' | 'not-sent' };
  qualifiedReceipt?: { projectId: string; model: string; requestId: string; turnId: string; cited: boolean;
    usage?: { input_tokens?: number; output_tokens?: number } };
  qualifiedAttempt?: { projectId: string; requestId: string; httpStatus: number } };
type ApprovalTarget = { projectId: string | undefined; conversationId: string; threadId: string; turnId: string; approvalId: string };
type ApprovalVisit = { target: ApprovalTarget; originId: string | undefined; focusPending: boolean };
type ApprovalCheck = {
  controller: AbortController;
  target: ApprovalTarget;
  latest: { detail: ConversationDetail; targets: ApprovalTarget[] } | undefined;
};
type AnnouncedChatStatus = {
  approvals: Set<string>;
  decisions: Set<string>;
  turns: Map<string, { id: string; started: boolean; finished: boolean }>;
};
type OpenAIPreview = { projectId: string; model: string; retention: string; card: CardSource; paragraphs: { grant: string; text: string }[] };
type DisclosureSnapshot = { key: string; parts: ChatDraft['parts'] };
type OpenAIReview = DisclosureSnapshot & (
  { preview?: undefined } | { preview: OpenAIPreview; grant?: string }
);
type ExternalReview = { target: string; agreement?: DisclosureSnapshot; checkedReceiptError?: string; issue?: string };
type RoundMaterial = { title: string; material: ConfirmedMaterial };
type UnconfirmedDisclosure = { previousTurnIds: ReadonlySet<string>; reason: string };

function roundMaterialVersions(materials: ReadonlyMap<string, RoundMaterial>) {
  return materialFingerprint([...materials.values()].map(row => row.material));
}

function authoritativeTurnId(detail: ConversationDetail) {
  return detail.rejectedTurnId ?? detail.nativeTurn?.id ?? detail.errorPresentation?.terminal.turnId;
}

function observedTurnIds(detail: ConversationDetail) {
  const ids = new Set<string>();
  for (const turnId of [detail.nativeTurn?.id, detail.rejectedTurnId, detail.errorPresentation?.terminal.turnId])
    if (turnId) ids.add(turnId);
  for (const message of detail.messages) {
    if (message.answerRef) ids.add(message.answerRef.turnId);
    if (message.turnStatus && message.id.startsWith(turnStatusPrefix)) ids.add(message.id.slice(turnStatusPrefix.length));
  }
  return ids;
}

function externalConversationInputs(detail: ConversationDetail) {
  return JSON.stringify([
    detail.projectId, detail.id, detail.threadId, detail.nativeCwd, detail.model, detail.external,
    authoritativeTurnId(detail), detail.messages.at(-1)?.id,
    detail.pendingCards?.map(card => [card.cardId, card.title, card.reference]).sort() ?? [],
    detail.pinnedCards?.map(card => [card.cardId, card.title, card.reference, !!card.deleted]).sort() ?? [],
    detail.pendingObjects?.map(object => [object.kind, object.id, object.title, !!object.deleted]).sort() ?? [],
    detail.pinnedObjects?.map(object => [object.kind, object.id, object.title, !!object.deleted]).sort() ?? [],
    detail.pinnedPdfs?.map(pdf => [pdf.assetId, pdf.name, pdf.version, !!pdf.deleted]).sort() ?? [],
    detail.handoff && [detail.handoff.sourceProjectId, detail.handoff.text, detail.handoff.grants.map(grant => [grant.kind, grant.id]).sort()],
  ]);
}
type ComposerSend = {
  requestId: symbol;
  nativeRequestId?: string;
  strictPermission?: true;
  awaitingNativeDispatch?: true;
  draft: ChatDraft;
  threadId: string | null;
  precedingTurnId: string | undefined;
  isTurn: boolean;
  pending: boolean;
  editingNext: boolean;
  bound?: { threadId: string | null; turnId: string | undefined };
  outcomes: ReadonlyMap<string, ComposerSendOutcome>;
};
type ComposerSendOutcome = { restoreDraft: boolean; failureMessage?: string; dispatch?: 'not-started' | 'unconfirmed' };
type ComposerSendDelivery = { state: 'not-started'; threadId: string | null; precedingTurnId: string | undefined } |
  { state: 'failed' | 'unconfirmed' };
type ComposerSendRecovery = { message?: string; original?: ChatDraft; delivery?: ComposerSendDelivery | undefined };
type ComposerDraftRecoveries = { message: string | undefined; originals: ChatDraft[]; delivery: ComposerSendRecovery['delivery'] };
type ComposerInterrupt = { requestId: symbol; threadId: string | null; turnId: string; previews: Message[]; previewCheck: NativePreviewVersion | undefined; history: Message[] } & (
  { state: 'requesting' | 'accepted' } | { state: 'checking'; error: string }
);

function comparePreview(a: NativePreviewVersion, b: NativePreviewVersion | undefined) {
  return b ? a.revision - b.revision || a.checkOrder - b.checkOrder : 1;
}

function confirmedTurn(detail: ConversationDetail, turnId: string) {
  if (detail.rejectedTurnId === turnId || (detail.busy && detail.activeTurnId === turnId)) return undefined;
  if (detail.errorPresentation?.terminal.turnId === turnId) return detail.errorPresentation.terminal.status;
  if (!detail.busy && detail.nativeTurn?.id === turnId && detail.nativeTurn.status !== 'inProgress') return detail.nativeTurn.status;
  return detail.messages.find(message => message.id === turnStatusPrefix + turnId)?.turnStatus;
}

function outgoingOutcome(detail: ConversationDetail, turnId: string): ComposerSendOutcome | undefined {
  if (detail.busy && (detail.activeTurnId === turnId || (detail.rejectedTurnId === turnId && detail.nativeTurn?.id === turnId)))
    return undefined;
  if (detail.rejectedTurnId === turnId) {
    const rejected = detail.error?.match(/见岔只允许 [^，。]+，已隐藏本轮内容。(?:Codex 已中断本轮。|Codex 已完成本轮。|Codex 回合执行失败。|原生回合结果未确认。)/u)?.[0];
    return { restoreDraft: true, failureMessage: rejected ?? '此回合未能完成原题。' };
  }
  const status = confirmedTurn(detail, turnId);
  if (status === 'interrupted') return { restoreDraft: detail.draftFailureTurnId === turnId };
  if (status === 'failed' || detail.draftFailureTurnId === turnId) {
    const terminal = detail.errorPresentation?.terminal;
    const announcement = terminal?.turnId === turnId && terminal.status === status ? terminal.announcement : undefined;
    return { restoreDraft: true, failureMessage: announcement ?? '此回合未能完成原题。' };
  }
  return status ? { restoreDraft: false } : undefined;
}

function confirmedRejectedTurn(detail: ConversationDetail, turnId: string) {
  if (detail.busy || detail.rejectedTurnId !== turnId) return undefined;
  // Rejected turns are removed from the native projection. Their explicit outcome is part of the existing receipt text.
  if (detail.error?.includes('已隐藏本轮内容。Codex 已中断本轮。')) return 'interrupted';
  if (detail.error?.includes('已隐藏本轮内容。Codex 已完成本轮。')) return 'completed';
  if (detail.error?.includes('已隐藏本轮内容。Codex 回合执行失败。')) return 'failed';
  return undefined;
}

function approvalTarget(conversation: Conversation, card: ApprovalCard): ApprovalTarget {
  return { projectId: conversation.projectId, conversationId: conversation.id, threadId: card.threadId, turnId: card.turnId, approvalId: card.id };
}

function approvalKey(target: ApprovalTarget) {
  return JSON.stringify([target.projectId, target.conversationId, target.threadId, target.turnId, target.approvalId]);
}

function canReturnFromApproval(card: ApprovalCard | undefined) {
  return card?.state === 'confirmed' || card?.state === 'unconfirmed';
}

function pendingApprovalTargets(detail: ConversationDetail, expected: Conversation) {
  if (detail.id !== expected.id || detail.projectId !== expected.projectId || detail.threadId !== expected.threadId ||
    !detail.threadId || !detail.busy || !detail.activeTurnId || detail.interrupting) return [];
  // The native input prompt can be first even when this turn also has an approval card.
  return detail.messages.flatMap(({ approval }) =>
    approval?.state === 'pending' && approval.threadId === detail.threadId && approval.turnId === detail.activeTurnId
      ? [approvalTarget(detail, approval)] : []);
}

class ChatRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly dispatchNotStarted = false) { super(message); }
}

function accessDenied(error: unknown) {
  return error instanceof ChatRequestError && (error.status === 401 || error.status === 403);
}

function publicVerificationReadDenied(error: unknown) {
  return error instanceof ChatRequestError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

function scopeAccessDenied(error: unknown) {
  // A detail endpoint can refuse one conversation independently of the project list.
  return error instanceof ChatRequestError && accessDenied(error) &&
    (error.code === 'UNAUTHORIZED' || error.code === 'PROJECT_FORBIDDEN' || error.code === 'HUMAN_REQUIRED');
}

async function chatRequest<T>(path: string, fallback: string, options: { body?: unknown; signal?: AbortSignal; projectId?: string | undefined; cursor?: string | undefined } = {}): Promise<T> {
  let response: Response;
  try {
    const query = new URLSearchParams();
    if (options.projectId) query.set("projectId", options.projectId);
    if (options.cursor) query.set("cursor", options.cursor);
    const scope = query.size ? "?" + query : "";
    response = await fetch(`/api/agent-chat${path}${scope}`, {
      credentials: "same-origin",
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.body === undefined ? {} : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options.body),
      }),
    });
  } catch {
    throw new Error(fallback);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const dispatchNotStarted = response.status === 503 &&
      (options.projectId ? typeof result?.code === 'string' : result?.code === 'CODEX_TIMEOUT') &&
      response.headers.get('X-Forkwise-Codex-Dispatch') === 'not-started';
    throw new ChatRequestError(result?.message ?? fallback, response.status, result?.code, dispatchNotStarted);
  }
  return result as T;
}

const pinScopeKey = ({ projectId, conversationId }: PinScope) => JSON.stringify([projectId, conversationId]);
const pinTargetKey = ({ kind, id }: PinTarget) => kind + ':' + id;
const pinUndoMs = 5000;

// Keep the deadline and write target alive when the keyed conversation panel changes projects.
function usePinRemovals() {
  const operations = useRef(new Map<string, PinOperation>()).current;
  const results = useRef(new Map<string, ChatContext>()).current;
  const errors = useRef(new Map<string, { scope: PinScope; text: (ui: ReturnType<typeof useChatText>) => string }>()).current;
  const requests = useRef(new Map<string, Promise<ChatContext>>()).current;
  const requestOrder = useRef(0);
  const [, refresh] = useState(0);
  const changed = () => refresh(value => value + 1);

  useEffect(() => () => {
    for (const operation of operations.values()) {
      if (operation.phase === 'undoable') window.clearTimeout(operation.timer);
    }
    operations.clear();
  }, [operations]);

  // Order context writes and their confirmation reads for each original conversation.
  function requestContext(scope: PinScope, body: ContextChange | undefined, fallback = '无法调整对话上下文。') {
    const scopeKey = pinScopeKey(scope);
    const order = ++requestOrder.current;
    const request = async () => {
      const context = await chatRequest<ChatContext>(`/conversations/${encodeURIComponent(scope.conversationId)}/context`,
        fallback, { projectId: scope.projectId, body });
      resolveReadbacks(scope, order, context);
      return context;
    };
    const previous = requests.get(scopeKey);
    const next = previous ? previous.then(request, request) : request();
    requests.set(scopeKey, next);
    const release = () => {
      if (requests.get(scopeKey) === next) requests.delete(scopeKey);
    };
    void next.then(release, release);
    return { order, response: next };
  }

  function offerUndo(removal: PinRemoval) {
    const { key } = removal;
    const timer = window.setTimeout(() => expire(key), pinUndoMs);
    operations.set(key, { ...removal, phase: 'undoable', deadline: Date.now() + pinUndoMs, timer });
    changed();
  }

  function acceptContext(removal: PinRemoval, context: ChatContext, offer: boolean) {
    results.set(pinScopeKey(removal.scope), context);
    if (offer) {
      offerUndo(removal);
      return;
    }
    operations.delete(removal.key);
    changed();
  }

  function resolveReadbacks(scope: PinScope, order: number, context: ChatContext) {
    if (!Array.isArray(context.pinnedCards) || !Array.isArray(context.pinnedObjects) || !Array.isArray(context.pinnedPdfs)) return;
    for (const operation of operations.values()) {
      if ((operation.phase !== 'checking' && operation.phase !== 'unconfirmed') || operation.writeOrder >= order ||
          operation.scope.projectId !== scope.projectId || operation.scope.conversationId !== scope.conversationId) continue;
      const { key, target: { kind, id, title }, action } = operation;
      const pinned = kind === 'card' ? context.pinnedCards.some(card => card.cardId === id)
        : kind === 'pdf' ? context.pinnedPdfs.some(pdf => pdf.assetId === id)
          : context.pinnedObjects.some(object => object.kind === kind && object.id === id);
      const saved = pinned === (action === 'restoring');
      if (saved) errors.delete(key);
      else errors.set(key, { scope, text: ui => ui(action === "restoring" ? "「{0}」未恢复固定。" : "「{0}」仍在固定材料中。", title) });
      acceptContext(operation, context, saved && action === 'removing');
    }
  }

  async function confirmContext(operation: PinReadback, retrying = false) {
    const { key, scope } = operation;
    if (operations.get(key) !== operation) return;
    const checking: PinReadback = { ...operation, phase: 'checking', ...(retrying && { retrying: true }) };
    operations.set(key, checking);
    changed();
    await requestContext(scope, undefined, '暂时无法读取本对话固定项。').response.catch(() => undefined);
    if (operations.get(key) !== checking) return;
    operations.set(key, { ...checking, phase: 'unconfirmed' });
    changed();
  }

  async function save(removal: PinRemoval, phase: PinWrite) {
    const { scope, target: { kind, id, title }, key } = removal;
    const operation: PinOperation = { ...removal, phase };
    operations.set(key, operation);
    errors.delete(key);
    changed();
    const restoring = phase === 'restoring';
    let body: ContextChange;
    switch (kind) {
      case 'card': body = restoring ? { pin: [id] } : { unpin: id }; break;
      case 'pdf': body = restoring ? { pinPdf: id } : { unpinPdf: id }; break;
      case 'image': body = restoring ? { pinImages: [id] } : { unpinObject: { kind, id } }; break;
      default: body = restoring ? { pinObject: { kind, id } } : { unpinObject: { kind, id } };
    }
    const fallback = restoring ? '无法确认已恢复固定。' : '无法确认已取消固定。';
    const { order, response } = requestContext(scope, body, fallback);
    try {
      const context = await response;
      if (operations.get(key) !== operation) return;
      acceptContext(removal, context, phase === 'removing');
    } catch (failure) {
      if (operations.get(key) !== operation) return;
      errors.set(key, { scope, text: ui => ui("未能确认{0}固定「{1}」。{2}", ui(restoring ? "恢复" : "取消"), title, chatFeedback((failure as Error).message, ui)) });
      const rejected = failure instanceof ChatRequestError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
      if (rejected) {
        operations.delete(key);
        changed();
      } else {
        const unread: PinReadback = { ...removal, phase: 'unconfirmed', action: phase, writeOrder: order };
        operations.set(key, unread);
        void confirmContext(unread);
      }
    }
  }

  function expire(key: string) {
    const operation = operations.get(key);
    if (operation?.phase !== 'undoable') return;
    const remaining = operation.deadline - Date.now();
    if (remaining > 0) {
      operation.timer = window.setTimeout(() => expire(key), remaining);
      return;
    }
    window.clearTimeout(operation.timer);
    if (operation.target.deleted) {
      void save(operation, 'committing');
    } else {
      operations.delete(key);
      changed();
    }
  }

  function remove(scope: PinScope, target: PinTarget) {
    const key = JSON.stringify([pinScopeKey(scope), pinTargetKey(target)]);
    const previous = operations.get(key);
    if (previous) {
      if (previous.phase !== 'undoable' || previous.target.deleted) return;
      window.clearTimeout(previous.timer);
    }
    errors.delete(key);
    const removal = { key, scope, target };
    if (target.deleted) offerUndo(removal);
    else void save(removal, 'removing');
  }

  function undo({ key }: PinRemoval) {
    const operation = operations.get(key);
    if (operation?.phase !== 'undoable') return;
    if (Date.now() >= operation.deadline) {
      expire(key);
      return;
    }
    window.clearTimeout(operation.timer);
    if (operation.target.deleted) {
      operations.delete(key);
      changed();
    } else void save(operation, 'restoring');
  }

  return { operations, results, errors, requests, requestContext, confirmContext, remove, undo };
}

function TerminalResume({ conversationId, resumeCommand, disabled, projectId, visible }: {
  projectId: string | undefined; conversationId: string; resumeCommand: string | undefined; disabled: boolean; visible: boolean;
}) {
  const ui = useChatText();
  const [issued, setIssued] = useState<{ command: string; expiresAt: number }>();
  const [expired, setExpired] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!issued) return;
    const timeout = window.setTimeout(() => setExpired(true), Math.max(0, issued.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [issued]);

  async function generateCommand() {
    setGenerating(true);
    setIssued(undefined);
    setExpired(false);
    setError("");
    try {
      const result = await chatRequest<{ command: string; expiresAt: number }>(`/conversations/${encodeURIComponent(conversationId)}/terminal`, "暂时无法生成终端命令。", { body: {}, projectId });
      setIssued(result);
      setExpired(Date.now() >= result.expiresAt);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  if (!visible) return null;
  return <DiagnosticDisclosure label={ui("终端恢复命令")}>
    <p>{ui("通过见岔生成命令，核验终端回合使用的模型。命令只能连接一次。")}</p>
    <button type="button" className="agent-chat-primary" disabled={disabled || generating} onClick={() => void generateCommand()}>{ui("生成可核验命令")}</button>
    {generating && <p role="status">{ui("正在生成终端命令…")}</p>}
    {issued && !expired && <DiagnosticValue label={ui("终端恢复命令")} value={issued.command} disabled={disabled} beforeCopy={() => {
      if (Date.now() < issued.expiresAt) return true;
      setExpired(true);
      return false;
    }} />}
    {expired && <p role="status">{ui("未连接的终端命令已过期，请重新生成。已连接的终端可继续使用。")}</p>}
    {error && <p className="agent-chat-error" role="alert">{chatFeedback(error, ui)}</p>}
    {resumeCommand && <DiagnosticDisclosure label={ui("独立终端续聊")}>
      <p>{ui("见岔仅回读独立终端新增的历史。")}</p>
      <DiagnosticValue key={resumeCommand} label={ui("独立终端命令")} value={resumeCommand} />
    </DiagnosticDisclosure>}
  </DiagnosticDisclosure>;
}

function ConversationDiagnostics({ detail, detailError }: { detail: ConversationDetail | undefined; detailError: string }) {
  const ui = useChatText();
  const receipt = detail?.qualifiedReceipt;
  const attempt = !detail?.busy && !receipt ? detail?.qualifiedAttempt : undefined;
  return <>
    {detail?.threadId && <dl className="agent-chat-diagnostic-fields">
      <DiagnosticField label={ui("引擎")} value="Codex" />
      <DiagnosticField label={ui("实际模型")} value={detail.model ?? ui("未报告")} />
      {detail.nativeCwd && <DiagnosticField label={ui("Codex 工作目录")} value={detail.nativeCwd} />}
      <DiagnosticField label={ui("原生会话 ID")} value={detail.threadId} />
    </dl>}
    {receipt && <>
      <h4>{ui("OpenAI API 回执")}</h4>
      <dl className="agent-chat-diagnostic-fields" aria-label={ui("OpenAI API 回执")}>
        <DiagnosticField label={ui("接收方")} value={`OpenAI API · ${receipt.projectId}`} />
        <DiagnosticField label={ui("实际模型")} value={receipt.model} />
        <DiagnosticField label={ui("请求 ID")} value={receipt.requestId} />
        <DiagnosticField label={ui("原生回合 ID")} value={receipt.turnId} />
        <DiagnosticField label={ui("输入 token")} value={receipt.usage?.input_tokens ?? ui("未报告")} />
        <DiagnosticField label={ui("输出 token")} value={receipt.usage?.output_tokens ?? ui("未报告")} />
        <DiagnosticField label={ui("费用")} value={ui("未报告")} />
      </dl>
      {!receipt.cited && <p>{ui("回答未引用本次发送的正文段落。")}</p>}
    </>}
    {attempt && <>
      <h4>{ui("OpenAI API 请求记录")}</h4>
      <dl className="agent-chat-diagnostic-fields" aria-label={ui("OpenAI API 请求记录")}>
        <DiagnosticField label={ui("接收方")} value={`OpenAI API · ${attempt.projectId}`} />
        <DiagnosticField label={ui("HTTP 状态")} value={attempt.httpStatus} />
        <DiagnosticField label={ui("请求 ID")} value={attempt.requestId} />
      </dl>
      {detail?.error && <p className="agent-chat-error">{chatFeedback(detail.error, ui)}</p>}
    </>}
    {detailError && <p className="agent-chat-error">{chatFeedback(detailError, ui)}</p>}
    {!detail?.threadId && !receipt && !attempt && !detailError && <p>{ui("此对话暂无诊断信息。")}</p>}
  </>;
}

// Lucide outlines. See prototype/open-canvas-r2-20261011/vendor/LICENSE-lucide.txt.
function ChatMessageIcon({ name, size = 16 }: { name: 'terminal' | 'chevron' | 'shield' | 'model' | 'check' | 'send' | 'stop'; size?: 16 | 20 }) {
  const paths = {
    terminal: 'm4 17 6-5-6-5m8 12h8',
    chevron: 'm6 9 6 6 6-6',
    shield: 'M12 22s7-3 7-9V6l-7-4-7 4v7c0 6 7 9 7 9Zm0-14v4m0 4h.01',
    model: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z',
    check: 'm20 6-11 11-5-5',
    send: 'm5 12 7-7 7 7m-7 7V5',
    stop: 'M6 6h12v12H6z',
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function DisclosureCard({ title, children, confirm, cancel, refuse }: {
  title: string; children: ReactNode; confirm?: { label: string; disabled: boolean; send: () => void } | undefined;
  cancel: { disabled?: boolean; dismiss: () => void };
  refuse?: () => void;
}) {
  const ui = useChatText();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, []);
  return <section className="agent-chat-disclosure" aria-label={ui("确认材料外传")}>
    <h3 ref={heading} tabIndex={-1}><ChatMessageIcon name="shield" />{title}</h3>
    {children}
    <div className="agent-chat-disclosure-actions">
      {refuse && <button type="button" disabled={cancel.disabled} onClick={refuse}>{ui("拒绝外传")}</button>}
      <button type="button" disabled={cancel.disabled} onClick={cancel.dismiss}>{ui("取消")}</button>
      {confirm && <button type="button" className="agent-chat-primary" disabled={confirm.disabled} onClick={confirm.send}>{confirm.label}</button>}
    </div>
  </section>;
}

function ChatModelPicker({ model, nativeModels, qualified, disabled, blockedByTurn, onChange }: {
  model: string; nativeModels: readonly string[]; qualified: boolean; disabled: boolean;
  blockedByTurn: boolean; onChange: (model: string) => void;
}) {
  const ui = useChatText();
  const tooltips = useTooltips();
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (disabled) setOpen(false);
    else if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }, [disabled, open]);
  return <div className="agent-chat-model-picker" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="agent-chat-model-trigger" aria-label={ui("本轮模型")}
      aria-describedby={id + '-value'} aria-haspopup="menu" aria-expanded={open && !disabled}
      aria-controls={open && !disabled ? id : undefined} disabled={disabled}
      title={blockedByTurn ? ui("本轮结束后可切换") : tooltips ? ui("本轮模型") : undefined} onClick={() => setOpen(value => !value)}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        setOpen(true);
      }}>
      <ChatMessageIcon name="model" size={20} /><span id={id + '-value'}>{modelLabels[model]}</span><ChatMessageIcon name="chevron" size={20} />
    </button>
    {open && !disabled && <div id={id} ref={menu} role="menu" aria-label={ui("本轮模型选项")} className="agent-chat-model-menu"
      onKeyDown={event => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
          }
          trigger.current?.focus({ preventScroll: true });
          setOpen(false);
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const options = Array.from(event.currentTarget.querySelectorAll('button'));
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        const last = options.length - 1;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
          event.key === 'ArrowDown' ? (index + 1) % options.length : index <= 0 ? last : index - 1;
        options[next]?.focus({ preventScroll: true });
      }}>
      {[luna, terra].map(value => {
        const native = nativeModels.includes(value);
        const available = native || (value === luna && qualified);
        return <button key={value} type="button" role="menuitemradio" tabIndex={-1} aria-checked={value === model}
          aria-disabled={!available} onClick={() => {
            if (!available) return;
            onChange(value);
            trigger.current?.focus({ preventScroll: true });
            setOpen(false);
          }}>
          <span>{modelLabels[value]}</span>
          {value === model && <ChatMessageIcon name="check" />}
          {!native && <small>{available ? ui("仅限单段 OpenAI API") : ui("当前 Codex 未提供此模型")}</small>}
        </button>;
      })}
    </div>}
  </div>;
}

const chatToolLabels = { commandExecution: '命令执行', fileChange: '文件变更', requestUserInput: 'Codex 提问' };

function ChatToolRecord({ text, tool, onToggle, restoreExpanded, restoreTop, verification, projectId, atConversation, resumeVerification }: {
  text: string; tool?: NativeToolActivity | undefined; onToggle: (expanded: boolean) => void; restoreExpanded: boolean; restoreTop?: number | undefined;
  verification?: PublicVerificationActivity; projectId?: string | undefined; atConversation?: boolean;
  resumeVerification?: (() => void) | undefined;
}) {
  const ui = useChatText();
  const [expanded, setExpanded] = useState(restoreExpanded);
  useLayoutEffect(() => { if (restoreExpanded) setExpanded(true); }, [restoreExpanded]);
  const output = useRef<HTMLPreElement>(null);
  const verificationOutput = useRef<HTMLDivElement>(null);
  const hasVerification = !!verification;
  useLayoutEffect(() => {
    const element = hasVerification ? verificationOutput.current : output.current;
    if (element && expanded && restoreTop !== undefined) element.scrollTop = restoreTop;
  }, [expanded, restoreTop, hasVerification]);
  const outputId = useId();
  const statusLine = tool ? text.split("\n", 1)[0]! : "";
  const excerpt = verification ? 'SEC · ' + verification.query.tag + (atConversation ? " " + ui("· 对话级记录") : '')
    : tool ? tool.summary : text.trim().split(/\r?\n/, 2).map(line => line.trim()).filter(Boolean).join(' · ');
  const summary = excerpt && excerpt.length > 96 ? excerpt.slice(0, 96) + '…' : excerpt;
  // Summary icon, label, value and status adapted from CodexMonitor MessageRows ToolRow (MIT, see NOTICE).
  return <>
    <button type="button" className="agent-chat-tool-toggle" data-chat-expansion="tool" aria-expanded={expanded} aria-controls={outputId}
      aria-label={verification ? ui("公开查证 {0} {1}", excerpt, text) : undefined}
      onClick={() => { onToggle(!expanded); setExpanded(!expanded); }}>
      <ChatMessageIcon name="terminal" />
      <span className="agent-chat-tool-title">{verification ? ui("公开查证") : tool ? ui(chatToolLabels[tool.kind]) : ui("工具记录")}</span>
      {summary && <span className="agent-chat-tool-summary" data-chat-search-part>{summary}</span>}
      {verification && <span className="agent-chat-tool-status" role="status" data-status={verification.state}>{text}</span>}
      {tool && <span className="agent-chat-tool-status" data-status={tool.status}>{ui(statusLine)}</span>}
      <ChatMessageIcon name="chevron" />
    </button>
    {verification ? <div id={outputId} ref={verificationOutput} tabIndex={0} aria-label={ui("公开查证明细")}
      className="agent-chat-tool-output agent-chat-verification-output" hidden={!expanded}>
      {expanded && <PublicVerificationDetails row={verification} projectId={projectId} resume={resumeVerification} />}
    </div> : <pre id={outputId} ref={output} className="agent-chat-tool-output" tabIndex={0} hidden={!expanded} aria-label={ui("完整工具记录")}>{tool ? toolRecordText(text, tool, ui) : text}</pre>}
  </>;
}

function transcriptMessageId(message: Message) {
  return message.tool ? 'native-tool-' + JSON.stringify([message.tool.threadId, message.tool.turnId, message.tool.itemId]) : message.id;
}

function useTranscriptMessages(current: ConversationDetail | undefined, scope: string | undefined,
  detailUnavailable: boolean, observed: TranscriptEvidence['dividers']): readonly Message[] {
  const projected = current?.messages ?? [];
  const native = current?.nativeTurn;
  const lastMessage = projected.at(-1);
  const lastId = lastMessage && transcriptMessageId(lastMessage);
  const verified = scope && !current?.busy && native && native.id !== current?.rejectedTurnId && native.status !== 'inProgress'
    ? { turnId: native.id, status: native.status } : undefined;
  const qualifiedReceipt = current?.qualifiedOpenAI ? current.qualifiedReceipt : undefined;
  const latest: TurnDivider | undefined = qualifiedReceipt
    ? { turnId: qualifiedReceipt.turnId, status: 'completed' } : verified;
  const messagesById = new Map(projected.map(message => [transcriptMessageId(message), message]));
  const latestTurnId = verified?.turnId;
  const latestStatus = verified?.status;
  const answerMessageId = latestTurnId && projected.findLast(message => message.answerRef?.turnId === latestTurnId)?.id;
  const alreadyProjected = !!latestTurnId && messagesById.has(turnStatusPrefix + latestTurnId);
  const rows = scope && observed.get(scope) || [];
  const contradicted = rows.filter(row => {
    if (row.turnId === current?.rejectedTurnId) return true;
    if (detailUnavailable || current?.busy || row.turnId === latestTurnId || messagesById.has(turnStatusPrefix + row.turnId)) return false;
    const answer = row.answerMessageId && messagesById.get(row.answerMessageId);
    return answer ? answer.answerRef?.turnId !== row.turnId
      : !native && rows.at(-1) === row && lastId === row.afterMessageId;
  });
  const contradictedIds = contradicted.map(row => row.turnId);
  useEffect(() => {
    if (!scope || detailUnavailable) return;
    const previous = observed.get(scope) ?? [];
    const remaining = previous.filter(row => !contradictedIds.includes(row.turnId));
    const existing = remaining.find(row => row.turnId === latestTurnId);
    if (latestTurnId && latestStatus && lastId && !alreadyProjected &&
      (existing?.status !== latestStatus || existing.afterMessageId !== lastId || existing.answerMessageId !== answerMessageId)) {
      observed.set(scope, [...remaining.filter(row => row.turnId !== latestTurnId),
        { turnId: latestTurnId, status: latestStatus, afterMessageId: lastId, answerMessageId }]);
    } else if (remaining.length !== previous.length) {
      observed.set(scope, remaining);
    }
  }, [observed, scope, current, detailUnavailable, latestTurnId, latestStatus, lastId, answerMessageId, alreadyProjected]);

  const older = new Map<string, AnchoredTurnDivider[]>();
  for (const row of rows) {
    if (row.turnId === latest?.turnId || contradictedIds.includes(row.turnId) ||
      row.turnId === current?.activeTurnId || (native?.status === 'inProgress' && row.turnId === native.id) ||
      messagesById.has(turnStatusPrefix + row.turnId)) continue;
    const group = older.get(row.afterMessageId);
    if (group) group.push(row);
    else older.set(row.afterMessageId, [row]);
  }
  const output: Message[] = [];
  const appendDivider = ({ turnId, status }: TurnDivider) =>
    output.push({ id: turnStatusPrefix + turnId, role: 'turn-status', text: '', turnStatus: status });
  for (const message of projected) {
    output.push(message);
    older.get(transcriptMessageId(message))?.forEach(appendDivider);
  }
  if (latest && !messagesById.has(turnStatusPrefix + latest.turnId)) appendDivider(latest);
  return output;
}

// Labeled detail rows adapt CodexMonitor ApprovalToasts.tsx at dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5.
// Copyright (c) 2026 Thomas Ricouard. MIT license, see NOTICE.
function ApprovalRequestCard({ card, disabled, queued, rememberedScope, submission, submit, headingRef, returnToDraft }: {
  card: ApprovalCard; disabled: boolean; queued: boolean; rememberedScope: ApprovalScopeText | undefined; submission: ApprovalSubmission | undefined;
  submit: (token: string, decision: keyof typeof decisionLabels, keyboardHeading: HTMLHeadingElement | null) => void;
  headingRef: RefObject<HTMLHeadingElement | null> | undefined; returnToDraft: (() => void) | undefined;
}) {
  const ui = useChatText();
  const heading = useRef<HTMLHeadingElement>(null);
  const detailId = useId();
  const visibleScope = 'description' in card ? card : rememberedScope;
  const details = visibleScope?.details;
  const pending = card.state === 'pending';
  const actions = pending
    ? approvalActions.filter(decision => card.decisions.includes(decision) && (decision !== 'accept' || card.approvalAvailable))
    : [];
  const cannotApprove = pending && !actions.includes('accept');
  const operation = card.type === 'file' ? ui("文件更改") : details?.terminalInput ? ui("终端输入") : ui("命令");
  const verification = details?.verifiedScope === 'private-new-files' ? ui("已核验，仅在此对话的私有工作目录内新建所列文件。")
    : details?.verifiedScope === 'isolated-tool' ? ui("已核验隔离工具的执行范围。") : ui("尚未核验此操作的执行范围及可访问材料。");
  const rows = details && [
    { label: card.type === 'file' ? details.filePreview ? ui("文件更改预览") : ui("原始文件更改")
      : details.terminalInput ? ui("原始终端输入") : ui("原始命令"),
      text: visibleScope.description || ui("原生请求未提供操作详情"), code: true },
    { label: details.cwd?.source === 'turn' ? ui("回合工作目录") : ui("工作目录"), text: details.cwd?.path ?? ui("原生未报告") },
    { label: ui("请求理由"), text: visibleScope.reason || ui("原生未提供理由") },
    { label: ui("请求范围"), text: details.requestedScope ? details.requestedScope + '\n' + verification : verification, code: true },
  ];
  return <section className="agent-chat-request agent-chat-approval" aria-label={ui("原生工具审批")} data-state={card.state}>
    <h3 tabIndex={-1} ref={node => { heading.current = node; if (headingRef) headingRef.current = node; }}><ChatMessageIcon name="shield" />
      {cannotApprove ? ui("当前无法批准") : ui(pending ? "{0}待批准" : "{0}审批", operation)}
    </h3>
    {rows ? <dl className="agent-chat-approval-details">{rows.map(({ label, text, code }, index) => {
      const labelId = detailId + '-' + index;
      return <div key={index}>
        <dt id={labelId}>{label}</dt>
        <dd>{code ? <pre tabIndex={0} aria-labelledby={labelId}>{text}</pre>
          : <p tabIndex={0} aria-labelledby={labelId}>{text}</p>}</dd>
      </div>;
    })}</dl> : <>
      {visibleScope?.description && <pre aria-label={ui("请求范围")} tabIndex={0}>{visibleScope.description}</pre>}
      {visibleScope?.reason && <p tabIndex={0}>{visibleScope.reason}</p>}
    </>}
    {submission?.error && card.state !== 'confirmed' && <p className="agent-chat-approval-error" role="alert">{chatFeedback(submission.error, ui)}</p>}
    {pending ? <>
      {queued && <p className="agent-chat-approval-queue">{ui("请先处理上一项审批。")}</p>}
      {!details && !card.approvalAvailable && <p>{ui("当前操作或工具可访问的材料范围尚未核验。")}</p>}
      {!actions.length && <p>{ui("原生请求未提供可在见岔提交的决定。")}</p>}
      {submission?.pending && <p role="status">{submission.error ? ui("正在回查这项原生请求…") : ui("正在提交决定…")}</p>}
      <div className="agent-chat-approval-actions">
        {actions.map(decision => <button key={decision} type="button" data-decision={decision} disabled={disabled || queued}
            aria-description={decision === 'decline' ? ui("仅拒绝此项操作") : undefined}
            onClick={event => submit(card.token, decision, event.detail === 0 ? heading.current : null)}>
            {ui(approvalActionLabels[decision])}
          </button>)}
      </div>
    </> : <p>{card.state === 'confirmed' ? ui(decisionLabels[card.decision]) : card.state === 'submitting' ? ui("正在等待原生确认…") :
      card.state === 'resolved' ? ui("请求已结束，见岔未提交决定。") : ui("请求已结束，未能确认决定。")}</p>}
    {returnToDraft && <div className="agent-chat-approval-actions"><button type="button" onClick={returnToDraft}>{ui("返回原草稿")}</button></div>}
  </section>;
}

function NativeRequestForm({ prompt, pending, submit }: {
  prompt: InputPrompt; pending: boolean; submit: (body: unknown) => void;
}) {
  const ui = useChatText();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  return <form className="agent-chat-request" aria-label={ui("Codex 提问")} onSubmit={event => {
    event.preventDefault();
    submit({ answers });
  }}>
    {prompt.questions.map(q => <fieldset key={q.id} disabled={pending}>
      <legend>{q.header}</legend>
      <label htmlFor={`question-${prompt.token}-${q.id}`}>{q.question}</label>
      {q.options?.length && !q.isOther && !q.isSecret ? <select id={`question-${prompt.token}-${q.id}`} value={answers[q.id] ?? ""}
        onChange={event => setAnswers({ ...answers, [q.id]: event.target.value })}>
        <option value="">{ui("请选择")}</option>
        {q.options.map(option => <option key={option.label} value={option.label}>{option.label}</option>)}
      </select> : <input id={`question-${prompt.token}-${q.id}`} type={q.isSecret ? "password" : "text"} autoComplete="off"
        value={answers[q.id] ?? ""} onChange={event => setAnswers({ ...answers, [q.id]: event.target.value })} />}
      {!!q.options?.length && <ul>{q.options.map(option => <li key={option.label}>
        {q.isOther || q.isSecret ? <button type="button" onClick={() => setAnswers({ ...answers, [q.id]: option.label })}>{option.label}</button>
          : option.label} {option.description}
      </li>)}</ul>}
    </fieldset>)}
    <button type="submit" disabled={pending || prompt.questions.some(q => !answers[q.id]?.trim())}>{ui("提交回答")}</button>
  </form>;
}

type ChatProject = { id: string; name: string };
function PdfPinButtons({projectId,cardId,blocked,onPin}:{projectId:string;cardId:string;blocked:boolean;onPin:(id:string)=>void}) {
  const ui = useChatText();
  const [pdfs,setPdfs] = useState<PdfChip[]>([]);
  const [error,setError] = useState('');
  useEffect(() => {
    let current = true;
    void api.cardPdfs(projectId,cardId).then(result=>{ if (current) setPdfs(result); })
      .catch(() => { if (current) setError('无法读取卡片的 PDF 清单。'); });
    return () => { current = false; };
  },[projectId,cardId]);
  const [notice,setNotice] = useState('');
  return <>{pdfs.map(pdf=><span key={pdf.assetId}><button type="button" disabled={blocked}
    aria-label={ui("固定 {0} 到本对话", pdf.name)} onClick={()=>onPin(pdf.assetId)}>{ui("固定")} {pdf.name} {ui("到本对话")}</button>
    <button type="button" aria-label={ui("复制 {0} 的原件引用", pdf.name)} onClick={()=>{
      void navigator.clipboard.writeText(formatPdfReference(projectId,pdf.assetId)).then(()=>setNotice('已复制原件引用'),()=>setError('复制原件引用失败'));
    }}>{ui("复制原件引用")}</button></span>)}
    {notice && <span role="status">{ui(notice)}</span>}
    {error && <span role="alert">{chatFeedback(error, ui)}</span>}</>;
}

type CandidateAttempt = {draft:string;requestId:string;answerRef:AnswerReference;x:number;y:number};
type AcceptedDraft = { parts: DraftPart[] };
export type ChatCardOrigin = { project: ChatProject; cardId: string };
export type ChatCardMenu = ChatCardOrigin & { key: string; x: number; y: number; keyboard: boolean; anchor: HTMLElement };
export type ChatAnswerReturn = {
  projectId: string; conversationId: string; messageId: string; action: string;
  scrollTop: number; actionOffset: number; expanded: ReadonlyMap<string, string[]>;
};
function openTranscriptExpansions(log: HTMLDivElement) {
  const expanded = new Map<string, string[]>();
  for (const article of log.querySelectorAll<HTMLElement>('article[data-message-id]')) {
    const controls = Array.from(article.querySelectorAll<HTMLElement>(
      '[data-chat-expansion][open], [data-chat-expansion][aria-expanded="true"]'), control => control.dataset.chatExpansion!);
    if (controls.length) expanded.set(article.dataset.messageId!, controls);
  }
  return expanded;
}

function restoreTranscriptDetails(log: HTMLDivElement, expanded: ReadonlyMap<string, string[]>) {
  for (const details of log.querySelectorAll<HTMLDetailsElement>('details[data-chat-expansion]')) {
    const message = details.closest<HTMLElement>('article[data-message-id]')?.dataset.messageId;
    if (message && expanded.get(message)?.includes(details.dataset.chatExpansion!)) details.open = true;
  }
}

type AnswerApprovalReturn = { answer: ChatAnswerReturn; sourceProjectId: string; visit: ApprovalVisit };
type AnswerReturnCheck = { answer: ChatAnswerReturn; checkApproval: boolean; warningReads: number; complete: boolean };

function CardQuestionMenu({ menu, close, add, blocked, explanation, conversationId }: {
  menu: ChatCardMenu; conversationId: string | undefined; close: () => void; add: () => void; blocked: boolean; explanation: string | undefined;
}) {
  const ui = useChatText();
  const menuRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  const openedFor = useRef(conversationId);
  const stale = openedFor.current !== conversationId;
  closeRef.current = close;
  useEffect(() => {
    if (stale) closeRef.current();
  }, [stale]);
  useEffect(() => {
    if (menu.keyboard) menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (!menuRef.current?.contains(target)) closeRef.current();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
      if (menu.keyboard && menu.anchor.isConnected) menu.anchor.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu]);
  if (stale) return null;
  return createPortal(
    <div className="agent-chat-card-menu" ref={menuRef} role="menu" aria-label={ui("卡片对话操作")}
      data-chat-layout-control style={{ left: Math.max(8, Math.min(innerWidth - 180, menu.x)), top: Math.max(8, Math.min(innerHeight - 48, menu.y)) }}
      onPointerDown={event => event.preventDefault()}
      onClick={event => event.stopPropagation()}>
      <button type="button" role="menuitem" aria-disabled={blocked || !!explanation || undefined} title={explanation}
        onClick={() => {
          if (blocked) return;
          close();
          if (menu.keyboard && menu.anchor.isConnected) menu.anchor.focus({ preventScroll: true });
          add();
        }}>{ui("加入本次提问")}</button>
      {explanation && <p>{explanation}</p>}
    </div>, document.body);
}

type CanvasContext = { cardMenu: ChatCardMenu | undefined; closeCardMenu(): void; readCard(origin: ChatCardOrigin): CardChip | undefined; readMentionCards(projectId: string): ChatMentionCandidate[]; projects:ChatProject[]; selectProject:(id:string)=>Promise<boolean|undefined>; sourceJump?:{origin:ChatCandidateOrigin;key:string} | undefined; finishJump():void; candidatePoint():{x:number;y:number}; refreshCandidate(projectId:string):Promise<unknown>; openImage(source:ImageSource, stillCurrent:()=>boolean):Promise<void | false>; captureImages(targets:CanvasChip[]):ImageLayout | undefined; raisedCards:string[]; images:string[]; object:CanvasTarget | undefined; pdfCard:{id:string;version:string} | undefined; revision: number | undefined; toolbar: HTMLElement | null; selected: string[]; orderedCards: string[]; reveal(): void; openCard: OpenChatCard;
  materialVersion(projectId:string, kind:ContextTarget['kind'] | 'card', id:string): { material: ConfirmedMaterial; title?: string } | undefined;
  openObject(target:ContextTarget):Promise<void>;
  rememberAnswer(origin:ChatAnswerReturn):void;
  returningAnswer:ChatAnswerReturn | undefined;
  finishAnswerReturn():void };
export function AgentChat({ activationBlocked, open, enabled, project, entryApproval, layoutControl, canvasContext }: {
  activationBlocked?: { current: () => boolean };
  canvasContext: CanvasContext; open: boolean; enabled: boolean; project: ChatProject | undefined;
  entryApproval: HTMLSpanElement | null; layoutControl: ChatLayoutControl;
}) {
  const ui = useChatText();
  const [lastKnownLogin, setLastKnownLogin] = useState<boolean>();
  const [noProjectFor, setNoProjectFor] = useState<string>();
  const [openedEntry, setOpenedEntry] = useState<Conversation>();
  const pinRemovals = usePinRemovals();
  const lastSelection = useRef(new Map<string|undefined,string>());
  const focusAfterScopeChange = useRef(false);
  const noProject = !!project && noProjectFor === project.id;
  const scope = noProject ? undefined : project;
  const draftsByScope = useRef(new Map<string | undefined, Map<string, ChatDraft>>()).current;
  const drafts = draftsByScope.get(scope?.id) ?? new Map<string, ChatDraft>();
  draftsByScope.set(scope?.id, drafts);
  const transcriptPositions = useRef(new Map<string, TranscriptPosition>()).current;
  const [, refreshDrafts] = useState(0);
  function writeDraft(id: string, next: ChatDraft) {
    const previous = drafts.get(id) ?? emptyDraft;
    drafts.set(id, next);
    if (previous.parts !== next.parts) refreshDrafts(value => value + 1);
  }
  const [modelChoices, setModelChoices] = useState<Record<string, string>>({});
  const [planChoices, setPlanChoices] = useState<Record<string, boolean>>({});
  const [strictPermissionDrafts, setStrictPermissionDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const planHintSeen = useRef(false);
  const sendingConversations = useRef(new Map<string, ComposerSend>()).current;
  const sendErrors = useRef(new Map<string, ComposerDraftRecoveries>()).current;
  useLayoutEffect(() => {
    if (activationBlocked) activationBlocked.current = () => !!(sendingConversations.size || sendErrors.size) ||
      [...draftsByScope.values()].some(scope => [...scope.values()].some(draft => draft.parts.some(part => part !== '')));
  });
  const sendCooldowns = useRef(new Map<string, { until: number; timer: number }>()).current;
  const primaryPointers = useRef(new Map<number, string>()).current;
  const [, refreshSends] = useState(0);
  const updateSend = useCallback((key: string, previous: ComposerSend | undefined, next: ComposerSend | undefined, error?: ComposerSendRecovery) => {
    if (sendingConversations.get(key) !== previous) return false;
    if (next) sendingConversations.set(key, next);
    else sendingConversations.delete(key);
    const saved = sendErrors.get(key)?.originals ?? [];
    const originals = error?.original ? [...saved, error.original] : saved;
    if (error || originals.length) sendErrors.set(key, { message: error?.message, originals, delivery: error?.delivery });
    else sendErrors.delete(key);
    refreshSends(value => value + 1);
    return true;
  }, [sendingConversations, sendErrors]);
  function restoreOriginalDraft(key: string, id: string) {
    const failure = sendErrors.get(key);
    const original = failure?.originals[0];
    if (!original || !failure || sendingConversations.has(key)) return false;
    const { parts, selection } = original;
    writeDraft(id, editDraft(drafts.get(id) ?? emptyDraft, { parts, selection }));
    sendErrors.set(key, { ...failure, originals: failure.originals.slice(1) });
    refreshSends(value => value + 1);
    return true;
  }
  const releaseSendCooldown = useCallback((key: string) => {
    const cooldown = sendCooldowns.get(key);
    if (!cooldown || cooldown.until > Date.now() || [...primaryPointers.values()].includes(key)) return;
    sendCooldowns.delete(key);
    refreshSends(value => value + 1);
  }, [sendCooldowns, primaryPointers]);
  const deferSend = useCallback((key: string) => {
    window.clearTimeout(sendCooldowns.get(key)?.timer);
    sendCooldowns.set(key, { until: Date.now() + 300, timer: window.setTimeout(() => releaseSendCooldown(key), 300) });
    refreshSends(value => value + 1);
  }, [sendCooldowns, releaseSendCooldown]);
  useEffect(() => {
    function press(event: PointerEvent) {
      const key = event.target instanceof Element && event.target.closest<HTMLElement>('[data-chat-primary]')?.dataset.chatPrimary;
      if (key && event.button === 0) primaryPointers.set(event.pointerId, key);
    }
    function release(event: PointerEvent) {
      const key = primaryPointers.get(event.pointerId);
      primaryPointers.delete(event.pointerId);
      if (key) releaseSendCooldown(key);
    }
    function releaseAll() {
      const keys = new Set(primaryPointers.values());
      primaryPointers.clear();
      keys.forEach(releaseSendCooldown);
    }
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', releaseAll);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', releaseAll);
      primaryPointers.clear();
      for (const { timer } of sendCooldowns.values()) window.clearTimeout(timer);
      sendCooldowns.clear();
    };
  }, [primaryPointers, sendCooldowns, releaseSendCooldown]);
  const interrupts = useRef(new Map<string, ComposerInterrupt>()).current;
  const [, refreshInterrupts] = useState(0);
  const updateInterrupt = useCallback((key: string, previous: ComposerInterrupt | undefined, next: ComposerInterrupt | undefined) => {
    if (interrupts.get(key) !== previous) return false;
    if (next) interrupts.set(key, next);
    else interrupts.delete(key);
    refreshInterrupts(value => value + 1);
    return true;
  }, [interrupts]);
  const candidateAttempts = useRef(new Map<string,CandidateAttempt>());
  const acceptedDrafts = useRef(new Map<string, AcceptedDraft>());
  const unconfirmedDisclosures = useRef(new Map<string, UnconfirmedDisclosure>()).current;
  const transcriptEvidence = useRef<TranscriptEvidence>({ models: new Map(), dividers: new Map(), approvals: new Map(), interruptedPreviews: new Map() }).current;
  const approvalSubmissions = useRef(new Map<string, ApprovalSubmission>()).current;
  const [, refreshApprovalSubmissions] = useState(0);
  function setApprovalSubmission(key: string, submission: ApprovalSubmission | undefined) {
    if (submission) approvalSubmissions.set(key, submission);
    else if (!approvalSubmissions.delete(key)) return;
    refreshApprovalSubmissions(version => version + 1);
  }
  const announcedStatus = useRef<AnnouncedChatStatus>({ approvals: new Set(), decisions: new Set(), turns: new Map() }).current;
  const answerApprovalReturn = useRef<AnswerApprovalReturn | undefined>(undefined);
  const previousProject = useRef(project?.id);
  const returningAnswer = canvasContext.returningAnswer;
  useLayoutEffect(() => {
    const moved = previousProject.current !== project?.id;
    previousProject.current = project?.id;
    const saved = answerApprovalReturn.current;
    if (!enabled || (saved && moved && project?.id !== saved.sourceProjectId && returningAnswer !== saved.answer))
      answerApprovalReturn.current = undefined;
  }, [enabled, project?.id, returningAnswer]);
  useEffect(()=>{
    if (canvasContext.sourceJump?.origin.projectId === project?.id && canvasContext.sourceJump) setNoProjectFor(undefined);
    if (canvasContext.returningAnswer?.projectId === project?.id && canvasContext.returningAnswer) setNoProjectFor(undefined);
  },[canvasContext.sourceJump,canvasContext.returningAnswer,project?.id]);
  return <ConversationPanel canvasContext={canvasContext} key={scope ? "project:" + scope.id : "no-project"} open={open} enabled={enabled} projectId={scope?.id}
    entryApproval={entryApproval} lastKnownLogin={lastKnownLogin} setLastKnownLogin={setLastKnownLogin}
    targetProject={project} initialSelection={lastSelection.current.get(scope?.id) ?? (openedEntry?.projectId === scope?.id ? openedEntry?.id : undefined)} rememberSelection={id=>lastSelection.current.set(scope?.id,id)}
    showEntry={entry => {
      const movedDraft = entry.projectId !== scope?.id && drafts.get(entry.id);
      if (movedDraft) {
        const targetDrafts = draftsByScope.get(entry.projectId) ?? new Map<string, ChatDraft>();
        targetDrafts.set(entry.id, movedDraft);
        draftsByScope.set(entry.projectId, targetDrafts);
        drafts.delete(entry.id);
      }
      lastSelection.current.set(entry.projectId,entry.id);
      setOpenedEntry(entry);
      if (project) setNoProjectFor(entry.projectId ? undefined : project.id);
    }}
    modelChoices={modelChoices} setModelChoices={setModelChoices} planChoices={planChoices} setPlanChoices={setPlanChoices} planHintSeen={planHintSeen}
    strictPermissionDrafts={strictPermissionDrafts} setStrictPermissionDrafts={setStrictPermissionDrafts}
    interrupts={interrupts} updateInterrupt={updateInterrupt} sendingConversations={sendingConversations} updateSend={updateSend}
    sendErrors={sendErrors} restoreOriginalDraft={restoreOriginalDraft}
    sendCooldowns={sendCooldowns} deferSend={deferSend}
    layoutControl={layoutControl} drafts={drafts} writeDraft={writeDraft} acceptedDrafts={acceptedDrafts.current}
    unconfirmedDisclosures={unconfirmedDisclosures} candidateAttempts={candidateAttempts.current}
    pinRemovals={pinRemovals} transcriptEvidence={transcriptEvidence} transcriptPositions={transcriptPositions}
    approvalSubmissions={approvalSubmissions} setApprovalSubmission={setApprovalSubmission}
    announcedStatus={announcedStatus} answerApprovalReturn={answerApprovalReturn} focusAfterScopeChange={focusAfterScopeChange}
    scopeControl={project ? <select aria-label={ui("对话范围")} value={noProject ? "none" : "current"}
      onChange={event => {
        focusAfterScopeChange.current = (event.target.value === 'none') !== noProject;
        answerApprovalReturn.current = undefined;
        if (returningAnswer) canvasContext.finishAnswerReturn();
        setOpenedEntry(undefined);
        setNoProjectFor(event.target.value === "none" ? project.id : undefined);
      }}>
      <option value="current">{project.name}</option><option value="none">{ui("无项目")}</option>
    </select> : null} />;
}

function ConversationPanel({ canvasContext, open, enabled, projectId, entryApproval, lastKnownLogin, setLastKnownLogin, targetProject, initialSelection, rememberSelection, showEntry, scopeControl, layoutControl, drafts, writeDraft, acceptedDrafts, unconfirmedDisclosures, candidateAttempts, announcedStatus, answerApprovalReturn, focusAfterScopeChange, modelChoices, setModelChoices, planChoices, setPlanChoices, strictPermissionDrafts, setStrictPermissionDrafts, planHintSeen, interrupts, updateInterrupt, sendingConversations, updateSend, sendErrors, restoreOriginalDraft, sendCooldowns, deferSend, pinRemovals, transcriptEvidence, transcriptPositions, approvalSubmissions, setApprovalSubmission }: {
  canvasContext: CanvasContext; targetProject: ChatProject | undefined; initialSelection: string | undefined; rememberSelection:(id:string)=>void; showEntry: (entry: Conversation) => void;
  open: boolean; enabled: boolean; projectId: string | undefined; scopeControl: React.ReactNode; layoutControl: ChatLayoutControl;
  entryApproval: HTMLSpanElement | null; lastKnownLogin: boolean | undefined; setLastKnownLogin(loggedIn: boolean): void;
  drafts: Map<string, ChatDraft>; writeDraft(id: string, draft: ChatDraft): void;
  acceptedDrafts: Map<string, AcceptedDraft>; candidateAttempts:Map<string,CandidateAttempt>;
  unconfirmedDisclosures: Map<string, UnconfirmedDisclosure>;
  pinRemovals: ReturnType<typeof usePinRemovals>;
  transcriptEvidence: TranscriptEvidence;
  transcriptPositions: Map<string, TranscriptPosition>;
  approvalSubmissions: ReadonlyMap<string, ApprovalSubmission>;
  setApprovalSubmission(key: string, submission: ApprovalSubmission | undefined): void;
  announcedStatus: AnnouncedChatStatus;
  answerApprovalReturn: React.RefObject<AnswerApprovalReturn | undefined>;
  focusAfterScopeChange: React.RefObject<boolean>;
  modelChoices: Record<string, string>; setModelChoices: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  planChoices: Record<string, boolean>; setPlanChoices: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  strictPermissionDrafts: ReadonlySet<string>;
  setStrictPermissionDrafts: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
  planHintSeen: React.RefObject<boolean>;
  interrupts: ReadonlyMap<string, ComposerInterrupt>;
  updateInterrupt(key: string, previous: ComposerInterrupt | undefined, next: ComposerInterrupt | undefined): boolean;
  sendingConversations: ReadonlyMap<string, ComposerSend>;
  sendErrors: ReadonlyMap<string, ComposerDraftRecoveries>;
  restoreOriginalDraft(key: string, id: string): boolean;
  sendCooldowns: ReadonlyMap<string, unknown>;
  deferSend(key: string): void;
  updateSend(key: string, previous: ComposerSend | undefined, next: ComposerSend | undefined, error?: ComposerSendRecovery): boolean;
}) {
  const ui = useChatText();
  const tooltips = useTooltips();
  const [directory, setDirectory] = useState<{path:string | null | undefined; signature:string | undefined}>();
  const workspaceDirectory = directory?.path;
  const [chatStatus, setChatStatus] = useState<ChatStatus>();
  const [approvalAccessDenied, setApprovalAccessDenied] = useState(false);
  const approvalReadBoundary = useRef(new AbortController());
  const [conversations, setConversations] = useState<Conversation[]>();
  const latestConversations = useRef(conversations);
  latestConversations.current = conversations;
  const [qualifiedOpenAIAvailable, setQualifiedOpenAIAvailable] = useState(false);
  const scopeReady = layoutControl.scope === 'ready';
  const loggedIn = scopeReady && chatStatus?.loggedIn === true;
  const qualifiedConversationVisible = !!projectId && (qualifiedOpenAIAvailable || !!conversations?.some(row => row.qualifiedOpenAI));
  const conversationVisible = scopeReady && !approvalAccessDenied && (loggedIn || qualifiedConversationVisible);
  const closedApprovalsReady = layoutControl.closedApprovalsReady;
  const monitorClosedApprovals = closedApprovalsReady && (lastKnownLogin !== false || qualifiedConversationVisible);
  const [openAIReview, setOpenAIReview] = useState<OpenAIReview>();
  const [externalReview, setExternalReview] = useState<ExternalReview>();
  const [externalRefusal, setExternalRefusal] = useState<DisclosureSnapshot>();
  const previewRequest = useRef<AbortController | undefined>(undefined);
  const externalReviewRequest = useRef<AbortController | undefined>(undefined);
  const [checkingExternalReview, setCheckingExternalReview] = useState(false);
  const latestExternalAgreement = useRef<DisclosureSnapshot | undefined>(undefined);
  function abortExternalReview() {
    externalReviewRequest.current?.abort();
    externalReviewRequest.current = undefined;
    setCheckingExternalReview(false);
  }
  useEffect(() => () => {
    previewRequest.current?.abort();
    externalReviewRequest.current?.abort();
  }, []);
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelection);
  useEffect(()=>{ if (selectedId) rememberSelection(selectedId); },[selectedId]);
  const [externalPage, setExternalPage] = useState<ExternalPage>();
  const [externalId, setExternalId] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [detail, updateDetail] = useState<ConversationDetail>();
  const setDetail = useCallback((action: SetStateAction<ConversationDetail | undefined>) => {
    updateDetail(previous => {
      const next = typeof action === 'function' ? action(previous) : action;
      const check = previous?.nativePreviewCheck;
      const turn = next?.nativeTurn;
      if (!previous || !next?.busy || turn?.status !== 'inProgress' ||
          previous.id !== next.id || previous.projectId !== next.projectId || previous.threadId !== next.threadId ||
          previous.nativeTurn?.id !== turn.id) return next;
      if (previous.rejectedTurnId === turn.id && next.rejectedTurnId !== turn.id) return previous;
      if (!check || next.rejectedTurnId === turn.id ||
          (next.nativePreviewCheck && comparePreview(next.nativePreviewCheck, check) >= 0)) return next;
      // A newer action receipt can update controls without having checked the native preview.
      const messages = next.messages.filter(message => !message.preview);
      if (!check.unverified) messages.push(...previous.messages.filter(message => message.preview));
      messages.sort((first, second) => (first.nativeOrder ?? 0) - (second.nativeOrder ?? 0));
      const nativeContextUsage = next.nativePreviewRevision === previous.nativePreviewRevision ? previous.nativeContextUsage : undefined;
      return { ...next, messages, nativePreviewCheck: check, ...(nativeContextUsage && { nativeContextUsage }) };
    });
  }, []);
  const [livePreview, setLivePreview] = useState<{ key: string; update?: NativePreviewUpdate; minimumRead?: number }>();
  const [previewReadback, setPreviewReadback] = useState(0);
  const lastSelectedDetail = useRef<Pick<ConversationDetail, 'id' | 'threadId'> | undefined>(undefined);
  const [localPins, setLocalPins] = useState<{id: string; cards: PinnedCard[]; pdfs:PinnedPdf[]; objects:ObjectChip[]}>();
  const [actionPending, setPending] = useState(false);
  const composerKey = selectedId ? JSON.stringify([projectId, selectedId]) : undefined;
  const sendAttempt = composerKey ? sendingConversations.get(composerKey) : undefined;
  const sendError = composerKey ? sendErrors.get(composerKey) : undefined;
  const sending = !!sendAttempt?.pending;
  const preparingToSend = sending && !sendAttempt?.editingNext;
  const pending = actionPending || preparingToSend;
  const sendCoolingDown = !!composerKey && sendCooldowns.has(composerKey);
  const [planHintFor, setPlanHintFor] = useState<string>();
  useEffect(() => {
    if (!planHintFor) return;
    const timeout = window.setTimeout(() => setPlanHintFor(undefined), 4000);
    return () => window.clearTimeout(timeout);
  }, [planHintFor]);
  const [refresh, setRefresh] = useState(0);
  const [statusError, setStatusError] = useState("");
  const [listError, setListError] = useState("");
  const [listEntry, setListEntry] = useState<'scope' | 'search' | undefined>(() => focusAfterScopeChange.current ? 'scope' : undefined);
  const listOpen = listEntry !== undefined;
  const [searchSession, setSearchSession] = useState<{ scope: string; location?: { id: string; keyword: string } }>();
  const [searchRead, setSearchRead] = useState<{ state: 'ready'; scope: string } | { state: 'denied' }>();
  const searchInput = useRef<HTMLInputElement>(null);
  const searchReadingFocus = useRef<HTMLElement | undefined>(undefined);
  const [detailThreadRevision, reviseDetailThread] = useState(0);
  const [checkingListApproval, setCheckingListApproval] = useState(false);
  const listId = useId();
  const [detailError, setDetailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [publicVerificationForm, setPublicVerificationForm] = useState<{ key: string; receiptId?: string }>();
  const [publicVerificationNotice, setPublicVerificationNotice] = useState<{ key: string; id: string; text: string }>();
  const [openPins,setOpenPins] = useState(false);
  useEffect(() => setOpenPins(false), [selectedId]);
  const pinSummary = useRef<HTMLElement>(null);
  const pinUndoButtons = useRef(new Map<string, HTMLButtonElement>()).current;
  const pinFocus = useRef<PinFocus | undefined>(undefined);
  const pinToRefresh = useRef<{ operation: PinReadback } | undefined>(undefined);
  const [added,setAdded] = useState<{conversationId:string;paragraph:number}>();
  const chatPanel = useRef<HTMLElement>(null);
  const conversationTrigger = useRef<HTMLButtonElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const lastPanelFocus = useRef<{ node: HTMLElement; conversationId: string | undefined } | undefined>(undefined);
  const handledOpen = useRef(layoutControl.opened);
  const [removal, setRemoval] = useState<{ id: string; projectId: string | undefined; threadId: string | null; title: string; project: string }>();
  const sourceNavigation = useRef<object | undefined>(undefined);
  const answerReturnCheck = useRef<AnswerReturnCheck | undefined>(undefined);
  const transcript = useRef<HTMLDivElement>(null);
  const transcriptScroll = useRef<{ key: string; log: HTMLDivElement; following: boolean; restoredTop?: number; offscreen?: true }>(undefined);
  const focusedTool = useRef<{ key: string; messageId: string; part: 'toggle' | 'output'; target: HTMLElement }>(undefined);
  const [, refreshTranscriptLayout] = useState(0);
  const current = detail && detail.id === selectedId && detail.projectId === projectId ? detail : undefined;
  const diagnosticDetail = current?.projectId === projectId ? current : undefined;
  const pinScope = projectId && selectedId ? { projectId, conversationId: selectedId } : undefined;
  const activePinScope = pinScope && pinScopeKey(pinScope);
  const pinOperations = [...pinRemovals.operations.values()].filter(({ scope }) =>
    scope.projectId === projectId && scope.conversationId === selectedId);
  const writingPins = pinOperations.some(operation => operation.phase !== 'undoable');
  const checkingPins = pinOperations.some(operation => operation.phase === 'checking' || operation.phase === 'unconfirmed');
  const waitingOnRemovedPin = pinOperations.some(operation => operation.target.deleted);
  const hiddenPins = new Set(pinOperations.filter(operation => operation.target.deleted || operation.phase !== 'undoable')
    .map(operation => pinTargetKey(operation.target)));
  const pinResult = activePinScope ? pinRemovals.results.get(activePinScope) : undefined;
  const pinErrors = [...pinRemovals.errors].filter(([, { scope }]) =>
    scope.projectId === projectId && scope.conversationId === selectedId);
  const lastPinResult = useRef({ scope: activePinScope, result: pinResult });
  useLayoutEffect(() => {
    // A previous selection can still have cached details while this selection is loading.
    setDetail(previous => previous?.id === selectedId ? previous : undefined);
    setLocalPins(previous => previous?.id === selectedId ? previous : undefined);
    setDetailError('');
    lastSelectedDetail.current = undefined;
    setSearchRead(undefined);
  }, [selectedId]);
  useLayoutEffect(() => {
    const previous = lastPinResult.current;
    lastPinResult.current = { scope: activePinScope, result: pinResult };
    if (!selectedId || !pinResult || previous.scope !== activePinScope || previous.result === pinResult) return;
    setDetail(detail => detail?.id === selectedId ? { ...detail, ...pinResult } : detail);
    setLocalPins(previous => previous?.id === selectedId
      ? { ...previous, cards: pinResult.pinnedCards, pdfs: pinResult.pinnedPdfs, objects: pinResult.pinnedObjects } : previous);
  }, [activePinScope, pinResult, selectedId]);
  useEffect(() => {
    function releaseFocus(event: Event) {
      const focused = pinFocus.current;
      if (!focused || !(event.target instanceof Node) || focused.node.contains(event.target)) return;
      if (event.type === 'focusin' && event.target === document.body && !focused.node.isConnected) return;
      pinFocus.current = undefined;
    }
    document.addEventListener('focusin', releaseFocus);
    document.addEventListener('pointerdown', releaseFocus);
    return () => {
      document.removeEventListener('focusin', releaseFocus);
      document.removeEventListener('pointerdown', releaseFocus);
    };
  }, []);
  useLayoutEffect(() => {
    const focused = pinFocus.current;
    if (!focused) return;
    if (!open || listOpen || !conversationVisible || focused.conversationId !== selectedId ||
        (document.activeElement !== focused.node && (focused.node.isConnected || document.activeElement !== document.body))) {
      pinFocus.current = undefined;
      return;
    }
    const fallback = pinSummary.current ?? conversationTrigger.current;
    if (focused.stage === 'awaiting-undo') {
      const undo = pinUndoButtons.get(focused.targetKey);
      if (undo && !undo.disabled) {
        pinFocus.current = { ...focused, node: undo, stage: 'action' };
        undo.focus({ preventScroll: true });
        return;
      }
      const waiting = pinOperations.some(operation => pinTargetKey(operation.target) === focused.targetKey);
      if (waiting && fallback) {
        if (!focused.node.isConnected) {
          pinFocus.current = { ...focused, node: fallback };
          fallback.focus({ preventScroll: true });
        }
        return;
      }
    }
    if (focused.stage === 'action' && focused.node.isConnected) return;
    pinFocus.current = undefined;
    if (!focused.node.isConnected) fallback?.focus({ preventScroll: true });
  });
  const reads = useRef(new Map<string, ConversationRead>()).current;
  const [, showConversationReads] = useState(0);
  function rememberConversationRead(id: string, threadId: string | null, state?: ConversationRead['state']) {
    const previous = reads.get(id);
    if (state ? previous?.threadId === threadId && previous.state === state : !previous) return;
    if (state) reads.set(id, { threadId, state, follow: state === 'running' || (previous?.threadId === threadId && previous.follow) });
    else reads.delete(id);
    showConversationReads(value => value + 1);
  }
  useEffect(() => {
    if (current?.id && current.projectId === projectId) rememberConversationRead(current.id, current.threadId,
      detailError ? 'failed' : current.busy ? 'running' : undefined);
  }, [current, detailError, projectId]);
  useLayoutEffect(() => {
    if (!open) return;
    if (focusAfterScopeChange.current) {
      focusAfterScopeChange.current = false;
      return;
    }
    if (handledOpen.current === layoutControl.opened) return;
    handledOpen.current = layoutControl.opened;
    const previous = lastPanelFocus.current;
    const node = previous?.node;
    const stillAvailable = previous?.conversationId === selectedId && node && chatPanel.current?.contains(node) &&
      node.getClientRects().length && !node.matches(':disabled, [aria-disabled="true"]');
    (stillAvailable ? node : conversationTrigger.current)?.focus({ preventScroll: true });
  }, [open, layoutControl.opened, selectedId, focusAfterScopeChange]);
  const approvalWaiting = current?.pendingApproval || (current?.request && current.request.type !== 'input');
  const stopAttempt = composerKey ? interrupts.get(composerKey) : undefined;
  const awaitingStop = !!stopAttempt;
  const stopAvailable = !!current && current.projectId === projectId && !approvalWaiting && !!(current.activeTurnId || awaitingStop);
  const stopping = !!current?.interrupting || awaitingStop;
  const stopUnconfirmed = stopAttempt && stopAttempt.state !== 'requesting' &&
    (!current?.busy || !!detailError || (stopAttempt.state === 'checking' && !current.interrupting));
  const stopControl = useRef<HTMLButtonElement>(null);
  const focusStoppedDraft = useRef<string | undefined>(undefined);
  const previousStop = useRef<{ id: string | undefined; available: boolean } | undefined>(undefined);
  const pinnedCards = localPins && localPins.id === selectedId && detailError ? localPins.cards : current?.pinnedCards;
  const pinnedPdfs = localPins && localPins.id === selectedId && detailError ? localPins.pdfs : current?.pinnedPdfs;
  const pinnedObjects = localPins && localPins.id === selectedId && detailError ? localPins.objects : current?.pinnedObjects;
  const pinRevision = pinnedCards?.length || pinnedPdfs?.length || pinnedObjects?.length || current?.pendingObjects?.length ? canvasContext.revision : undefined;
  const draft = (selectedId && drafts.get(selectedId)) || emptyDraft;
  const question = draft.parts.filter(part => typeof part === "string").join("");
  const hasInlineCards = draft.parts.some(part => typeof part !== "string");
  const paragraph = projectId && !hasInlineCards ? candidateParagraph(question) : undefined;
  const fixedCount = (pinnedCards?.length ?? 0) + (pinnedPdfs?.length ?? 0) + (pinnedObjects?.length ?? 0);
  function readRoundMaterials() {
    const materials = new Map<string, RoundMaterial>();
    const inlineIds = new Set<string>();
    if (projectId && current?.projectId === projectId && targetProject?.id === projectId) {
      const include = (kind:ContextTarget['kind'] | 'card', id:string, title:string) => {
        const version = canvasContext.materialVersion(projectId,kind,id);
        if (version) materials.set(disclosureMaterialKey(version.material), { title: version.title ?? title, material: version.material });
      };
      for (const part of draft.parts) if (typeof part !== 'string' && parseCardReference(part.reference).projectId === projectId) {
        inlineIds.add(part.cardId);
        include('card',part.cardId,part.title);
      }
      for (const card of [...(current.pendingCards ?? []),...(pinnedCards ?? [])]) include('card',card.cardId,card.title);
      for (const object of [...(current.pendingObjects ?? []),...(pinnedObjects ?? [])]) include(object.kind,object.id,object.title);
      for (const pdf of pinnedPdfs ?? []) if (!pdf.deleted) materials.set('pdf:'+pdf.assetId,
        { title:pdf.name, material:{kind:'pdf',id:pdf.assetId,version:pdf.version} });
    }
    return { materials, inlineIds };
  }
  const { materials, inlineIds } = readRoundMaterials();
  const editor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const previous = previousStop.current;
    previousStop.current = { id: selectedId, available: stopAvailable };
    if (previous?.id !== selectedId || !selectedId || !previous?.available || stopAvailable) return;
    if (composerKey && !sendCooldowns.has(composerKey)) deferSend(composerKey);
    if (focusStoppedDraft.current === selectedId && open &&
      (document.activeElement === document.body || document.activeElement === stopControl.current)) {
      editor.current?.focus({ preventScroll: true });
    }
    focusStoppedDraft.current = undefined;
  }, [open, selectedId, stopAvailable, composerKey, sendCooldowns, deferSend]);
  const selection = useRef(selectedId);
  selection.current = selectedId;
  const [listedApprovals, setListedApprovals] = useState<ApprovalTarget[]>([]);
  const [approvalVisit, setApprovalVisit] = useState<ApprovalVisit>();
  const [approvalAnnouncements, setApprovalAnnouncements] = useState<ApprovalTarget[]>([]);
  const [approvalDecisions, setApprovalDecisions] = useState<{ key: string; text: string }[]>([]);
  const [turnAnnouncement, setTurnAnnouncement] = useState<{ key: string; text: string }>();
  const approvalReadOrder = useRef(0);
  const latestApprovalReads = useRef(new Map<string, number>());
  const approvalCheck = useRef<ApprovalCheck | undefined>(undefined);
  function closeConversationList(restoreFocus = true) {
    approvalCheck.current?.controller.abort();
    setCheckingListApproval(false);
    setListEntry(undefined);
    if (restoreFocus) conversationTrigger.current?.focus({ preventScroll: true });
  }
  function rememberTranscriptReading() {
    const position = transcriptScroll.current;
    const log = transcript.current;
    if (!position || !log?.clientHeight || listOpen) return;
    const toolTops = new Map<string, number>();
    for (const tool of log.querySelectorAll<HTMLElement>('article[data-message-id] .agent-chat-tool-output:not([hidden])')) {
      const messageId = tool.closest<HTMLElement>('article[data-message-id]')?.dataset.messageId;
      if (messageId && tool.scrollTop) toolTops.set(messageId, tool.scrollTop);
    }
    transcriptPositions.set(position.key, { top: log.scrollTop, following: position.following, expanded: openTranscriptExpansions(log), toolTops });
  }
  function pauseTranscriptFollowing() {
    const position = transcriptScroll.current;
    const log = transcript.current;
    if (!position || !log?.clientHeight || listOpen) return;
    position.following = false;
    transcriptPositions.set(position.key, { ...transcriptPositions.get(position.key), top: log.scrollTop, following: false });
  }
  function rememberToolExpansion(messageId: string, expanded: boolean) {
    pauseTranscriptFollowing();
    if (!composerKey) return;
    const saved = transcriptPositions.get(composerKey);
    if (!saved) return;
    const tools = new Map(saved.expanded);
    if (expanded) tools.set(messageId, ['tool']);
    else tools.delete(messageId);
    transcriptPositions.set(composerKey, { ...saved, expanded: tools });
  }
  function revokeApprovalAccess() {
    approvalReadBoundary.current.abort();
    approvalReadBoundary.current = new AbortController();
    approvalCheck.current?.controller.abort();
    latestConversations.current = undefined;
    setConversations(undefined);
    setQualifiedOpenAIAvailable(false);
    setDirectory(undefined);
    setListedApprovals([]);
    setDetail(undefined);
    setLivePreview(undefined);
    lastSelectedDetail.current = undefined;
    setSearchRead(undefined);
    setLocalPins(undefined);
    setApprovalVisit(undefined);
    const attempt = composerKey ? interrupts.get(composerKey) : undefined;
    if (composerKey && attempt && (attempt.previews.length || attempt.history.length))
      updateInterrupt(composerKey, attempt, { ...attempt, previews: [], history: [] });
    reads.clear();
    setApprovalAccessDenied(true);
  }
  const approvalHeading = useRef<HTMLHeadingElement>(null);
  const keyboardApproval = useRef<{ key: string; heading: HTMLHeadingElement } | undefined>(undefined);
  const returning = canvasContext.returningAnswer;
  useLayoutEffect(() => {
    if (answerReturnCheck.current?.answer !== returning) answerReturnCheck.current = undefined;
  }, [returning]);
  const savedVisit = answerApprovalReturn.current;
  const carriedVisit = returning && savedVisit?.answer === returning && current?.id === returning.conversationId &&
    projectId === returning.projectId && current.projectId === returning.projectId ? savedVisit.visit : undefined;
  const originDraftIdOf = (visit: ApprovalVisit | undefined) => visit?.originId && conversations?.some(row =>
    row.id === visit.originId && row.projectId === projectId && !row.qualifiedOpenAI) ? visit.originId : undefined;
  const cardForVisit = (visit: ApprovalVisit | undefined) => visit && current?.threadId === visit.target.threadId
    ? current.messages.find(({ approval }) => approval && approvalKey(approvalTarget(current, approval)) === approvalKey(visit.target))?.approval
    : undefined;
  const carriedCard = cardForVisit(carriedVisit);
  const restoredApproval = originDraftIdOf(carriedVisit) && (
    canReturnFromApproval(carriedCard) || carriedCard?.state === 'submitting' ||
    (carriedCard?.state === 'pending' && current?.busy && current.activeTurnId === carriedCard.turnId && !current.interrupting)
  ) ? carriedVisit : undefined;
  const visitingApproval = approvalVisit && approvalVisit.target.conversationId === selectedId ? approvalVisit : restoredApproval;
  function rememberApprovalTargets(id: string, order: number, targets: ApprovalTarget[], detail?: ConversationDetail) {
    // List discovery and the explicit jump can read the same conversation concurrently.
    if (order < (latestApprovalReads.current.get(id) ?? 0)) return false;
    latestApprovalReads.current.set(id, order);
    const check = approvalCheck.current;
    if (check?.target.conversationId === id) check.latest = detail && targets.length ? { detail, targets } : undefined;
    setListedApprovals(previous => {
      const known = previous.filter(target => target.conversationId === id);
      if (known.length === targets.length && known.every((target, index) => approvalKey(target) === approvalKey(targets[index]!))) return previous;
      return [...previous.filter(target => target.conversationId !== id), ...targets];
    });
    return true;
  }
  function selectConversation(id: string | undefined, returningToAnswer = false) {
    rememberTranscriptReading();
    sourceNavigation.current = undefined;
    if (!returningToAnswer) {
      answerApprovalReturn.current = undefined;
      answerReturnCheck.current = undefined;
      if (returning) canvasContext.finishAnswerReturn();
    }
    approvalCheck.current?.controller.abort();
    setListEntry(undefined);
    setApprovalVisit(undefined);
    selection.current = id;
    setSelectedId(id);
  }
  const [focusDraft, setFocusDraft] = useState<string>();
  useLayoutEffect(() => {
    if (!open) {
      sourceNavigation.current = undefined;
      setApprovalAnnouncements([]);
      setListEntry(undefined);
      lastSelectedDetail.current = undefined;
      setSearchRead(undefined);
      setFocusDraft(undefined);
      setRemoval(undefined);
    }
    return () => approvalCheck.current?.controller.abort();
  }, [open]);
  useLayoutEffect(() => {
    if (!enabled) setApprovalVisit(undefined);
  }, [enabled]);
  useLayoutEffect(() => {
    if (conversationVisible || monitorClosedApprovals && scopeReady) return;
    approvalCheck.current?.controller.abort();
    setListedApprovals([]);
    setApprovalAnnouncements([]);
  }, [conversationVisible, monitorClosedApprovals, scopeReady]);
  useLayoutEffect(() => {
    if (pending) approvalCheck.current?.controller.abort();
  }, [pending]);
  useEffect(() => {
    if (approvalVisit && !visitingApproval) setApprovalVisit(undefined);
  }, [approvalVisit, visitingApproval]);
  const [insertNotice, setInsertNotice] = useState<{ id: string; count: number; preserved: boolean }>();
  const [insertError, setInsertError] = useState("");
  useEffect(() => {
    if (!open || listOpen || !focusDraft) return;
    if (focusDraft !== selectedId) setFocusDraft(undefined);
    else if (editor.current && current) {
      editor.current.focus();
      setFocusDraft(undefined);
    }
  }, [open, listOpen, focusDraft, current, selectedId]);
  function projectMismatch(project: ChatProject) {
    if (project.id === projectId) return;
    return projectId && targetProject
      ? ui("卡片属于「{0}」，当前对话属于「{1}」。", project.name, targetProject.name)
      : ui("卡片属于「{0}」，请选择该项目的对话。", project.name);
  }
  useEffect(() => {
    const menu = canvasContext.cardMenu;
    if (menu && targetProject && menu.project.id !== targetProject.id) canvasContext.closeCardMenu();
  }, [canvasContext.cardMenu, targetProject?.id, projectId]);
  const jump = canvasContext.sourceJump;
  useEffect(()=>{
    if (jump && jump.origin.projectId === projectId) selectConversation(jump.origin.conversationId);
  },[jump,projectId]);
  useEffect(() => {
    if (!returning || returning.projectId !== projectId) return;
    if (returning.conversationId !== selection.current) selectConversation(returning.conversationId, true);
    else if (listOpen) closeConversationList(false);
  }, [projectId,returning]);
  const lastMessage = current?.messages.at(-1);
  const scopedRows = (conversations ?? []).filter(row => row.projectId === projectId);
  const scopedRowsById = new Map(scopedRows.map(row => [row.id, row]));
  const shortIds = new Set<string>();
  const duplicateShortIds = new Set<string>();
  for (const conversation of scopedRows) {
    const short = conversation.id.slice(-8);
    if (shortIds.has(short)) duplicateShortIds.add(short);
    shortIds.add(short);
  }
  function conversationName(id: string) {
    const title = scopedRowsById.get(id)?.title;
    if (typeof title === 'string' && title.trim()) return title.trim();
    const short = id.slice(-8);
    return ui("对话 {0}", duplicateShortIds.has(short) ? id : short);
  }
  const otherApprovalGroups = scopedRows.flatMap(row => row.id !== selectedId && row.pendingApproval
    ? [listedApprovals.filter(target => target.conversationId === row.id && target.threadId === row.threadId)] : []).filter(group => group.length);
  const otherApprovals = otherApprovalGroups.flat();
  const approvalGroups = new Map(otherApprovalGroups.map(group => [group[0]!.conversationId, group]));
  const hasUnverifiedApproval = scopedRows.some(row => row.id !== selectedId && row.pendingApproval && !approvalGroups.has(row.id));
  const showEntryApproval = monitorClosedApprovals && scopeReady && !approvalAccessDenied;
  const currentEntry = selectedId ? scopedRowsById.get(selectedId) : undefined;
  const publicVerificationEntry = current ?? currentEntry;
  const publicVerificationScope = open && conversationVisible && publicVerificationEntry?.publicVerification && publicVerificationEntry.threadId
    ? { conversationId: publicVerificationEntry.id, threadId: publicVerificationEntry.threadId, projectId } : undefined;
  const publicVerificationScopeKey = publicVerificationScope
    ? JSON.stringify([projectId, publicVerificationScope.conversationId, publicVerificationScope.threadId, layoutControl.opened]) : undefined;
  const publicVerification = usePublicVerificationActivities(publicVerificationScope, refresh, chatRequest, publicVerificationReadDenied);
  const publicVerificationActivities = publicVerification.value?.activities ?? [];
  const publicVerificationDisabled = !current?.publicVerification || !!(detailError || publicVerification.value?.error || current.busy || pending || stopping ||
    current.nativeTurnUnconfirmed || current.nativeDispatch?.status === 'checking' || current.nativeDispatch?.status === 'blocked');
  const resumedVerification = publicVerificationForm?.receiptId
    ? publicVerificationActivities.find(row => row.id === publicVerificationForm.receiptId && row.state === 'pending') : undefined;
  const searchIdentity = open && conversationVisible && currentEntry
    ? JSON.stringify([projectId, currentEntry.id, currentEntry.threadId, layoutControl.opened]) : undefined;
  const searchScope = searchRead?.state === 'denied' ? undefined : searchIdentity;
  const searchOpen = searchScope !== undefined && !listOpen && searchSession?.scope === searchScope;
  const searchState: ChatSearchState = detailError ? 'failed'
    : searchRead?.state === 'ready' && searchRead.scope === searchIdentity && current?.threadId === currentEntry?.threadId ? 'ready' : 'loading';
  useLayoutEffect(() => {
    if (searchOpen || !searchSession) return;
    setSearchSession(undefined);
    if (open && !listOpen && document.activeElement === document.body) moreTrigger.current?.focus({ preventScroll: true });
  }, [listOpen, open, searchOpen, searchSession]);
  useLayoutEffect(() => {
    const target = searchReadingFocus.current;
    if (!searchOpen) searchReadingFocus.current = undefined;
    else if (target && !target.isConnected) {
      searchReadingFocus.current = undefined;
      if (document.activeElement === document.body) searchInput.current?.focus({ preventScroll: true });
    }
  });
  const currentApprovals = current && currentEntry ? pendingApprovalTargets(current, currentEntry) : [];
  const activeApprovals = [...otherApprovals, ...currentApprovals];
  useEffect(() => {
    if (!open || !conversationVisible) return;
    const activeKeys = new Set(activeApprovals.map(approvalKey));
    const added = activeApprovals.filter(target => {
      const key = approvalKey(target);
      if (announcedStatus.approvals.has(key)) return false;
      announcedStatus.approvals.add(key);
      return true;
    });
    setApprovalAnnouncements(previous => {
      const remaining = previous.filter(target => activeKeys.has(approvalKey(target)));
      return !added.length && remaining.length === previous.length ? previous : [...remaining, ...added];
    });
  }, [open, conversationVisible, projectId, selectedId, current, conversations, listedApprovals]);
  const lifecycleScope = current?.threadId && current.projectId === projectId
    ? JSON.stringify([projectId, current.id, current.threadId]) : undefined;
  const nativeTurn = current?.nativeTurn;
  const previewKey = open && conversationVisible && !detailError && projectId && current?.busy && current.threadId &&
    current.nativePreviewRevision !== undefined && nativeTurn
    ? JSON.stringify([projectId, current.id, current.threadId, nativeTurn.id, layoutControl.opened]) : undefined;
  const observedPreview = previewKey && livePreview?.key === previewKey ? livePreview : undefined;
  const update = observedPreview?.update;
  const projectedPreview = current && nativeTurn?.status === 'inProgress' && update && update.state !== 'idle' &&
    update.threadId === current.threadId && update.turnId === nativeTurn.id && update.model === current.model
    ? update : undefined;
  const previewRejected = !!nativeTurn && current?.rejectedTurnId === nativeTurn.id;
  const detailCheck = current?.nativePreviewCheck;
  const latestCheck = projectedPreview && comparePreview(projectedPreview, detailCheck) >= 0 ? projectedPreview : detailCheck;
  const previewUnverified = latestCheck && ('state' in latestCheck ? latestCheck.state === 'unverified' : latestCheck.unverified);
  const previewUnavailable = observedPreview && (update?.state === 'idle' ||
    (observedPreview.minimumRead ?? 0) > (current?.previewReadOrder ?? 0));
  const needsStatusReadback = !!(detailError || previewUnavailable || previewUnverified || projectedPreview?.state === 'ended' ||
    projectedPreview?.state === 'withdrawn' || current?.nativeTurnUnconfirmed);
  const hidePreview = previewRejected || previewUnverified || previewUnavailable ||
    projectedPreview?.state === 'withdrawn' || projectedPreview?.state === 'ended';
  const detailPreviewRevision = Math.max(current?.nativePreviewRevision ?? 0, detailCheck?.revision ?? 0);
  const pushedPreview = projectedPreview?.state === 'active' && projectedPreview.revision >= detailPreviewRevision
    ? projectedPreview : undefined;
  const contextReport = needsStatusReadback || hidePreview ? undefined :
    pushedPreview && latestCheck === pushedPreview ? pushedPreview.nativeContextUsage : current?.nativeContextUsage;
  const nativeContextUsage = contextReport && current && contextReport.projectId === projectId &&
    contextReport.conversationId === current.id && contextReport.threadId === current.threadId &&
    contextReport.turnId === nativeTurn?.id && contextReport.model === current.model &&
    (!sendAttempt?.isTurn || contextReport.turnId !== sendAttempt.precedingTurnId) ? contextReport : undefined;
  let visibleDetail = current;
  if (current && (hidePreview || pushedPreview)) {
    const messages = current.messages.filter(message => !message.preview);
    if (!hidePreview && pushedPreview) {
      // A newer detail read can withdraw the tools while the existing text subscription is still valid.
      const tools: Message[] = latestCheck === pushedPreview
        ? (pushedPreview.activities ?? []).map(activity => ({ ...activity, role: 'tool', preview: true }))
        : current.messages.filter(message => message.preview && message.tool);
      messages.push(...pushedPreview.messages.map((message): Message => ({ ...message, role: 'assistant', preview: true })), ...tools);
      messages.sort((first, second) => (first.nativeOrder ?? 0) - (second.nativeOrder ?? 0));
    }
    visibleDetail = { ...current, messages };
  }
  const firstPreviewId = visibleDetail?.busy ? visibleDetail.messages.find(message => message.role === 'assistant' && message.preview)?.id : undefined;
  const lastPreviewId = visibleDetail?.busy && !approvalWaiting && !visibleDetail.request && !visibleDetail.interrupting
    ? visibleDetail.messages.findLast(message => message.role === 'assistant' && message.preview)?.id : undefined;
  // A native preview is emitted only after the backend checks this turn and its actual model.
  const previewModel = firstPreviewId && nativeTurn?.status === 'inProgress' ? current?.model : undefined;
  const previewTurnId = nativeTurn?.id;
  useEffect(() => {
    if (!previewModel || !firstPreviewId || !lifecycleScope || !previewTurnId) return;
    const rows = transcriptEvidence.models.get(lifecycleScope) ?? [];
    const existing = rows.find(row => row.turnId === previewTurnId);
    if (existing?.messageId === firstPreviewId && existing.model === previewModel) return;
    transcriptEvidence.models.set(lifecycleScope, [...rows.filter(row => row.turnId !== previewTurnId),
      { turnId: previewTurnId, messageId: firstPreviewId, model: previewModel }]);
  }, [previewModel, firstPreviewId, lifecycleScope, previewTurnId, transcriptEvidence]);
  const qualified = current?.qualifiedOpenAI ? current.qualifiedReceipt : undefined;
  const knownModels = lifecycleScope ? transcriptEvidence.models.get(lifecycleScope) ?? [] : [];
  const modelByMessage = new Map(knownModels.filter(row => row.turnId !== current?.rejectedTurnId &&
    !(previewModel && row.turnId === previewTurnId)).map(row => [row.messageId, row.model]));
  const qualifiedAnswerId = qualified && current?.messages.find(message => message.role === 'assistant')?.id;
  if (qualified && qualifiedAnswerId) modelByMessage.set(qualifiedAnswerId, qualified.model);
  if (previewModel && firstPreviewId) modelByMessage.set(firstPreviewId, previewModel);
  const projectedMessages = useTranscriptMessages(visibleDetail, conversationVisible ? lifecycleScope : undefined, !!detailError, transcriptEvidence.dividers);
  useLayoutEffect(() => {
    if (listOpen || !composerKey || !previewKey || !nativeTurn || !latestCheck || hidePreview) return;
    const attempt = interrupts.get(composerKey);
    if (!attempt || attempt.threadId !== current?.threadId || attempt.turnId !== nativeTurn.id ||
        comparePreview(latestCheck, attempt.previewCheck) <= 0) return;
    const previews = projectedMessages.filter(message => message.role === 'assistant' && message.preview);
    if (previews.length) updateInterrupt(composerKey, attempt, { ...attempt, previews, previewCheck: latestCheck });
  }, [listOpen, composerKey, previewKey, nativeTurn, latestCheck, hidePreview, current?.threadId, projectedMessages, interrupts, updateInterrupt]);
  const settlingPreviews = stopAttempt && current?.busy && !current.error && !detailError && current.threadId === stopAttempt.threadId &&
    current.nativeTurn?.id === stopAttempt.turnId && current.nativeTurn.status !== 'inProgress' && current.rejectedTurnId !== stopAttempt.turnId
    ? stopAttempt.previews.filter(preview => !projectedMessages.some(message => message.id === preview.id)) : [];
  const messages = !lifecycleScope || detailError ? projectedMessages : [...projectedMessages.flatMap(message => {
    if (message.turnStatus !== 'interrupted') return [message];
    const fragments = transcriptEvidence.interruptedPreviews.get(JSON.stringify([lifecycleScope, message.id]));
    const retained = fragments?.flatMap(fragment => {
      const recorded = projectedMessages.find(row => row.id === fragment.id);
      if (!recorded) return [fragment];
      if (!fragment.text.startsWith(recorded.text)) return [];
      const tail = fragment.text.slice(recorded.text.length).trimStart();
      return tail ? [{ ...fragment, id: 'interrupted-preview-' + fragment.id, text: tail }] : [];
    });
    return retained?.length ? [...retained, message] : [message];
  }), ...settlingPreviews];
  const lastRenderedId = messages.at(-1)?.id;
  const searchLocation = searchOpen && searchState === 'ready' ? searchSession?.location : undefined;
  function searchTranscript() {
    const log = transcript.current;
    if (!searchOpen || searchState !== 'ready' || log?.dataset.searchScope !== searchScope) return;
    if (selection.current === currentEntry?.id && latestConversations.current?.some(row => row.projectId === projectId &&
      row.id === currentEntry?.id && row.threadId === currentEntry.threadId)) return log;
  }
  function closeSearch() {
    const target = searchLocation && searchTranscript()?.querySelector<HTMLElement>(
      `:scope > article[data-message-id="${CSS.escape(searchLocation.id)}"]`);
    if (target && chatMessageMatchesSearch(target, searchLocation.keyword)) target.focus({ preventScroll: true });
    else moreTrigger.current?.focus({ preventScroll: true });
    setSearchSession(undefined);
  }
  function invalidateSearchLocation() {
    setSearchSession(previous => previous?.scope === searchScope && previous?.location
      ? { scope: previous.scope } : previous);
  }
  function locateSearchMessage(target: HTMLElement, keyword: string) {
    if (!searchSession || searchTranscript() !== target.parentElement) return;
    const id = target.dataset.messageId;
    if (id === undefined || !messages.some(message => transcriptMessageId(message) === id)) return;
    pauseTranscriptFollowing();
    setSearchSession({ ...searchSession, location: { id, keyword } });
    searchReadingFocus.current = target;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', inline: 'nearest' });
    if (transcriptScroll.current) transcriptScroll.current.restoredTop = transcriptScroll.current.log.scrollTop;
    pauseTranscriptFollowing();
  }
  const firstApproval = current?.messages.find(({ approval }) => approval && approval.threadId === current.threadId &&
    approval.turnId === current.activeTurnId && (approval.state === 'pending' || approval.state === 'submitting'))?.approval;
  useEffect(() => {
    if (!open || !conversationVisible || !current || current.projectId !== projectId || detailError) return;
    for (const { approval } of current.messages) {
      if (!approval || approval.threadId !== current.threadId) continue;
      const key = approvalKey(approvalTarget(current, approval));
      if ('description' in approval) {
        const { description, reason, details } = approval;
        transcriptEvidence.approvals.set(key, { description, reason, details });
      }
      const submission = approvalSubmissions.get(key);
      if (submission && (approval.state === 'confirmed' || (approval.state !== 'pending' && submission.pending && submission.accepted)))
        setApprovalSubmission(key, undefined);
    }
  }, [current, open, conversationVisible, projectId, detailError, transcriptEvidence, approvalSubmissions, setApprovalSubmission]);
  const terminalStatus = lifecycleScope && !detailError && !current?.busy && nativeTurn?.status !== 'inProgress'
    ? nativeTurn?.status : undefined;
  const errorPresentation = lifecycleScope ? current?.errorPresentation : undefined;
  // A failed refresh keeps the previous verified history visible, including its presentation.
  const terminalAnnouncement = nativeTurn && errorPresentation?.terminal.turnId === nativeTurn.id &&
    errorPresentation.terminal.status === nativeTurn.status ? errorPresentation.terminal.announcement : undefined;
  useLayoutEffect(() => {
    setTurnAnnouncement(undefined);
    setApprovalDecisions([]);
  }, [open, selectedId, lifecycleScope]);
  useEffect(() => {
    if (!open || !current || !lifecycleScope) return;
    if (needsStatusReadback) {
      setTurnAnnouncement(previous => previous?.key.endsWith(':started') ? undefined : previous);
      if (detailError) return;
    }
    const decisions = current.messages.flatMap(({ approval }) => {
      if (approval?.state !== 'confirmed' || approval.threadId !== current.threadId) return [];
      const key = approvalKey(approvalTarget(current, approval));
      if (!announcedStatus.approvals.has(key) || announcedStatus.decisions.has(key)) return [];
      announcedStatus.decisions.add(key);
      return [{ key, text: approval.decision === 'cancel' ? '已提交取消' : '工具请求' + decisionLabels[approval.decision] }];
    });
    if (decisions.length) setApprovalDecisions(decisions);

    const activeId = current.busy ? current.activeTurnId ?? (nativeTurn?.status === 'inProgress' ? nativeTurn.id : undefined) : undefined;
    const waiting = approvalWaiting || current.request || current.interrupting || needsStatusReadback;
    let observed = announcedStatus.turns.get(lifecycleScope);
    if (activeId && observed?.id !== activeId) {
      observed = { id: activeId, started: false, finished: false };
      announcedStatus.turns.set(lifecycleScope, observed);
    }
    if (activeId && observed && !observed.started && !observed.finished && !waiting &&
      nativeTurn?.id === activeId && nativeTurn.status === 'inProgress') {
      observed.started = true;
      setTurnAnnouncement({ key: activeId + ':started', text: 'Codex 正在处理当前回合…' });
    } else if (observed && !observed.finished && nativeTurn?.id === observed.id && terminalStatus && !needsStatusReadback) {
      observed.finished = true;
      const text = terminalAnnouncement ?? turnStatusLabels[terminalStatus];
      setTurnAnnouncement({ key: observed.id + ':' + terminalStatus, text });
    } else if (waiting || !current.busy) {
      setTurnAnnouncement(previous => previous?.key.endsWith(':started') ? undefined : previous);
    }
  }, [open, current, lifecycleScope, approvalWaiting, detailError, needsStatusReadback, announcedStatus, nativeTurn, terminalStatus, terminalAnnouncement]);
  const availableModels = chatStatus?.availableModels ?? (chatStatus?.modelAvailable ? [luna] : []);
  const choice = current && modelChoices[current.id];
  const selectedModel = choice || (current?.model === terra ? terra : luna);
  const modelAvailable = availableModels.includes(selectedModel);
  const plan = !!current && !!planChoices[current.id];
  const modelAndPlanLocked = !!current?.busy || !!approvalWaiting || awaitingStop || !!sendAttempt;
  const selectedCard = canvasContext.selected.length === 1 && !canvasContext.images.length && !canvasContext.object
    ? canvasContext.selected[0] : undefined;
  const inlineCards = selectedCard ? [selectedCard] : canvasContext.orderedCards;
  const disclosureScope = open && conversationVisible && current?.projectId === projectId && current
    ? [projectId, current.id, current.threadId, current.nativeCwd, current.model, selectedModel, choice, plan, workspaceDirectory, directory?.signature]
    : undefined;
  const selectedMaterial = projectId && selectedCard ? canvasContext.materialVersion(projectId, 'card', selectedCard)?.material : undefined;
  const selectedBody = selectedMaterial?.kind === 'card' ? selectedMaterial.body : undefined;
  const qualifiedKey = disclosureScope && qualifiedOpenAIAvailable && selectedCard && selectedBody && current &&
    !current.external && !current.threadId && !current.qualifiedOpenAI && !detailError &&
    !current.handoff && !current.busy && !awaitingStop && !current.messages.length && !current.pendingCards?.length &&
    !current.pendingObjects?.length && !pinnedCards?.length && !pinnedObjects?.length && !pinnedPdfs?.length &&
    selectedModel === luna && !plan && !hasInlineCards && !writingPins && !waitingOnRemovedPin
    ? JSON.stringify([disclosureScope, selectedCard, selectedBody]) : undefined;
  const offer = openAIReview?.key === qualifiedKey && openAIReview?.parts === draft.parts ? openAIReview : undefined;
  const canChooseParagraph = !!qualifiedKey;
  const externalTarget = disclosureScope && current?.external && !paragraph
    ? JSON.stringify([projectId, current.id, current.threadId]) : undefined;
  const externalCard = externalReview?.target === externalTarget ? externalReview : undefined;
  const externalCardVisible = !!externalCard && !sendAttempt && !current?.busy;
  const refusedExternal = !!externalTarget && externalRefusal?.key === externalTarget && externalRefusal.parts === draft.parts;
  const unconfirmedDisclosure = externalTarget ? unconfirmedDisclosures.get(externalTarget) : undefined;
  const canSubmit = !!current && (modelAvailable || !!paragraph) && (hasInlineCards || !!question.trim()) &&
    !pending && !sendAttempt && !current.busy && !current.request && !approvalWaiting && !current.qualifiedOpenAI && !offer &&
    !writingPins && !waitingOnRemovedPin && !awaitingStop && !sendCoolingDown &&
    current.nativeDispatch?.status !== 'checking' && current.nativeDispatch?.status !== 'blocked';
  const canSend = canSubmit && !externalCard;
  const sendConstraint = approvalWaiting ? ui("先处理待批准请求") : checkingPins ? ui("确认固定材料的保存状态后可发送。")
    : waitingOnRemovedPin ? ui("取消固定保存前暂缓发送。可撤销取消固定，或等待保存。") : writingPins ? ui("正在保存固定材料…")
    : current && !current.busy && !modelAvailable && !paragraph && (question.trim() || hasInlineCards) && !offer
      ? canChooseParagraph ? ui("先选择授权段落") : ui("所选模型不可用，请重新选择。") : undefined;
  const showMaterialPreview = Boolean(!offer && !paragraph && !writingPins && !waitingOnRemovedPin && !awaitingStop &&
    (question.trim() || hasInlineCards || fixedCount || materials.size));
  const materialPath = open && conversationVisible && projectId && current?.projectId === projectId && !current.busy && !current.qualifiedOpenAI && showMaterialPreview &&
    (hasInlineCards || fixedCount > 0 || materials.size > 0 || current.threadId || current.handoff) ? `/conversations/${encodeURIComponent(current.id)}/material-status` : undefined;
  const materialBody = JSON.stringify({model:selectedModel,cardIds:[...inlineIds].sort()});
  const materialKey = materialPath && JSON.stringify([materialPath,projectId,materialBody,canvasContext.revision,[...materials.keys()].sort(),
    pinnedCards?.map(card=>[card.cardId,card.deleted]),pinnedObjects?.map(object=>[object.kind,object.id,object.deleted]),
    pinnedPdfs?.map(pdf=>[pdf.assetId,pdf.version,pdf.deleted]),workspaceDirectory,directory?.signature,
    current?.handoff && [current.handoff.sourceProjectId,current.handoff.grants.map(grant=>[grant.kind,grant.id])],
    current?.threadId,lastMessage?.id,lastMessage?.answerRef?.turnId,refresh]);
  const [materialStatus,setMaterialStatus] = useState<{key:string;value:MaterialStatus} | undefined>();
  const previewStatus = materialStatus?.key === materialKey ? materialStatus?.value : undefined;
  const countVerified = !!previewStatus && previewStatus.state !== 'blocked' && previewStatus.count === materials.size;
  const foreignInline = hasInlineCards && draft.parts.some(part =>
    typeof part !== 'string' && parseCardReference(part.reference).projectId !== projectId);
  const externalBlock = chatFeedback(detailError || statusError || listError || "", ui) ||
    (projectId && foreignInline ? ui("只能引用本轮对话所属项目的卡片。") : undefined) ||
    (projectId ? previewStatus?.state === 'blocked' ? chatFeedback(previewStatus.reason, ui) : undefined :
      hasInlineCards || fixedCount || current?.pendingCards?.length || current?.pendingObjects?.length || current?.handoff
        ? ui("无项目对话只能发送文字。请移除项目材料后再发送。") : undefined);
  const externalReady = !!externalTarget && !!current?.threadId && !externalBlock && !unconfirmedDisclosure &&
    (projectId ? countVerified : !!question.trim());
  const hasVisualMaterial = [...materials.keys()].some(key => key.startsWith('image:') || key.startsWith('group:'));
  const materialVersions = externalTarget ? roundMaterialVersions(materials) : undefined;
  const externalInputs = externalTarget && current ? externalConversationInputs(current) : undefined;
  const externalKey = externalTarget && JSON.stringify([
    disclosureScope, externalInputs, materialVersions, hasVisualMaterial ? canvasContext.raisedCards : undefined,
  ]);
  const externalAgreed = !!externalKey && externalCard?.agreement?.key === externalKey && externalCard.agreement.parts === draft.parts;
  const externalAgreement = externalAgreed && externalReady && canSubmit ? externalCard.agreement : undefined;
  useLayoutEffect(() => {
    if (latestExternalAgreement.current !== externalAgreement && externalReviewRequest.current) abortExternalReview();
    latestExternalAgreement.current = externalAgreement;
  }, [externalAgreement]);
  useLayoutEffect(() => {
    if (openAIReview && !offer) {
      previewRequest.current?.abort();
      previewRequest.current = undefined;
      setOpenAIReview(undefined);
    }
    if (externalReview && !externalCard) setExternalReview(undefined);
    else if (externalCard?.agreement && (!externalAgreed || externalBlock))
      setExternalReview({ target: externalCard.target });
  }, [openAIReview, offer, externalReview, externalCard, externalAgreed, externalBlock]);
  const materialSummary = current && !actionError && !sendError?.message && !detailError && !current.error && !current.request && !current.busy &&
    !externalCard && showMaterialPreview ?
    !materialPath ? ui("本次发送将使用 0 份材料") :
      previewStatus?.state === 'ready' ? ui("本次发送将使用 {0} 份材料", previewStatus.count) :
      previewStatus?.state === 'blocked' ? chatFeedback(previewStatus.reason, ui) : previewStatus?.state === 'pending' ?
        (previewStatus.count === undefined ? ui("本轮材料将在发送时核验。") : ui("本轮选定 {0} 份材料，发送时核验权限。", previewStatus.count)) :
        ui("正在核验本轮材料权限…") : undefined;
  const generationSummary = approvalWaiting ? ui("等待你处理审批") : stopUnconfirmed ? ui("中断结果尚未确认。请刷新对话。") :
    stopping ? ui("正在中断…") : current?.request?.type === 'input' ? ui("等待你回答工具请求") : preparingToSend ? ui("正在发送…") :
      current?.busy ? current.receivedCharacters ? ui("正在生成 · 已收到 {0} 个字符", current.receivedCharacters) :
        ui("Codex 正在处理当前回合…") : sending ? ui("等待发送回执…") : undefined;
  const activeNativeTurn = current?.busy && (nativeTurn?.status === 'inProgress' || !!current.activeTurnId);
  const dispatchStatus = current?.nativeDispatch?.status;
  const delivery = sendError?.delivery;
  // A refused dispatch belongs after the turn seen when the user pressed send.
  const refusedAfterCurrentTurn = delivery?.state === 'not-started' &&
    delivery.threadId === current?.threadId && delivery.precedingTurnId === nativeTurn?.id;
  const runState: ChatRunState = stopUnconfirmed ? 'stop-unconfirmed'
    : needsStatusReadback ? 'unconfirmed'
    : stopping ? 'interrupting'
    : approvalWaiting ? 'waiting-approval'
    : current?.request?.type === 'input' ? 'waiting-input'
    : preparingToSend && sendAttempt?.isTurn ? 'sending'
    : activeNativeTurn && !previewRejected ? 'running'
    : sending && sendAttempt?.isTurn ? 'sending-receipt'
    : current?.nativeDispatch?.phase === 'opening' ? 'opening-unverified'
    : dispatchStatus === 'checking' || (dispatchStatus === 'blocked' && !current?.nativeProjectPermissionUnverified) || sendAttempt?.awaitingNativeDispatch ||
        unconfirmedDisclosure || delivery?.state === 'unconfirmed'
      ? 'dispatch-unconfirmed'
    : current?.busy || nativeTurn?.status === 'inProgress' ? 'unconfirmed'
    : refusedAfterCurrentTurn || dispatchStatus === 'not-sent' ? 'send-failed'
    : current?.rejectedTurnId ? confirmedRejectedTurn(current, current.rejectedTurnId) ? 'failed' : 'unconfirmed'
    : terminalStatus ?? (delivery?.state === 'failed' ? 'failed' : current?.threadId ? 'idle' : 'unsent');
  const permissionProof = current?.nativeProjectPermissions;
  const nativePermissions = permissionProof && projectId && !needsStatusReadback &&
    !previewRejected && !stopUnconfirmed && permissionProof.cwd === workspaceDirectory &&
    current?.threadId === permissionProof.threadId && nativeTurn?.id === permissionProof.turnId &&
    (activeNativeTurn ? nativeTurn.status === 'inProgress' : !current.busy && nativeTurn.status !== 'inProgress')
    ? permissionProof : undefined;
  const supportsPermissionSelection = !!projectId && !!current?.nativeProject && !paragraph && !hasInlineCards;
  const strictPermissionAvailable = supportsPermissionSelection && chatStatus?.nativeProjectPermissionSelection === true;
  const permissionLocked = modelAndPlanLocked || !!current?.request || runState === 'dispatch-unconfirmed' ||
    runState === 'unconfirmed' || runState === 'stop-unconfirmed' || dispatchStatus === 'checking' || dispatchStatus === 'blocked' || !!detailError;
  const strictPermission = !!composerKey && strictPermissionDrafts.has(composerKey);
  const selectPermission = useCallback((key: string, strict: boolean) => {
    setStrictPermissionDrafts(previous => {
      const next = new Set(previous);
      if (strict) next.add(key);
      else next.delete(key);
      return next;
    });
  }, [setStrictPermissionDrafts]);
  useEffect(() => {
    if (!materialPath || !materialKey) return;
    const controller = new AbortController();
    void chatRequest<MaterialStatus>(materialPath,'暂时无法核验本轮材料权限。',{
      projectId,body:JSON.parse(materialBody),signal:controller.signal,
    }).then(value=>{
      if (!controller.signal.aborted) setMaterialStatus({key:materialKey,value});
    }).catch(()=>{
      if (!controller.signal.aborted) setMaterialStatus({key:materialKey,value:{state:'blocked',reason:'暂时无法核验本轮材料权限。'}});
    });
    return ()=>controller.abort();
  }, [projectId,materialPath,materialKey,materialBody]);

  useEffect(() => {
    if (!open) return;
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") setRefresh(value => value + 1);
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !scopeReady) return;
    const controller = new AbortController();
    const pinRefresh = pinToRefresh.current;
    void chatRequest<ChatStatus>("/status", "暂时无法检查 Codex 登录状态。", { signal: controller.signal, projectId })
      .then(status => {
        if (controller.signal.aborted) return;
        setChatStatus(status);
        setLastKnownLogin(status.loggedIn);
        setStatusError("");
        if (pinRefresh && pinToRefresh.current === pinRefresh) {
          pinToRefresh.current = undefined;
          if (status.loggedIn || qualifiedConversationVisible) void pinRemovals.confirmContext(pinRefresh.operation);
        }
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (pinToRefresh.current === pinRefresh) pinToRefresh.current = undefined;
        if (accessDenied(error)) revokeApprovalAccess();
        setStatusError((error as Error).message);
      });
    return () => controller.abort();
  }, [open, refresh, projectId, scopeReady, setLastKnownLogin]);

  useEffect(() => {
    // The list is a local read of the authorized scope. Only opening chat checks Codex status.
    const readClosedList = closedApprovalsReady && (lastKnownLogin !== false || !!projectId);
    if (!scopeReady || actionPending || !(readClosedList || open && (loggedIn || projectId))) return;
    const controller = new AbortController();
    const readingApprovals = new Map<string, { controller: AbortController; row: Conversation }>();
    let timeout: number | undefined;
    function cancelApprovalReads() {
      for (const read of readingApprovals.values()) read.controller.abort();
      readingApprovals.clear();
    }
    async function readList() {
      const boundary = approvalReadBoundary.current;
      try {
        const list = await chatRequest<{ conversations: Conversation[]; workspaceDirectory?: string | null; workspaceDirectorySignature?:string; qualifiedOpenAIAvailable?: true }>(
          "/conversations", "暂时无法读取对话列表。", { signal: AbortSignal.any([controller.signal, boundary.signal]), projectId });
        if (controller.signal.aborted || boundary.signal.aborted) return;
        setApprovalAccessDenied(false);
        const rows = list.conversations.filter(row => row.projectId === projectId);
        const selectedEntry = rows.find(row => row.id === selection.current);
        const previousEntry = latestConversations.current?.find(row => row.id === selectedEntry?.id);
        const settled = lastSelectedDetail.current;
        const previousThread = previousEntry ?? (settled?.id === selectedEntry?.id ? settled : undefined);
        if (open && selectedEntry && previousThread && previousThread.threadId !== selectedEntry.threadId) {
          setSearchRead(undefined);
          reviseDetailThread(revision => revision + 1);
        }
        const selected = selectedEntry?.id ?? rows[0]?.id;
        setDirectory({path:list.workspaceDirectory,signature:list.workspaceDirectorySignature});
        setQualifiedOpenAIAvailable(list.qualifiedOpenAIAvailable === true);
        latestConversations.current = rows;
        setConversations(rows);
        setSelectedId(id => rows.some(row => row.id === id) ? id : rows[0]?.id);
        setListError("");
        setListedApprovals(previous => previous.filter(target => rows.some(row =>
          row.pendingApproval && row.projectId === target.projectId && row.id === target.conversationId && row.threadId === target.threadId)));
        const check = approvalCheck.current;
        if (check && !check.controller.signal.aborted &&
          !rows.some(row => row.pendingApproval && row.projectId === check.target.projectId &&
            row.id === check.target.conversationId && row.threadId === check.target.threadId)) {
          check.controller.abort();
          setActionError(expiredApprovalMessage);
        }
        for (const [id, read] of readingApprovals) {
          const row = rows.find(item => item.id === id);
          if (id !== selected && row?.threadId === read.row.threadId && !!row?.pendingApproval === !!read.row.pendingApproval) continue;
          read.controller.abort();
          readingApprovals.delete(id);
        }
        const qualifiedScope = projectId && (list.qualifiedOpenAIAvailable || rows.some(row => row.qualifiedOpenAI));
        if (lastKnownLogin === false && !qualifiedScope) {
          cancelApprovalReads();
          return;
        }
        for (const row of rows) {
          const read = reads.get(row.id);
          const knownRunning = open && read?.threadId === row.threadId && read.follow;
          if ((!row.pendingApproval && !knownRunning) || !row.threadId || row.id === selected || readingApprovals.has(row.id)) continue;
          const readAttempt = { controller: new AbortController(), row };
          readingApprovals.set(row.id, readAttempt);
          const detailSignal = AbortSignal.any([readAttempt.controller.signal, boundary.signal]);
          const order = ++approvalReadOrder.current;
          const path = `/conversations/${encodeURIComponent(row.id)}`;
          void chatRequest<ConversationDetail>(path, "暂时无法读取待批准请求。", { signal: detailSignal, projectId })
            .then(detail => {
              if (detailSignal.aborted || selection.current === row.id) return;
              const listed = latestConversations.current?.find(item =>
                item.id === row.id && item.projectId === row.projectId && item.threadId === row.threadId);
              if (!listed || (!listed.pendingApproval && !knownRunning)) return;
              const targets = listed.pendingApproval ? pendingApprovalTargets(detail, row) : [];
              if (rememberApprovalTargets(row.id, order, targets, detail) && open &&
                detail.id === row.id && detail.projectId === row.projectId && detail.threadId === row.threadId)
                rememberConversationRead(row.id, row.threadId, detail.busy ? 'running' : undefined);
            })
            .catch(error => {
              if (detailSignal.aborted) return;
              if (scopeAccessDenied(error)) {
                revokeApprovalAccess();
                setListError((error as Error).message);
              } else if (selection.current !== row.id && rememberApprovalTargets(row.id, order, []) && open) {
                rememberConversationRead(row.id, row.threadId, 'failed');
              }
            })
            .finally(() => {
              if (readingApprovals.get(row.id) === readAttempt) readingApprovals.delete(row.id);
            });
        }
      } catch (error) {
        if (controller.signal.aborted || boundary.signal.aborted) return;
        if (accessDenied(error)) revokeApprovalAccess();
        else {
          cancelApprovalReads();
          approvalCheck.current?.controller.abort();
          setListedApprovals([]);
        }
        setListError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(() => void readList(), 1000);
      }
    }
    void readList();
    return () => {
      controller.abort();
      cancelApprovalReads();
      window.clearTimeout(timeout);
    };
  }, [open, closedApprovalsReady, lastKnownLogin, scopeReady, loggedIn, actionPending, refresh, projectId]);

  const previewTurn = nativeTurn?.id;
  const previewThread = current?.threadId;
  useEffect(() => {
    if (!previewKey || !projectId || !selectedId) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, approvalReadBoundary.current.signal]);
    let retry: number | undefined;
    let needsReadback = true;
    let latest: NativePreviewUpdate | undefined;
    const query = new URLSearchParams({ projectId });
    const path = '/api/agent-chat/conversations/' + encodeURIComponent(selectedId) + '/preview?' + query;

    async function connect() {
      try {
        const response = await fetch(path, { credentials: 'same-origin', signal });
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          revokeApprovalAccess();
          return;
        }
        if (!response.ok) throw new Error('暂时无法读取原生对话预览。');
        await readNativePreview(response, update => {
          if (signal.aborted || update.projectId !== projectId || update.conversationId !== selectedId ||
              (update.state !== 'idle' && (update.threadId !== previewThread || update.turnId !== previewTurn)) ||
              (latest && comparePreview(update, latest) < 0)) return;
          if ((latest?.state === 'withdrawn' || latest?.state === 'ended') &&
              (update.state === 'active' || update.state === 'unverified')) return;
          const previous = latest;
          latest = update;
          needsReadback = true;
          setLivePreview({ key: previewKey!, update });
          if ((update.state === 'unverified' || update.state === 'withdrawn') && composerKey) {
            const attempt = interrupts.get(composerKey);
            if (attempt?.threadId === update.threadId && attempt.turnId === update.turnId && comparePreview(update, attempt.previewCheck) > 0)
              updateInterrupt(composerKey, attempt, { ...attempt, previews: [], previewCheck: update });
          }
          if (update.state !== 'active' && (!previous || update.state !== previous.state ||
              (update.state === 'unverified' && update.revision !== previous.revision)))
            setPreviewReadback(value => value + 1);
        });
      } catch { /* The existing detail reader also works while the preview stream is unavailable. */ }
      if (signal.aborted) return;
      if (needsReadback) {
        needsReadback = false;
        if (latest?.state !== 'withdrawn' && latest?.state !== 'ended')
          setLivePreview({ key: previewKey!, minimumRead: approvalReadOrder.current + 1 });
        setPreviewReadback(value => value + 1);
      }
      retry = window.setTimeout(() => void connect(), 1000);
    }

    void connect();
    return () => {
      controller.abort();
      window.clearTimeout(retry);
      setLivePreview(previous => previous?.key === previewKey ? undefined : previous);
    };
  }, [previewKey, projectId, selectedId, previewThread, previewTurn, composerKey, interrupts, updateInterrupt]);

  function separateOutgoingDraft(sent: ComposerSend, id: string) {
    if (!sent.editingNext && drafts.get(id)?.parts === sent.draft.parts) writeDraft(id, emptyDraft);
  }

  function settleOutgoingDraft(key: string, id: string, sent: ComposerSend, outcome?: ComposerSendOutcome, preserveOriginal = false) {
    const next = drafts.get(id) ?? emptyDraft;
    let recovery: ComposerSendRecovery | undefined;
    if (outcome?.failureMessage) {
      recovery = { message: outcome.failureMessage };
      if (sent.isTurn) recovery.delivery = outcome.dispatch === 'not-started'
        ? { state: 'not-started', threadId: sent.threadId, precedingTurnId: sent.precedingTurnId }
        : { state: outcome.dispatch ?? 'failed' };
    }
    if (outcome?.restoreDraft && sent.editingNext && next.parts !== sent.draft.parts) {
      if (!next.parts.length) writeDraft(id, sent.draft);
      else recovery = { ...recovery, original: sent.draft };
    } else if (preserveOriginal && next.parts !== sent.draft.parts) recovery = { original: sent.draft };
    updateSend(key, sent, undefined, recovery);
  }

  const outgoingRequest = sendAttempt?.requestId;
  const interruptRequest = stopAttempt?.requestId;
  const interruptState = stopAttempt?.state;
  useEffect(() => {
    if (!open || !conversationVisible || !selectedId || actionPending) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, approvalReadBoundary.current.signal]);
    const conversationId = selectedId;
    const path = `/conversations/${encodeURIComponent(conversationId)}`;
    let timeout: number | undefined;
    let retryDelay = 1000;
    let recheckedThread = false;
    const canApply = () => !signal.aborted && selection.current === selectedId &&
      (!composerKey || sendingConversations.get(composerKey)?.requestId === outgoingRequest) &&
      (!activePinScope || pinRemovals.results.get(activePinScope) === pinResult);
    async function readDetail(supplemental?: AnswerReturnCheck) {
      if (supplemental && supplemental !== answerReturnCheck.current) return;
      const order = ++approvalReadOrder.current;
      const approvalAttempts = new Map(approvalSubmissions);
      const boundBeforeRead = composerKey ? sendingConversations.get(composerKey)?.bound : undefined;
      const probe = answerReturnCheck.current;
      const returnCheck = probe && probe.answer.conversationId === selectedId && probe.answer.projectId === projectId ? probe : undefined;
      try {
        const readback = {
          ...await chatRequest<ConversationDetail>(path, "暂时无法读取对话。", { signal, projectId }),
          previewReadOrder: order,
        };
        if (!canApply() || (supplemental && supplemental !== answerReturnCheck.current)) return;
        if (order < (latestApprovalReads.current.get(conversationId) ?? 0)) {
          timeout = window.setTimeout(() => void readDetail(supplemental), 1000);
          return;
        }
        const checkingReturn = returnCheck?.answer.conversationId === readback.id && returnCheck.answer.projectId === readback.projectId &&
          returnCheck === answerReturnCheck.current
          ? returnCheck : undefined;
        if (checkingReturn) {
          const partialApproval = checkingReturn.checkApproval && !!readback.approvalWarning;
          // A conversation-wide approval warning can persist across detail reads.
          if (partialApproval) checkingReturn.warningReads++;
          checkingReturn.complete = !partialApproval || checkingReturn.warningReads >= 2;
        }
        let result = readback;
        const outgoing = composerKey ? sendingConversations.get(composerKey) : undefined;
        let awaitingReadback = !!outgoing?.isTurn || result.nativeDispatch?.status === 'checking';
        if (composerKey && outgoing?.isTurn && result.id === selectedId && result.projectId === projectId &&
          (!outgoing.threadId || outgoing.threadId === result.threadId)) {
          const bound = outgoing.bound;
          if (outgoing.awaitingNativeDispatch) {
            const receipt = result.nativeDispatch;
            if (receipt && receipt.requestId === outgoing.nativeRequestId && receipt.status !== 'checking') {
              if (outgoing.strictPermission && receipt.status !== 'not-sent' &&
                  (receipt.status !== 'blocked' || result.nativeProjectPermissionUnverified)) selectPermission(composerKey, false);
              const completedWithUnverifiedPermission = result.nativeProjectPermissionUnverified &&
                result.nativeTurn?.id === receipt.turnId && result.nativeTurn?.status === 'completed';
              const restoreDraft = receipt.status !== 'completed' && !completedWithUnverifiedPermission;
              if (!restoreDraft) separateOutgoingDraft(outgoing, result.id);
              settleOutgoingDraft(composerKey, result.id, outgoing, { restoreDraft });
              setActionError(previous => previous === unknownNativeDispatch ? '' : previous);
              awaitingReadback = false;
            }
          } else if (bound && result.threadId === bound.threadId) {
            const outcome = bound.turnId ? outgoingOutcome(result, bound.turnId) :
              bound === boundBeforeRead && result.busy ? { restoreDraft: false } : undefined;
            const laterId = result.nativeTurn?.id;
            const laterStatus = laterId ? confirmedTurn(result, laterId) : undefined;
            const presentation = result.errorPresentation;
            const onlyConfirmedError = !result.error || (!!presentation && presentation.terminal.turnId === laterId && presentation.terminal.status === laterStatus &&
              !presentation.parts.some(part => part.kind === 'independent' &&
                /原生历史尚未确认本轮结果|原生回合结果未确认|终态冲突未能保存|读取原生会话确认回合结果/u.test(part.text)));
            const laterConfirmed = bound === boundBeforeRead && !result.busy && !!laterStatus && onlyConfirmedError &&
              laterId !== bound.turnId && laterId !== outgoing.precedingTurnId;
            if (outcome || laterConfirmed) {
              settleOutgoingDraft(composerKey, result.id, outgoing, outcome, !outcome && laterConfirmed);
              awaitingReadback = false;
            }
          } else if (outgoing.pending) {
            // A detail read proves which controls are available. It cannot tie a turn to this POST.
            const editingNext = outgoing.editingNext || (result.busy && !!result.activeTurnId);
            if (editingNext && !outgoing.editingNext) separateOutgoingDraft(outgoing, result.id);
            const outcomes = new Map(outgoing.outcomes);
            const turnIds = new Set([result.nativeTurn?.id, result.rejectedTurnId, result.draftFailureTurnId, result.errorPresentation?.terminal.turnId]);
            for (const message of result.messages) if (message.turnStatus && message.id.startsWith(turnStatusPrefix))
              turnIds.add(message.id.slice(turnStatusPrefix.length));
            for (const turnId of turnIds) {
              if (!turnId) continue;
              const outcome = outgoingOutcome(result, turnId);
              if (outcome) outcomes.set(JSON.stringify([result.threadId, turnId]), outcome);
            }
            if (editingNext !== outgoing.editingNext || outcomes.size || outgoing.outcomes.size)
              updateSend(composerKey, outgoing, { ...outgoing, editingNext, outcomes });
          }
        }
        const stoppingRequest = composerKey ? interrupts.get(composerKey) : undefined;
        if (composerKey && stoppingRequest && stoppingRequest.requestId === interruptRequest && stoppingRequest.state === interruptState &&
          readback.id === selectedId && readback.projectId === projectId &&
          (readback.qualifiedOpenAI || readback.threadId === stoppingRequest.threadId)) {
          const sameTurn = readback.activeTurnId === stoppingRequest.turnId;
          const check = readback.nativePreviewCheck;
          const unverified = check?.unverified && readback.nativeTurn?.id === stoppingRequest.turnId &&
            comparePreview(check, stoppingRequest.previewCheck) > 0;
          const terminal = readback.qualifiedOpenAI ? !readback.busy : confirmedTurn(readback, stoppingRequest.turnId) ??
            confirmedRejectedTurn(readback, stoppingRequest.turnId);
          if (terminal || (readback.busy && readback.activeTurnId && !sameTurn)) {
            if (terminal === 'interrupted' && !unverified && readback.rejectedTurnId !== stoppingRequest.turnId && stoppingRequest.previews.length) {
              const scope = JSON.stringify([projectId, readback.id, readback.threadId]);
              const dividerId = turnStatusPrefix + stoppingRequest.turnId;
              transcriptEvidence.interruptedPreviews.set(JSON.stringify([scope, dividerId]), stoppingRequest.previews.map(({ id, text }) =>
                ({ id, text, role: 'assistant', interruptedPreview: true })));
            }
            if (updateInterrupt(composerKey, stoppingRequest, undefined) && terminal) deferSend(composerKey);
          } else if (stoppingRequest.state === 'checking' && readback.busy && sameTurn && readback.interrupting === false) {
            // A fresh detail can distinguish a refused request from a lost acknowledgement.
            if (updateInterrupt(composerKey, stoppingRequest, undefined)) setActionError('中断未确认。' + stoppingRequest.error);
          } else {
            awaitingReadback = true;
            // The detail-only path has no versioned verification result.
            const detailOnly = readback.nativePreviewRevision === undefined && stoppingRequest.previewCheck === undefined;
            const detailPreviews = detailOnly ? readback.messages.filter(message => sameTurn && message.role === 'assistant' && message.preview) : [];
            const detailOnlyWithdrawn = detailOnly && sameTurn && readback.nativeTurn?.id === stoppingRequest.turnId &&
              readback.nativeTurn.status === 'inProgress' && !!readback.receivedCharacters && !detailPreviews.length;
            const retract = unverified || detailOnlyWithdrawn || readback.rejectedTurnId === stoppingRequest.turnId ||
              (readback.busy && !sameTurn && !!readback.error);
            const previews = retract ? [] : detailPreviews;
            if (unverified || ((retract || previews.length) &&
                (previews.length !== stoppingRequest.previews.length || previews.some((message, index) =>
                  message.id !== stoppingRequest.previews[index]?.id || message.text !== stoppingRequest.previews[index]?.text))))
              updateInterrupt(composerKey, stoppingRequest, { ...stoppingRequest, previews,
                previewCheck: unverified ? check : stoppingRequest.previewCheck });
            if (!readback.busy && !readback.error && stoppingRequest.history.some(message => !readback.messages.some(row => row.id === message.id))) {
              const readIds = new Set(readback.messages.map(message => message.id));
              result = { ...readback, messages: [...stoppingRequest.history.filter(message => !readIds.has(message.id)), ...readback.messages] };
            }
          }
        }
        if (readback.id === selectedId && readback.projectId === projectId) {
          const targets = pendingApprovalTargets(readback, readback);
          for (const target of targets) {
            const key = approvalKey(target);
            const attempt = approvalAttempts.get(key);
            // Re-enable only if this exact native request is still pending after the failed submit.
            if (attempt?.pending && attempt.error && approvalSubmissions.get(key) === attempt)
              setApprovalSubmission(key, { pending: false, error: attempt.error });
          }
          rememberApprovalTargets(result.id, order, targets, result);
        }
        setDetail(previous => {
          if (!awaitingReadback || result.busy || result.error || result.messages.length || previous?.id !== result.id ||
            previous.threadId !== result.threadId) return result;
          // An empty readback during a request does not erase the confirmed history already on screen.
          return { ...result, messages: previous.messages.filter(message => !message.preview &&
            message.approval?.state !== 'pending' && message.approval?.state !== 'submitting') };
        });
        setLocalPins(undefined);
        setDetailError("");
        const sameEntry = readback.id === conversationId && readback.projectId === projectId;
        const listedEntry = sameEntry && latestConversations.current?.find(row => row.id === conversationId && row.projectId === projectId);
        if (sameEntry) {
          // The normal detail read can finish before the list. Search requires both to agree.
          lastSelectedDetail.current = { id: conversationId, threadId: readback.threadId };
          const scope = JSON.stringify([projectId, conversationId, readback.threadId, layoutControl.opened]);
          setSearchRead(previous => previous?.state === 'ready' && previous.scope === scope ? previous : { state: 'ready', scope });
        }
        if (result.busy) {
          retryDelay = 1000;
          timeout = window.setTimeout(() => void readDetail(), 1000);
        } else {
          const sent = acceptedDrafts.get(result.id);
          acceptedDrafts.delete(result.id);
          if (sent && drafts.get(result.id)?.parts === sent.parts && !result.error) writeDraft(result.id, emptyDraft);
          if (awaitingReadback || checkingReturn?.complete === false) {
            timeout = window.setTimeout(() => void readDetail(awaitingReadback ? undefined : checkingReturn), retryDelay);
            retryDelay = Math.min(retryDelay * 2, 5000);
          } else if (!recheckedThread && listedEntry && listedEntry.threadId !== readback.threadId) {
            // The list can also arrive first. Recheck a settled mismatch once.
            recheckedThread = true;
            timeout = window.setTimeout(() => void readDetail(), 1000);
          }
        }
      } catch (error) {
        if (!canApply() || (supplemental && supplemental !== answerReturnCheck.current)) return;
        const revoked = scopeAccessDenied(error);
        if (!revoked && order < (latestApprovalReads.current.get(conversationId) ?? 0)) {
          timeout = window.setTimeout(() => void readDetail(supplemental), 1000);
          return;
        }
        const checkingReturn = returnCheck === answerReturnCheck.current ? returnCheck : undefined;
        if (checkingReturn && error instanceof ChatRequestError && error.status >= 400 && error.status < 500 && error.status !== 429)
          checkingReturn.complete = true;
        const stoppingRequest = composerKey ? interrupts.get(composerKey) : undefined;
        if (composerKey && stoppingRequest && stoppingRequest.requestId === interruptRequest &&
          (accessDenied(error) || error instanceof ChatRequestError && error.status === 404) &&
          (stoppingRequest.previews.length || stoppingRequest.history.length))
          updateInterrupt(composerKey, stoppingRequest, { ...stoppingRequest, previews: [], history: [] });
        setSearchRead(accessDenied(error) || error instanceof ChatRequestError && error.status === 404
          ? { state: 'denied' } : undefined);
        if (revoked) {
          revokeApprovalAccess();
          setDetailError((error as Error).message);
          return;
        }
        if (selectedId) {
          rememberApprovalTargets(selectedId, order, []);
          const listed = latestConversations.current?.find(row => row.id === selectedId && row.projectId === projectId);
          if (listed) rememberConversationRead(selectedId, listed.threadId, 'failed');
        }
        setDetailError((error as Error).message);
        setDetail(previous => {
          if (!previous || previous.id !== selectedId) return previous;
          const { request, pendingApproval, activeTurnId, interrupting, receivedCharacters, ...confirmed } = previous;
          return { ...confirmed, messages: confirmed.messages.filter(message => !message.preview && message.approval?.state !== 'pending') };
        });
        if (projectId && selectedId && error instanceof ChatRequestError && error.status >= 500) {
          // The native thread can be unavailable while its project and saved pins are still readable.
          try {
            const local = await chatRequest<{pinnedCards: PinnedCard[]; pinnedPdfs:PinnedPdf[];pinnedObjects:ObjectChip[]}>(path + "/context", "无法读取本对话固定项。",
              { signal, projectId });
            if (canApply())
              setLocalPins({id:selectedId,cards:local.pinnedCards,pdfs:local.pinnedPdfs,objects:local.pinnedObjects});
          } catch { /* Keep the original history error visible. */ }
          if (signal.aborted) return;
        }
        const retryable = !(error instanceof ChatRequestError) || error.status >= 500 || error.status === 429 ||
          (!!checkingReturn && error.status >= 200 && error.status < 300);
        if (retryable && (!supplemental || !checkingReturn?.complete)) {
          timeout = window.setTimeout(() => void readDetail(supplemental), retryDelay);
          retryDelay = Math.min(retryDelay * 2, 5000);
        }
      }
    }
    const activeWork = current?.busy || outgoingRequest || interruptRequest;
    void readDetail(activeWork ? undefined : answerReturnCheck.current);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [open, conversationVisible, selectedId, actionPending, sending, sendingConversations, composerKey, outgoingRequest, interrupts,
    interruptRequest, interruptState, updateInterrupt, updateSend, deferSend, activePinScope, pinResult, refresh, projectId, pinRevision, transcriptEvidence,
    layoutControl.opened, detailThreadRevision, previewReadback, selectPermission]);

  const previousTranscript = transcriptScroll.current;
  const retainedTranscript = previousTranscript && previousTranscript.key === composerKey && previousTranscript.log === transcript.current;
  const restoreReading = open && !listOpen && composerKey && (!retainedTranscript || previousTranscript?.offscreen) &&
    !visitingApproval?.focusPending && !jump && !returning ? transcriptPositions.get(composerKey) : undefined;
  const restoreExpansions = retainedTranscript ? undefined : restoreReading?.expanded;
  useLayoutEffect(() => {
    const log = transcript.current;
    if (!composerKey || !current || !log) {
      transcriptScroll.current = undefined;
      return;
    }
    const mounted = transcriptScroll.current?.key === composerKey && transcriptScroll.current.log === log
      ? transcriptScroll.current : undefined;
    if (!open || listOpen || !log.clientHeight) {
      if (mounted) mounted.offscreen = true;
      return;
    }
    if (!mounted || mounted.offscreen) {
      const saved = transcriptPositions.get(composerKey);
      const following = saved?.following ?? mounted?.following ?? true;
      transcriptScroll.current = { key: composerKey, log, following };
      if (restoreReading) {
        if (restoreExpansions?.size) {
          restoreTranscriptDetails(log, restoreExpansions);
          for (const [messageId, top] of restoreReading.toolTops ?? []) {
            const tool = log.querySelector<HTMLElement>(
              `article[data-message-id="${CSS.escape(messageId)}"] .agent-chat-tool-output:not([hidden])`);
            if (tool) tool.scrollTop = top;
          }
          // Expansion props are only needed during the restoration render.
          refreshTranscriptLayout(version => version + 1);
        }
        log.scrollTop = restoreReading.following ? log.scrollHeight : restoreReading.top;
        transcriptScroll.current.restoredTop = log.scrollTop;
      }
    }
    const focus = document.activeElement;
    const tool = focusedTool.current;
    if (tool && tool.key !== composerKey) focusedTool.current = undefined;
    if (tool?.key === composerKey && !tool.target.isConnected && focus === document.body) {
      const replacement = log.querySelector<HTMLElement>(
        `article[data-message-id="${CSS.escape(tool.messageId)}"] .agent-chat-tool-${tool.part}:not([hidden])`);
      if (replacement) {
        const saved = transcriptPositions.get(composerKey);
        log.scrollTop = saved?.top ?? log.scrollTop;
        if (tool.part === 'output') replacement.scrollTop = saved?.toolTops?.get(tool.messageId) ?? 0;
        replacement.focus({ preventScroll: true });
      }
    }
    const readingTool = focus?.matches('.agent-chat-tool-output') && log.contains(focus);
    if (!visitingApproval && !jump && !returning && !readingTool && transcriptScroll.current?.following) {
      log.scrollTop = log.scrollHeight;
    }
  }, [open, listOpen, conversationVisible, composerKey, current, messages.length, lastRenderedId, lastMessage?.id, lastMessage?.text,
    lastMessage?.approval?.state, visitingApproval, jump, returning, transcriptPositions, restoreReading, restoreExpansions]);

  useLayoutEffect(() => {
    const heading = approvalHeading.current;
    if (!open || listOpen || !visitingApproval?.focusPending || !heading) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', inline: 'nearest' });
    setApprovalVisit({ ...visitingApproval, focusPending: false });
  }, [open, listOpen, visitingApproval]);
  useLayoutEffect(() => {
    const submitted = keyboardApproval.current;
    if (!submitted) return;
    if (!open || !conversationVisible || !current || current.projectId !== projectId || document.activeElement !== submitted.heading) {
      keyboardApproval.current = undefined;
      return;
    }
    const original = current.messages.find(({ approval }) => approval && approvalKey(approvalTarget(current, approval)) === submitted.key)?.approval;
    const submission = approvalSubmissions.get(submitted.key);
    if (!original || submission?.pending === false) {
      keyboardApproval.current = undefined;
      return;
    }
    if (original.state !== 'confirmed') return;
    keyboardApproval.current = undefined;
    const next = firstApproval?.state === 'pending' && current.messages.find(({ approval }) => approval === firstApproval);
    const nextHeading = next && transcript.current?.querySelector<HTMLHeadingElement>(
      `[data-message-id="${CSS.escape(next.id)}"] .agent-chat-approval h3`);
    if (nextHeading) {
      nextHeading.focus({ preventScroll: true });
      nextHeading.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      setFocusDraft(current.id);
    }
  });
  const visitedCard = cardForVisit(visitingApproval);
  const originDraftId = originDraftIdOf(visitingApproval);
  const returnToOriginalDraft = !pending && originDraftId && canReturnFromApproval(visitedCard) ? () => {
    selectConversation(originDraftId);
    setFocusDraft(originDraftId);
    setActionError("");
    setDetailError("");
  } : undefined;

  useLayoutEffect(() => {
    if (!open || listOpen || !returning || returning.projectId !== projectId || !conversations) return;
    if (!conversations.some(row=>row.id === returning.conversationId)) {
      if (answerApprovalReturn.current?.answer === returning) answerApprovalReturn.current = undefined;
      answerReturnCheck.current = undefined;
      setActionError('来源对话已移除或不在当前项目。');
      canvasContext.finishAnswerReturn();
      return;
    }
    const log = transcript.current;
    if (current?.id !== returning.conversationId || !log?.clientHeight) return;
    const article = log.querySelector<HTMLElement>(`article[data-message-id="${CSS.escape(returning.messageId)}"]`);
    const check = answerReturnCheck.current;
    const checkingApproval = !!(carriedVisit && originDraftIdOf(carriedVisit));
    const missingApproval = checkingApproval && !restoredApproval && carriedCard?.state !== 'resolved';
    if ((!article || missingApproval) && !(check?.answer === returning && check.complete)) {
      // A temporary projection can omit the answer or the exact approval we were visiting.
      if (check?.answer !== returning) {
        answerReturnCheck.current = { answer: returning, checkApproval: missingApproval, warningReads: 0, complete: false };
        setRefresh(value => value + 1);
      }
      return;
    }
    answerReturnCheck.current = undefined;
    if (answerApprovalReturn.current?.answer === returning) {
      answerApprovalReturn.current = undefined;
      if (restoredApproval) setApprovalVisit(restoredApproval);
    }
    if (article) {
      restoreTranscriptDetails(log, returning.expanded);
      const action = article.querySelector<HTMLElement>(`[data-source-action="${CSS.escape(returning.action)}"]`) ?? article;
      if (action === article) {
        log.scrollTop = returning.scrollTop;
        article.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        // Keep the source at the same place in the visible log after messages reflow.
        const bounds = action.getBoundingClientRect();
        const previousOffset = returning.actionOffset;
        const offset = previousOffset + bounds.height <= 0 ? 0 :
          previousOffset >= log.clientHeight ? Math.max(0, log.clientHeight - bounds.height) : previousOffset;
        log.scrollTop += bounds.top - log.getBoundingClientRect().top - offset;
      }
      if (composerKey) {
        transcriptPositions.set(composerKey, { ...transcriptPositions.get(composerKey), expanded: returning.expanded, top: log.scrollTop, following: false });
        transcriptScroll.current = { key: composerKey, log, following: false, restoredTop: log.scrollTop };
      }
      action.focus({ preventScroll: true });
    } else setActionError('原回答暂时不可读取。');
    canvasContext.finishAnswerReturn();
  }, [open,listOpen,projectId,returning,current,conversations,carriedVisit,carriedCard,restoredApproval,composerKey,transcriptPositions]);

  async function navigateMessageSource(conversation: ConversationDetail, message: Message,
    ...[action, visit]: Parameters<NavigateChatSource>) {
    if (returning) canvasContext.finishAnswerReturn();
    const operation = {};
    sourceNavigation.current = operation;
    const stillCurrent = () => sourceNavigation.current === operation && mounted.current &&
      selection.current === conversation.id && !!chatPanel.current && !chatPanel.current.hidden;
    const log = transcript.current;
    const trigger = log?.querySelector<HTMLElement>(
      `article[data-message-id="${CSS.escape(message.id)}"] [data-source-action="${CSS.escape(action)}"]`);
    const answer: ChatAnswerReturn | undefined = projectId && log && trigger ? {
      projectId, conversationId: conversation.id, messageId: message.id, action, expanded: openTranscriptExpansions(log),
      scrollTop: log.scrollTop, actionOffset: trigger.getBoundingClientRect().top - log.getBoundingClientRect().top,
    } : undefined;
    const sourceProjectId = conversation.handoff?.sourceProjectId;
    const foreign = sourceProjectId && message.sources?.some(source =>
      action === 'canvas:' + source.reference && parseCardReference(source.reference).projectId === sourceProjectId);
    answerApprovalReturn.current = answer && sourceProjectId && foreign && visitingApproval && originDraftId &&
      (visitedCard?.state === 'pending' || visitedCard?.state === 'submitting' || canReturnFromApproval(visitedCard))
      ? { answer, sourceProjectId, visit: { ...visitingApproval, focusPending: false } } : undefined;
    let visited = false;
    try {
      if (!stillCurrent()) return;
      visited = (await visit(stillCurrent)) !== false;
      if (visited && answer) canvasContext.rememberAnswer(answer);
    } catch (error) {
      if (stillCurrent()) throw error;
    } finally {
      if (sourceNavigation.current === operation) sourceNavigation.current = undefined;
      if (!visited && answerApprovalReturn.current?.answer === answer) answerApprovalReturn.current = undefined;
    }
  }

  async function viewApproval(target: ApprovalTarget) {
    if (!open || !listOpen || !conversationVisible || pending || target.projectId !== projectId) return;
    const from = selectedId;
    const expected = latestConversations.current?.find(row => row.pendingApproval && row.id === target.conversationId &&
      row.threadId === target.threadId && row.projectId === target.projectId);
    if (!expected) {
      setActionError(expiredApprovalMessage);
      return;
    }
    approvalCheck.current?.controller.abort();
    const controller = new AbortController();
    const check: ApprovalCheck = { controller, target, latest: undefined };
    approvalCheck.current = check;
    const order = ++approvalReadOrder.current;
    const originId = current && !current.qualifiedOpenAI
      ? current.id === expected.id ? originDraftIdOf(visitingApproval) : current.id
      : undefined;
    const key = approvalKey(target);
    setCheckingListApproval(true);
    setActionError("");
    try {
      const { detail, error } = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(expected.id)}`,
        "暂时无法读取待批准请求。", { signal: controller.signal, projectId })
        .then(detail => ({ detail, error: undefined }), (error: unknown) => ({ detail: undefined, error }));
      if (controller.signal.aborted || selection.current !== from) return;
      if (scopeAccessDenied(error)) {
        revokeApprovalAccess();
        setActionError((error as Error).message);
        return;
      }
      const stillListed = latestConversations.current?.some(row => row.pendingApproval && row.id === expected.id &&
        row.threadId === expected.threadId && row.projectId === projectId);
      const targets = stillListed && detail ? pendingApprovalTargets(detail, expected) : [];
      const accepted = rememberApprovalTargets(expected.id, order, targets, detail);
      const verified = check.latest;
      const earliest = verified?.targets[0];
      if (!stillListed || !verified || !earliest || approvalKey(earliest) !== key) {
        setActionError(accepted && error instanceof Error ? error.message : expiredApprovalMessage);
        return;
      }
      selectConversation(expected.id);
      setDetail(verified.detail);
      setLocalPins(undefined);
      setDetailError("");
      setApprovalVisit({ target, originId, focusPending: true });
    } catch (error) {
      if (!controller.signal.aborted && selection.current === from) {
        rememberApprovalTargets(expected.id, order, []);
        setActionError((error as Error).message);
      }
    } finally {
      if (approvalCheck.current === check) {
        approvalCheck.current = undefined;
        if (mounted.current) setCheckingListApproval(false);
      }
    }
  }

  async function createConversation() {
    approvalCheck.current?.controller.abort();
    setPending(true);
    setActionError("");
    try {
      const created = await chatRequest<Conversation>("/conversations", "暂时无法新建对话。", { body: {}, projectId });
      setConversations(list => [created, ...(list ?? [])]);
      selectConversation(created.id);
      setDetailError("");
      setFocusDraft(created.id);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function listExternal(cursor?: string) {
    approvalCheck.current?.controller.abort();
    setPending(true);
    setActionError("");
    try {
      const page = await chatRequest<ExternalPage>("/external", "暂时无法读取外部会话。", { projectId, cursor });
      if (!mounted.current) return;
      setListEntry(undefined);
      setExternalPage(page);
      setExternalId("");
    } catch (error) { if (mounted.current) setActionError((error as Error).message); }
    finally { if (mounted.current) setPending(false); }
  }

  async function changeEntry(action: "open" | "assign") {
    approvalCheck.current?.controller.abort();
    setPending(true);
    setActionError("");
    try {
      const result = action === "open"
        ? await chatRequest<Conversation>("/external", "未能打开所选外部会话。", { projectId, body: { threadId: externalId } })
        : await chatRequest<Conversation>(`/conversations/${current!.id}/assign`, "未能归入当前项目。", { projectId: targetProject!.id, body: {} });
      if (!mounted.current) return;
      setExternalPage(undefined);
      selectConversation(result.id);
      showEntry(result);
      setDetailError("");
    } catch (error) { if (mounted.current) setActionError((error as Error).message); }
    finally { if (mounted.current) setPending(false); }
  }

  const projectLabel = projectId && targetProject?.id === projectId ? targetProject.name : ui("无项目");
  const listState: ConversationListState = approvalAccessDenied || layoutControl.scope === 'unavailable' ? 'denied'
    : listError || statusError && !conversationVisible ? 'failed'
    : !conversationVisible && chatStatus?.loggedIn === false ? 'signed-out'
    : conversationVisible && conversations ? 'ready' : 'loading';
  const listRows: ConversationListRow[] = listOpen && listState === 'ready' ? scopedRows.map(row => {
    const isCurrent = row.id === selectedId;
    const waiting = row.pendingApproval === true;
    const approvals = waiting ? isCurrent ? currentApprovals : approvalGroups.get(row.id) : undefined;
    const first = approvals?.[0];
    const read = reads.get(row.id);
    const state = read?.threadId === row.threadId ? read.state : undefined;
    const rowDraft = drafts.get(row.id);
    const states: ConversationListRow['states'] = [];
    if (waiting) states.push('waiting');
    if (state === 'failed' || state === 'running' && !waiting) states.push(state);
    if (row.external) states.push('external');
    if (rowDraft?.parts.some(part => typeof part !== 'string' || part.length > 0)) states.push('draft');
    return { id: row.id, title: conversationName(row.id), states, approvalCount: approvals?.length ?? 0,
      ...(first && { visitApproval: () => void viewApproval(first) }) };
  }) : [];
  const visibleSelection = conversationVisible ? currentEntry?.id : undefined;
  const canRemoveCurrent = conversationVisible && !!current && !pending && !sendAttempt && !awaitingStop && !current.busy &&
    (!current.qualifiedOpenAI || loggedIn) && current.projectId === projectId;
  const removalMatches = removal && current && removal.id === selectedId && removal.projectId === projectId && removal.threadId === current.threadId &&
    currentEntry?.id === removal.id;

  async function removeConversation() {
    if (!open || !removal || !removalMatches || !canRemoveCurrent || selection.current !== removal.id) return;
    setRemoval(undefined);
    setPending(true);
    setActionError('');
    try {
      await chatRequest(`/conversations/${encodeURIComponent(removal.id)}/remove`, '未能移除本地入口。', { projectId, body: {} });
      if (!mounted.current) return;
      setConversations(list => list?.filter(row => row.id !== removal.id));
      rememberConversationRead(removal.id, removal.threadId);
      if (selection.current === removal.id) {
        selectConversation(undefined);
        setDetail(undefined);
        setDetailError('');
      }
    } catch (error) { if (mounted.current) setActionError((error as Error).message); }
    finally { if (mounted.current) setPending(false); }
  }

  async function addCards(project: ChatProject, cardIds: string[]) {
    setInsertError("");
    const mismatch = projectMismatch(project);
    if (mismatch) {
      setInsertError(mismatch);
      return;
    }
    if (pending || current?.busy || current?.qualifiedOpenAI || offer) return;
    const initial = selectedId;
    function readCards() {
      if (!mounted.current || selection.current !== initial) return;
      const cards = cardIds.map(cardId => canvasContext.readCard({ project, cardId }));
      if (cards.every(card => card !== undefined)) return cards;
    }
    if (!readCards()) {
      setInsertError("卡片已删除或不在当前项目。");
      return;
    }
    setPending(true);
    try {
      let id = initial;
      if (!id) {
        const list = await chatRequest<{ conversations: Conversation[] }>("/conversations", "无法读取项目对话。", { projectId });
        if (!readCards()) return;
        const first = list.conversations[0];
        const target = first ?? await chatRequest<Conversation>("/conversations", "无法新建项目对话。", { projectId, body: {} });
        if (!readCards()) return;
        if (target.qualifiedOpenAI) throw new Error("这段对话仅供回看，请打开可编辑的项目对话。");
        id = target.id;
        setConversations(first ? list.conversations : [target]);
      } else if (!current) {
        const target = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(id)}`, "无法读取目标对话。", { projectId });
        if (!readCards()) return;
        if (target.qualifiedOpenAI || target.busy) throw new Error("请打开可编辑的项目对话。");
      }
      const cards = readCards();
      if (!cards) return;
      const previous = drafts.get(id) ?? emptyDraft;
      writeDraft(id, insertDraft(previous, cards, true));
      if (id !== initial) selectConversation(id);
      setInsertNotice({ id, count: cards.length, preserved: previous.selection.anchor !== previous.selection.focus });
    } catch (error) {
      if (mounted.current) setInsertError((error as Error).message);
    } finally {
      if (mounted.current) setPending(false);
    }
  }

  async function updateContext(change: ContextChange) {
    if (!projectId || pending || writingPins) return;
    canvasContext.reveal();
    setPending(true); setActionError("");
    try {
      let id = selectedId;
      if (!id) {
        const list = await chatRequest<{ conversations: Conversation[] }>("/conversations", "无法读取项目对话。", { projectId });
        if (!mounted.current) return;
        id = list.conversations[0]?.id;
        if (!id) id = (await chatRequest<Conversation>("/conversations", "无法新建项目对话。", { projectId, body: {} })).id;
        if (!mounted.current) return;
        selectConversation(id);
      }
      const context = await pinRemovals.requestContext({ projectId, conversationId: id }, change).response;
      if (mounted.current) {
        setDetail(detail => detail?.id === id ? { ...detail, ...context } : detail);
        setLocalPins(previous => previous?.id === id ? {id,cards:context.pinnedCards,pdfs:context.pinnedPdfs,objects:context.pinnedObjects} : previous);
      }
    } catch (failure) { if (mounted.current) setActionError((failure as Error).message); }
    finally { if (mounted.current) setPending(false); }
  }

  useEffect(()=>{
    if (!open || listOpen || !jump || jump.origin.projectId !== projectId || !conversations) return;
    const source = jump.origin;
    if (!conversations.some(row=>row.id === source.conversationId)) {
      setActionError('来源对话已移除或不在当前项目。');
    } else if (current?.id !== source.conversationId) return;
    else {
      const message = current.messages.find(row=>row.answerRef?.turnId === source.turnId && row.answerRef.messageId === source.messageId &&
        row.answerRef.answerHash === source.answerHash);
      if (current.threadId !== source.threadId || !message) setActionError('原生回答已变化或暂时不可读取。');
      else {
        const log = transcript.current;
        const article = log?.querySelector<HTMLElement>(`article[data-message-id="${CSS.escape(message.id)}"]`);
        if (!log?.clientHeight || !article) return;
        article.focus({preventScroll:true});
        article.scrollIntoView({block:'nearest'});
        setActionError('');
      }
    }
    canvasContext.finishJump();
  },[open,listOpen,jump,current,conversations,projectId]);

  async function checkExternalReview(target: ConversationDetail, agreement: DisclosureSnapshot) {
    if (externalReviewRequest.current) return false;
    const controller = new AbortController();
    externalReviewRequest.current = controller;
    setCheckingExternalReview(true);
    const stillCurrent = () => !controller.signal.aborted && mounted.current && selection.current === target.id &&
      latestExternalAgreement.current === agreement && drafts.get(target.id)?.parts === agreement.parts;
    try {
      const detail = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(target.id)}`, '暂时无法核对外部会话及本轮材料。',
        { projectId, signal: controller.signal });
      if (!stillCurrent()) return false;
      const sameEntry = detail.id === target.id && detail.projectId === projectId && detail.threadId === target.threadId && detail.external === true;
      if (sameEntry && !detail.busy && !detail.request && !detail.pendingApproval &&
        externalConversationInputs(detail) === externalInputs &&
        roundMaterialVersions(readRoundMaterials().materials) === materialVersions) return true;
      if (sameEntry) setDetail(detail);
      setRefresh(value => value + 1);
      throw new Error("目标会话或本轮材料已变化，请重新核对后发送。");
    } catch (error) {
      if (stillCurrent()) setExternalReview(previous => previous?.agreement === agreement
        ? { target: previous.target, issue: (error as Error).message } : previous);
      return false;
    } finally {
      if (externalReviewRequest.current === controller) {
        externalReviewRequest.current = undefined;
        if (mounted.current) setCheckingExternalReview(false);
      }
    }
  }

  async function send(event?: FormEvent<HTMLFormElement>, confirmedExternal = false) {
    event?.preventDefault();
    if (!canSubmit || !current || !composerKey || sendingConversations.has(composerKey) || interrupts.has(composerKey)) return;
    if (!paragraph && strictPermission && !strictPermissionAvailable) {
      setActionError(supportsPermissionSelection ? '当前 Codex 无法核验严格只读。请恢复默认发送设置。'
        : '本轮材料暂不支持严格只读。请移除材料或恢复默认发送设置。');
      return;
    }
    if (current.external && !paragraph) {
      if (!externalTarget || selection.current !== current.id || drafts.get(current.id)?.parts !== draft.parts) return;
      if (!confirmedExternal) {
        if (!externalCard) {
          setExternalRefusal(undefined);
          setExternalReview({ target: externalTarget });
        }
        return;
      }
      if (!externalAgreement || !(await checkExternalReview(current, externalAgreement))) return;
    }
    const nativeRequestId = current.nativeProject && !paragraph && !hasInlineCards ? crypto.randomUUID() : undefined;
    const submitted: ComposerSend = { requestId: Symbol(), ...(nativeRequestId && { nativeRequestId }),
      ...(strictPermission && nativeRequestId && { strictPermission: true }), draft, threadId: current.threadId,
      precedingTurnId: current.nativeTurn?.id, isTurn: !paragraph, pending: true, editingNext: false, outcomes: new Map() };
    if (!updateSend(composerKey, undefined, submitted)) return;
    setActionError("");
    let outcome: ComposerSendOutcome | undefined;
    let awaitingReadback: ComposerSend | undefined;
    let dispatched = false;
    let externalFailed = false;
    try {
      setAdded(undefined);
      if (projectId && paragraph) {
        let attempt = candidateAttempts.get(current.id);
        const ref = current.messages.findLast(message=>message.role === 'assistant')?.answerRef;
        if (!ref || !attempt || attempt.draft !== question || attempt.answerRef.messageId !== ref.messageId ||
            attempt.answerRef.turnId !== ref.turnId || attempt.answerRef.answerHash !== ref.answerHash) {
          if (!ref || detailError || current.error) throw new Error("请先查看一条已完成的项目回答。");
          attempt = {draft:question,requestId:crypto.randomUUID(),answerRef:ref,...canvasContext.candidatePoint()};
          candidateAttempts.set(current.id,attempt);
        }
        const {requestId,answerRef,x,y} = attempt;
        const receipt = await chatRequest<Receipt>(`/conversations/${encodeURIComponent(current.id)}/candidates`,
          '暂时无法确认候选卡是否已保存，请重试。',{projectId,body:{text:question,requestId,answerRef,x,y}});
        if (receipt.commandId !== requestId || receipt.projectId !== projectId || !receipt.versions?.thought)
          throw new Error("这次添加尚未收到匹配的画布回执，请重试。");
        await canvasContext.refreshCandidate(projectId);
        candidateAttempts.delete(current.id);
        if (drafts.get(current.id)?.parts === draft.parts) writeDraft(current.id, emptyDraft);
        if (mounted.current) setAdded({conversationId:current.id,paragraph});
        return;
      }
      const body = hasInlineCards
        ? { questionParts: draft.parts.map((part): QuestionPart => {
            if (typeof part === "string") return part;
            const { projectId, cardId } = parseCardReference(part.reference);
            const currentTitle = targetProject?.id === projectId ? canvasContext.readCard({project:targetProject,cardId})?.title : undefined;
            return {kind:"card",projectId,cardId,...(currentTitle !== part.title && {label:part.title})};
          }) }
        : { text: question, ...(nativeRequestId && { nativeRequestId }),
          ...(supportsPermissionSelection && { approvalPolicy: strictPermission ? 'never' : 'on-request' }) };
      const imageLayout = projectId ? canvasContext.captureImages([...(current.pendingObjects ?? []),...(pinnedObjects ?? [])]) : undefined;
      dispatched = true;
      const result = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(current.id)}/turns`, "暂时无法发送消息。", { body: { ...body, ...(imageLayout ? {imageLayout} : {}), ...(projectId && canvasContext.raisedCards.length ? {raisedCards:canvasContext.raisedCards} : {}), ...(choice || selectedModel === terra ? { model: selectedModel } : {}), ...(plan ? { plan: true } : {}),
        ...(projectId && externalCard && { confirmedMaterials: [...materials.values()].map(row => row.material) }) }, projectId });
      const outgoing = sendingConversations.get(composerKey);
      if (outgoing?.requestId !== submitted.requestId) return;
      if (result.id !== current.id || (result.projectId !== undefined && result.projectId !== projectId) ||
        (outgoing.threadId && outgoing.threadId !== result.threadId))
        throw new Error("未收到匹配当前对话的发送回执。");
      if (submitted.strictPermission && result.nativeDispatch?.status !== 'not-sent') selectPermission(composerKey, false);
      const turnId = result.activeTurnId ?? result.nativeTurn?.id;
      outcome = turnId ? outgoing.outcomes.get(JSON.stringify([result.threadId, turnId])) : undefined;
      if (!outcome && !result.busy && result.error) outcome = { restoreDraft: true, failureMessage: result.error };
      if (!outcome?.restoreDraft) {
        separateOutgoingDraft(outgoing, result.id);
        if (result.busy && !outcome && result.projectId === projectId)
          awaitingReadback = { ...outgoing, pending: false, editingNext: true, bound: { threadId: result.threadId, turnId } };
      }
    } catch (error) {
      const response = error instanceof ChatRequestError ? error : undefined;
      const rejectedBeforeTurn = !!response?.code && knownExternalSendRejections.has(response.code);
      const couldHaveSent = dispatched && !rejectedBeforeTurn && !response?.dispatchNotStarted &&
        response?.code !== 'CODEX_DISPATCH_NOT_STARTED' &&
        (!response || response.status < 400 || response.status === 408 || response.status >= 500);
      outcome = { restoreDraft: true, failureMessage: (error as Error).message, dispatch: couldHaveSent ? 'unconfirmed' : 'not-started' };
      if (nativeRequestId && dispatched && !response?.dispatchNotStarted && (!response?.code || response.status < 400 ||
          [408, 502, 504].includes(response.status) || response.code === 'CODEX_NATIVE_DISPATCH_UNCONFIRMED')) {
        awaitingReadback = { ...submitted, pending: false, awaitingNativeDispatch: true };
        if (mounted.current) {
          setActionError(unknownNativeDispatch);
          setRefresh(value => value + 1);
        }
      }
      const refreshStatus = response?.code === 'CODEX_MODEL_UNAVAILABLE' || response?.code === 'CODEX_LOGIN_REQUIRED';
      if (externalCard && externalTarget) {
        externalFailed = true;
        const recheck = rejectedBeforeTurn || !!response && [401, 403, 404, 409, 410].includes(response.status);
        const rejectedInput = response && ([400, 422].includes(response.status) ||
          (response.status === 413 && response.code === 'TOO_LARGE'));
        const reconfirm = !projectId && response?.dispatchNotStarted;
        const rejected = recheck || reconfirm || response?.code === 'CODEX_DISPATCH_NOT_STARTED' || rejectedInput;
        const unconfirmed = dispatched && !rejected;
        if (unconfirmed)
          unconfirmedDisclosures.set(externalTarget, { previousTurnIds: observedTurnIds(current), reason: (error as Error).message });
        if (mounted.current) {
          if (unconfirmed || recheck || reconfirm) setExternalReview(previous => previous === externalCard ? { target: externalCard.target } : previous);
          if (recheck && !refreshStatus) setRefresh(value => value + 1);
        }
      }
      if (paragraph && response && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)
        candidateAttempts.delete(current.id);
      if (refreshStatus && mounted.current) setRefresh(value => value + 1);
    } finally {
      const outgoing = sendingConversations.get(composerKey);
      if (outgoing?.requestId === submitted.requestId) {
        if (externalCard && mounted.current && (!externalFailed || outgoing.editingNext))
          setExternalReview(previous => previous?.target === externalCard.target ? undefined : previous);
        if (awaitingReadback) updateSend(composerKey, outgoing, awaitingReadback);
        else settleOutgoingDraft(composerKey, current.id, outgoing, outcome);
      }
    }
  }

  function cancelDisclosure() {
    previewRequest.current?.abort();
    previewRequest.current = undefined;
    abortExternalReview();
    setOpenAIReview(undefined);
    setExternalReview(undefined);
    editor.current?.focus({ preventScroll: true });
  }

  async function verifyExternalReceipt() {
    if (!externalTarget || !unconfirmedDisclosure || !externalCard || !current || pending) return;
    setPending(true);
    setActionError('');
    try {
      const detail = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(current.id)}`, '暂时无法核对上一轮发送结果。',
        { projectId });
      if (!mounted.current || selection.current !== current.id || unconfirmedDisclosures.get(externalTarget) !== unconfirmedDisclosure) return;
      const turnId = authoritativeTurnId(detail);
      if (detail.id !== current.id || detail.projectId !== projectId || detail.threadId !== current.threadId ||
        detail.busy || detail.request || !turnId || unconfirmedDisclosure.previousTurnIds.has(turnId) ||
        !(confirmedTurn(detail, turnId) || confirmedRejectedTurn(detail, turnId)))
        throw new Error("尚未读到上一轮之后经核对的回合结果。请在确认原生会话后再刷新。");
      unconfirmedDisclosures.delete(externalTarget);
      if (composerKey && sendError?.delivery?.state === 'unconfirmed' && sendError.message === unconfirmedDisclosure.reason)
        updateSend(composerKey, undefined, undefined, { message: sendError.message });
      setExternalReview({ target: externalCard.target, checkedReceiptError: unconfirmedDisclosure.reason });
      setDetail(detail);
      setDetailError('');
      setRefresh(value => value + 1);
    } catch (error) {
      if (mounted.current && selection.current === current.id) setActionError((error as Error).message);
    } finally {
      if (mounted.current) setPending(false);
    }
  }

  async function previewOpenAI() {
    if (!qualifiedKey || !current || !selectedCard || !question.trim() || pending || offer || previewRequest.current) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    const snapshot = { key: qualifiedKey, parts: draft.parts };
    setOpenAIReview(snapshot);
    setActionError("");
    try {
      const preview = await chatRequest<OpenAIPreview>(`/conversations/${encodeURIComponent(current.id)}/openai-preview`, "暂时无法读取可授权段落。",
        { projectId, body: { cardId: selectedCard, question }, signal: controller.signal });
      if (controller.signal.aborted || selection.current !== current.id || drafts.get(current.id)?.parts !== snapshot.parts) return;
      if (preview.card.cardId !== selectedCard || preview.card.version !== selectedBody || preview.model !== selectedModel)
        throw new Error("本轮授权材料已变化，请重新选择段落。");
      setOpenAIReview({ ...snapshot, preview });
    } catch (error) {
      if (!controller.signal.aborted && selection.current === current.id) {
        setOpenAIReview(undefined);
        setActionError((error as Error).message);
      }
    } finally {
      if (previewRequest.current === controller) previewRequest.current = undefined;
    }
  }

  async function sendOpenAI() {
    if (!offer?.preview || !offer.grant || !current || pending ||
      selection.current !== current.id || drafts.get(current.id)?.parts !== offer.parts) return;
    const material = projectId && selectedCard ? canvasContext.materialVersion(projectId, 'card', selectedCard)?.material : undefined;
    if (material?.kind !== 'card' || material.body !== offer.preview.card.version) {
      setOpenAIReview(undefined);
      setActionError('选中的正文已变化，请重新核对要发送的段落。');
      return;
    }
    setPending(true);
    setActionError("");
    try {
      const result = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(current.id)}/openai-turn`, "暂时无法确认发送结果。",
        { projectId, body: { grant: offer.grant, question } });
      if (result.id !== current.id || result.projectId !== projectId || !result.qualifiedOpenAI)
        throw new Error("未收到匹配当前对话的 OpenAI API 发送回执。");
      acceptedDrafts.set(current.id, { parts: offer.parts });
      if (mounted.current && selection.current === current.id) {
        setDetail(result);
        setDetailError("");
      }
    } catch (error) {
      if (mounted.current && selection.current === current.id) setActionError((error as Error).message);
    } finally {
      if (mounted.current) {
        setOpenAIReview(previous => previous === offer ? undefined : previous);
        setPending(false);
      }
    }
  }

  async function interruptTurn() {
    if (!current?.activeTurnId || !composerKey || approvalWaiting || pending || stopping) return;
    const attempt: ComposerInterrupt = { requestId: Symbol(), threadId: current.threadId, turnId: current.activeTurnId, state: 'requesting',
      previews: visibleDetail?.messages.filter(message => message.role === 'assistant' && message.preview) ?? [],
      previewCheck: latestCheck,
      history: current.messages.filter(message => !message.preview && message.approval?.state !== 'pending') };
    if (!updateInterrupt(composerKey, undefined, attempt)) return;
    focusStoppedDraft.current = current.id;
    setActionError('');
    let result: { state: 'accepted' } | { state: 'checking'; error: string };
    try {
      await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(current.id)}/interrupt`, '暂时无法处理原生请求。',
        { body: { turnId: attempt.turnId }, projectId });
      result = { state: 'accepted' };
    } catch (error) {
      result = { state: 'checking', error: (error as Error).message };
    }
    const latest = interrupts.get(composerKey);
    if (latest?.requestId === attempt.requestId) updateInterrupt(composerKey, latest, { ...latest, ...result });
  }

  const verificationAnchors = new Map<string, number>();
  for (const message of messages) {
    if (message.role === 'user' || message.role === 'assistant')
      verificationAnchors.set(message.id, (verificationAnchors.get(message.id) ?? 0) + 1);
  }
  const publicActivityByMessage = new Map<string, PublicVerificationActivity[]>();
  const conversationPublicActivities: PublicVerificationActivity[] = [];
  for (const row of publicVerificationActivities) {
    if (!row.anchorMessageId || verificationAnchors.get(row.anchorMessageId) !== 1) {
      conversationPublicActivities.push(row);
      continue;
    }
    const anchored = publicActivityByMessage.get(row.anchorMessageId);
    if (anchored) anchored.push(row);
    else publicActivityByMessage.set(row.anchorMessageId, [row]);
  }

  function renderPublicVerification(row: PublicVerificationActivity, atConversation = false) {
    const reading = composerKey ? transcriptPositions.get(composerKey) : undefined;
    const resume = row.state === 'pending' && publicVerificationScopeKey && !publicVerificationDisabled
      ? () => {
        setPublicVerificationForm({ key: publicVerificationScopeKey, receiptId: row.id });
        setPublicVerificationNotice(undefined);
      } : undefined;
    return <article key={row.id} className="agent-chat-message" data-role="tool" data-message-id={row.id}>
      <ChatToolRecord text={ui(publicVerificationLabel(row))} verification={row} projectId={projectId}
        atConversation={atConversation} resumeVerification={resume}
        restoreExpanded={reading?.expanded?.get(row.id)?.includes('tool') ?? false} restoreTop={reading?.toolTops?.get(row.id)}
        onToggle={expanded => rememberToolExpansion(row.id, expanded)} />
    </article>;
  }

  async function act(path: string, body: unknown, approval?: { key: string; heading: HTMLHeadingElement | null }) {
    if (!current || pending || stopping || (approval && approvalSubmissions.get(approval.key)?.pending)) return;
    const started = { pending: true } as const;
    let approvalResult: ApprovalSubmission | undefined;
    if (approval) {
      setApprovalSubmission(approval.key, started);
      if (approval.heading) {
        approval.heading.focus({ preventScroll: true });
        keyboardApproval.current = { key: approval.key, heading: approval.heading };
      }
    }
    setPending(true);
    setActionError("");
    const order = ++approvalReadOrder.current;
    try {
      const result = await chatRequest<ConversationDetail>(`/conversations/${encodeURIComponent(current.id)}/${path}`,
        "暂时无法处理原生请求。", { body, projectId });
      if (approval) {
        if (result.id !== current.id || result.projectId !== current.projectId || result.threadId !== current.threadId ||
            !result.messages.some(({ approval: card }) =>
              card && card.state !== 'pending' && approvalKey(approvalTarget(result, card)) === approval.key)) {
          throw new Error("暂时无法确认审批决定。");
        }
        approvalResult = { pending: true, accepted: true };
      }
      if (!mounted.current || selection.current !== result.id) return;
      if (result.projectId === projectId) rememberApprovalTargets(result.id, order, pendingApprovalTargets(result, result));
      setDetail(previous => previous?.id === result.id && previous.pinnedCards && !result.pinnedCards
        ? { ...result,pinnedCards:previous.pinnedCards,...(previous.pinnedPdfs ? {pinnedPdfs:previous.pinnedPdfs} : {}),...(previous.pinnedObjects ? {pinnedObjects:previous.pinnedObjects} : {}) } : result);
    } catch (error) {
      const message = (error as Error).message;
      if (approval) approvalResult = { pending: true, error: message };
      else if (mounted.current && selection.current === current.id) setActionError(message);
    } finally {
      if (approval && approvalSubmissions.get(approval.key) === started) setApprovalSubmission(approval.key, approvalResult);
      setPending(false);
    }
  }

  const interruptButton = stopAvailable && <button key="stop" type="button" ref={stopControl}
    className="agent-chat-compose-action agent-chat-compose-stop" disabled={pending || stopping || !current?.activeTurnId}
    data-chat-primary={composerKey}
    aria-label={stopping ? ui("正在中断…") : ui("中断本轮")} title={!tooltips ? undefined : stopping ? ui("正在中断…") : ui("中断本轮")}
    onClick={() => void interruptTurn()}><ChatMessageIcon name="stop" size={20} /></button>;

  const openPin = (visit:()=>Promise<unknown>) => {
    setActionError('');
    void visit().catch(error=>setActionError((error as Error).message));
  };
  const canAdjustPins = !!pinScope && conversationVisible && !current?.busy &&
    !current?.qualifiedOpenAI && !offer;
  const pinsWritable = canAdjustPins && !pending && !writingPins;
  const canUndoPins = canAdjustPins && (!pending || (!!activePinScope && pinRemovals.requests.has(activePinScope)));
  const fixedMaterials: (PinTarget & { open: () => void })[] = [
    ...(pinnedCards ?? []).map(card => ({
      kind: 'card' as const, id: card.cardId, title: card.title || ui("未命名卡片"), deleted: card.deleted,
      open: () => openPin(() => canvasContext.openCard(card.reference, 'body')),
    })),
    ...(pinnedObjects ?? []).map(object => ({
      ...object,
      open: () => openPin(() => canvasContext.openObject(object)),
    })),
    ...(pinnedPdfs ?? []).map(pdf => ({
      kind: 'pdf' as const, id: pdf.assetId, title: pdf.name, deleted: pdf.deleted,
      open: () => {
        if (!projectId) return;
        const opened = window.open('', '_blank');
        openPin(async () => {
          const result = await openCardAttachment({ origin: location.origin, projectId, assetId: pdf.assetId, version: pdf.version, opened });
          if (!result.ok) throw new Error(result.message);
        });
      },
    })),
  ].filter(material => !hiddenPins.has(pinTargetKey(material)));
  const deletedFixedCount = fixedMaterials.filter(material => material.deleted).length;
  const firstFixedMaterial = fixedMaterials[0];
  const pinRow = firstFixedMaterial && <section className="agent-chat-fixed-region" aria-label={ui("本对话固定")}>
    <details className="agent-chat-fixed" open={openPins}>
      <summary ref={pinSummary} onClick={event => { event.preventDefault(); setOpenPins(value => !value); }}>
        {/* Lucide outlines. Attribution is in prototype/open-canvas-r2-20261011/vendor/LICENSE-lucide.txt. */}
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 9V4l1-1V2H7v1l1 1v5c0 .6-.4 1-1 1-2 1-3 3-3 5v1h16v-1c0-2-1-4-3-5-.6 0-1-.4-1-1ZM12 16v6" />
        </svg>
        <span>{ui("已固定 {0} 项", fixedMaterials.length)}{deletedFixedCount ? " " + ui("· {0} 项已删除", deletedFixedCount) : ''}</span>
        {!openPins && <span className="agent-chat-fixed-first" title={firstFixedMaterial.title}>{firstFixedMaterial.title}</span>}
        <svg className="agent-chat-fixed-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <ul className="agent-chat-fixed-list">
        {fixedMaterials.map(({ open, ...target }) => {
          const { kind, title, deleted } = target;
          const targetKey = pinTargetKey(target);
          const openLabel = kind === 'card' ? ui("打开正文") : kind === 'pdf' ? ui("打开 PDF") : ui("定位画布");
          return <li key={targetKey} data-deleted={deleted || undefined}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {kind === 'card' ? <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9h10m-10 5h7" /></> : kind === 'pdf'
                ? <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6" />
                : <path d="m12 2 10 10-10 10L2 12Z" />}
            </svg>
            {deleted ? <span className="agent-chat-fixed-name" title={title}>{title} {ui("· 已删除")}</span> :
              <button type="button" className="agent-chat-fixed-name" title={tooltips ? `${openLabel} · ${title}` : title} onClick={open}>{title}</button>}
            <button type="button" className="agent-chat-fixed-remove" disabled={!pinsWritable} aria-label={ui("取消固定{0}", title)}
              onClick={event => {
                if (!pinScope || !pinsWritable) return;
                if (event.detail === 0 && document.activeElement === event.currentTarget) {
                  pinFocus.current = { conversationId: pinScope.conversationId, targetKey, node: event.currentTarget, stage: 'awaiting-undo' };
                }
                pinRemovals.remove(pinScope, target);
              }}>{ui("取消固定")}</button>
          </li>;
        })}
      </ul>
    </details>
  </section>;

  return (
    <>{entryApproval && createPortal(
      <BackgroundApprovalStatus count={showEntryApproval ? otherApprovals.length : 0} unverified={showEntryApproval && hasUnverifiedApproval}
        descriptionId="chat-entry-approval-description" />, entryApproval)}
    {canvasContext.toolbar && (canvasContext.selected.length > 0 || canvasContext.images.length > 0 || canvasContext.object) && createPortal(
      <><button type="button" disabled={(!projectId && !inlineCards.length) || pending || (writingPins && !inlineCards.length) || current?.busy || current?.qualifiedOpenAI || !!offer}
        aria-disabled={!projectId || undefined} title={!projectId ? ui("请选择「{0}」的对话", targetProject?.name) : undefined}
        onPointerDown={event => { if (inlineCards.length && document.activeElement?.closest(".canvas")) event.preventDefault(); }}
        onClick={() => {
          if (inlineCards.length && targetProject) void addCards(targetProject, inlineCards);
          else void updateContext(canvasContext.object ? {addObject:canvasContext.object} : canvasContext.images.length ? {addImages:canvasContext.images,cards:canvasContext.selected} : {add:canvasContext.selected});
        }}>{ui("加入本次提问")}</button>
      <button type="button" disabled={!projectId || pending || writingPins || current?.busy || current?.qualifiedOpenAI || !!offer} title={!projectId ? ui("请选择当前项目对话") : undefined}
        onClick={() => void updateContext(canvasContext.object ? {pinObject:canvasContext.object} : canvasContext.images.length ? {pinImages:canvasContext.images,cards:canvasContext.selected} : {pin:canvasContext.selected})}>{ui("固定到本对话")}</button>
      {projectId && canvasContext.pdfCard && <PdfPinButtons key={canvasContext.pdfCard.version} projectId={projectId}
        cardId={canvasContext.pdfCard.id} blocked={pending || writingPins || !!current?.busy || !!current?.qualifiedOpenAI || !!offer} onPin={pinPdf=>void updateContext({pinPdf})} />}</>, canvasContext.toolbar)}
    {canvasContext.cardMenu && canvasContext.cardMenu.project.id === targetProject?.id &&
      <CardQuestionMenu key={canvasContext.cardMenu.key} menu={canvasContext.cardMenu} conversationId={selectedId} close={canvasContext.closeCardMenu}
        blocked={pending || !!current?.busy || !!current?.qualifiedOpenAI || !!offer}
        explanation={projectMismatch(canvasContext.cardMenu.project)} add={() => {
          const menu = canvasContext.cardMenu;
          if (menu) void addCards(menu.project, [menu.cardId]);
        }} />}
    {insertNotice?.id === selectedId && insertNotice && <div className="agent-chat-insert-notice">
      <span role="status">{insertNotice.count === 1 ? ui("已插入卡片") : ui("已插入 {0} 张卡片", insertNotice.count)}{insertNotice.preserved ? " " + ui("· 已保留原文") : ""}</span>
      <button type="button" onClick={() => {
        if (listOpen) closeConversationList(false);
        setFocusDraft(insertNotice.id);
        setInsertNotice(undefined);
        canvasContext.reveal();
      }}>{ui("去输入区")}</button>
    </div>}
    {insertError && <p className="agent-chat-insert-notice" role="alert">{chatFeedback(insertError, ui)}</p>}
    <aside ref={chatPanel} id="agent-chat" className="agent-chat" aria-labelledby="agent-chat-title" hidden={!open}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('dialog')) return;
        const fromComposer = target?.closest('.agent-chat-compose');
        if (!listOpen && !actionPending && (externalCardVisible || offer) && (!searchOpen || fromComposer)) {
          event.preventDefault();
          cancelDisclosure();
        } else if (searchOpen) {
          event.preventDefault();
          closeSearch();
        }
      }} onPointerDown={event => event.stopPropagation()}
      onFocusCapture={event => {
        if (event.target instanceof HTMLElement && !event.target.closest('[data-chat-close], .agent-chat-header-popover, .agent-chat-conversation-list, .agent-chat-search, dialog'))
          lastPanelFocus.current = { node: event.target, conversationId: selectedId };
      }}>
      <ChatHeader open={open} title={visibleSelection ? conversationName(visibleSelection) : ui("Codex 对话")}
        project={scopeReady ? projectLabel : layoutControl.scope === 'loading' ? ui("正在读取项目") : ui("暂时无法读取项目")}
        selectedId={visibleSelection} conversationTrigger={conversationTrigger} moreTrigger={moreTrigger}
        listOpen={listOpen} listId={listId} scopeReady={scopeReady} closeList={closeConversationList}
        toggleList={() => {
          if (listOpen) closeConversationList();
          else {
            rememberTranscriptReading();
            setListEntry('search');
          }
        }}
        approvalCount={conversationVisible ? otherApprovals.length : 0} hasUnverifiedApproval={conversationVisible && hasUnverifiedApproval}
        create={() => void createConversation()} createDisabled={!conversationVisible || pending || (!!projectId && !workspaceDirectory)}
        diagnostics={conversationVisible && selectedId ? { scope: JSON.stringify([projectId, selectedId]), render: visible => <>
          {visible && <ConversationDiagnostics detail={diagnosticDetail} detailError={detailError} />}
          {diagnosticDetail?.threadId && !diagnosticDetail.qualifiedOpenAI && !diagnosticDetail.busy && !awaitingStop &&
            availableModels.includes(diagnosticDetail.model === terra ? terra : luna) &&
            <TerminalResume key={JSON.stringify([projectId, diagnosticDetail.id, diagnosticDetail.threadId])}
              conversationId={diagnosticDetail.id} projectId={projectId} resumeCommand={diagnosticDetail.resumeCommand} disabled={pending} visible={visible} />}
        </> } : undefined}
        actions={[
          { label: ui("刷新"), disabled: pending, run: () => {
            const operation = pinOperations.find(operation => operation.phase === 'unconfirmed');
            pinToRefresh.current = conversationVisible && operation?.phase === 'unconfirmed' ? { operation } : undefined;
            setRefresh(value => value + 1);
          } },
          ...(searchScope ? [{ label: ui("搜索本对话"), run: () => {
            if (searchOpen) searchInput.current?.focus({ preventScroll: true });
            else {
              if (listOpen) closeConversationList(false);
              setSearchSession({ scope: searchScope });
            }
          } }] : []),
          ...(publicVerificationScopeKey ? [{ label: ui("公开查证"), disabled: publicVerificationDisabled,
            run: () => {
              if (listOpen) closeConversationList(false);
              setPublicVerificationForm({ key: publicVerificationScopeKey });
              setPublicVerificationNotice(undefined);
            } }] : []),
          ...(layoutControl.setSidebarWidth ? [320, 360, 420, 520].map(width => ({
            label: ui("聊天宽度 {0}px", width), run: () => layoutControl.setSidebarWidth?.(width),
          })) : []),
          ...(loggedIn && !approvalAccessDenied ? [{ label: ui("打开外部会话"), disabled: pending, run: () => {
            setSearchSession(undefined);
            void listExternal();
          } }] : []),
          ...(conversationVisible && !projectId && targetProject && current?.threadId ? [{ label: ui("归入当前项目"), disabled: pending || !!sendAttempt || awaitingStop || current.busy, run: () => void changeEntry('assign') }] : []),
          ...(conversationVisible && current ? [{ label: ui("从见岔列表移除"), disabled: !canRemoveCurrent, danger: true,
            ...(current.qualifiedOpenAI && !loggedIn ? { hint: ui("恢复已移除的对话需要登录 Codex") } : {}),
            run: () => setRemoval({ id: current.id, projectId, threadId: current.threadId, title: conversationName(current.id), project: projectLabel }),
          }] : []),
        ]} full={layoutControl.full} toggleFull={layoutControl.toggleFull} close={layoutControl.close} />
      {searchOpen && searchSession && <ChatConversationSearch key={searchSession.scope} state={searchState} scope={searchSession.scope}
        transcript={transcript} input={searchInput} locatedId={searchSession.location?.id}
        invalidateLocation={invalidateSearchLocation} close={closeSearch} locate={locateSearchMessage} />}
      <div className="agent-chat-live-status" role="region" aria-label={ui("待批准请求状态")}
        aria-live="polite" aria-atomic="false" aria-relevant="additions">
        {conversationVisible && approvalAnnouncements.map(target => <p key={approvalKey(target)}>{conversationName(target.conversationId)} {ui("· 待批准")}</p>)}
      </div>
      <div className="agent-chat-live-status" role="region" aria-label={ui("回合状态")}
        aria-live="polite" aria-atomic="false" aria-relevant="additions">
        {turnAnnouncement && <p key={turnAnnouncement.key}>{chatFeedback(turnAnnouncement.text, ui)}</p>}
      </div>
      <div className="agent-chat-live-status" role="region" aria-label={ui("审批结果状态")}
        aria-live="polite" aria-atomic="false" aria-relevant="additions">
        {approvalDecisions.map(decision => <p key={decision.key}>{ui(decision.text)}</p>)}
      </div>
      {actionError && <p className="agent-chat-error" role="alert">{chatFeedback(actionError, ui)}</p>}
      {projectId && workspaceDirectory === null && <p className="agent-chat-muted">{ui("此项目尚未绑定工作目录")}</p>}
      {listOpen && <ConversationList id={listId} focusScope={listEntry === 'scope'} scopeControl={scopeControl}
        state={listState} rows={listRows} selectedId={visibleSelection} project={projectLabel}
        pending={actionPending} approvalChecking={checkingListApproval} close={closeConversationList}
        select={id => {
          const approval = id !== selectedId && listRows.find(row => row.id === id)?.visitApproval;
          if (approval) {
            if (!checkingListApproval) approval();
            return;
          }
          closeConversationList();
          if (id === selectedId) return;
          selectConversation(id);
          setActionError('');
          setDetailError('');
        }} />}
      <div className="agent-chat-conversation" hidden={listOpen} inert={listOpen}>
      {conversationVisible && <>
        {pinRow}
        {pinOperations.map(operation => {
          if (operation.phase !== 'undoable') return null;
          const targetKey = pinTargetKey(operation.target);
          return <div className="agent-chat-pin-undo" key={operation.key}>
            <span role="status">{ui("已取消固定「{0}」", operation.target.title)}</span>
            <button type="button" disabled={!canUndoPins} aria-label={ui("撤销取消固定{0}", operation.target.title)}
              ref={node => { if (node) pinUndoButtons.set(targetKey, node); else pinUndoButtons.delete(targetKey); }}
              onFocus={event => {
                if (event.currentTarget.matches(':focus-visible')) {
                  pinFocus.current = { conversationId: operation.scope.conversationId, targetKey, node: event.currentTarget, stage: 'action' };
                }
              }}
              onClick={event => {
                if (!canUndoPins) return;
                pinFocus.current = event.detail === 0 && document.activeElement === event.currentTarget
                  ? { conversationId: operation.scope.conversationId, targetKey, node: event.currentTarget, stage: 'action' } : undefined;
                pinRemovals.undo(operation);
              }}>{ui("撤销")}</button>
          </div>;
        })}
        {pinErrors.map(([key, error]) => <p key={key} className="agent-chat-error" role="alert">{error.text(ui)}</p>)}
        {pinOperations.map(operation => {
          if (operation.phase !== 'unconfirmed' && !(operation.phase === 'checking' && operation.retrying)) return null;
          return <div className="agent-chat-pin-undo" key={operation.key}>
            <button type="button" aria-label={ui("重新读取「{0}」的固定状态", operation.target.title)}
              aria-disabled={operation.phase === 'checking' || undefined}
              onClick={event => {
                if (operation.phase !== 'unconfirmed') return;
                pinFocus.current = event.detail === 0 && document.activeElement === event.currentTarget
                  ? { conversationId: operation.scope.conversationId, targetKey: pinTargetKey(operation.target), node: event.currentTarget, stage: 'action' }
                  : undefined;
                void pinRemovals.confirmContext(operation, true);
              }}>{operation.phase === 'checking' ? ui("正在读取固定材料…") : ui("重新读取固定材料")}</button>
          </div>;
        })}
      </>}
      {statusError && <p className="agent-chat-error" role="alert">{chatFeedback(statusError, ui)}</p>}
      {listError && <p className="agent-chat-error" role="alert">{chatFeedback(listError, ui)}</p>}
      {added?.conversationId && added.conversationId === selectedId && <p role="status">{ui("已将第")} {added.paragraph} {ui("段添加到画布，内容起点为 AI 候选。")}</p>}
      {!externalCardVisible && sendError?.message && sendError.message !== actionError && sendError.message !== current?.error &&
        sendError.message !== current?.errorPresentation?.terminal.announcement &&
        <p className="agent-chat-error" role="alert">{chatFeedback(sendError.message, ui)}</p>}
      {!!sendError?.originals.length && current && <button type="button" disabled={pending || !!sendAttempt} onClick={() => {
        if (composerKey && restoreOriginalDraft(composerKey, current.id)) editor.current?.focus({ preventScroll: true });
      }}>{ui("恢复发送前的原题")}</button>}
      {conversationVisible ? (
        <>
          <div className="agent-chat-session-details">
          {loggedIn && !availableModels.length && <p className="agent-chat-error" role="alert">{chatStatus.message ? chatFeedback(chatStatus.message, ui) : ui("当前 Codex 账户无法使用 gpt-6-luna。")}</p>}
          {externalPage && <section className="agent-chat-request" aria-label={ui("外部 Codex 会话")}>
            {externalPage.sessions.length ? <label>{ui("终端会话")} <select value={externalId} disabled={pending} onChange={event => setExternalId(event.target.value)}>
                <option value="">{ui("请选择会话")}</option>
                {externalPage.sessions.map(row => <option key={row.threadId} value={row.threadId}>{row.threadId} · {row.cwd}</option>)}
              </select>
            </label> : <p>{ui("本页没有可接入的会话。")}</p>}
            {externalId && <p>{externalPage.sessions.find(row => row.threadId === externalId)?.cwd}</p>}
            <button type="button" disabled={pending || !externalId} onClick={() => void changeEntry("open")}>{ui("接入所选会话")}</button>
            {externalPage.nextCursor && <button type="button" disabled={pending} onClick={() => void listExternal(externalPage.nextCursor!)}>{ui("下一页")}</button>}
            <button type="button" disabled={pending} onClick={() => setExternalPage(undefined)}>{ui("取消")}</button>
          </section>}
          {detailError && <p className="agent-chat-error" role="alert">{chatFeedback(detailError, ui)}</p>}
          {current?.error && (errorPresentation ? <p className="agent-chat-error">
            {errorPresentation.parts.map((part, index) => <span key={index} role={part.kind === 'independent' ? 'alert' : undefined}>{chatFeedback(part.text, ui)}</span>)}
          </p> : <p className="agent-chat-error" role="alert">{chatFeedback(current.error, ui)}</p>)}
          {current?.approvalWarning && <p className="agent-chat-muted" role="status">{chatFeedback(current.approvalWarning, ui)}</p>}
          {current?.toolActivityWarning && <p className="agent-chat-muted" role="status">{chatFeedback(current.toolActivityWarning, ui)}</p>}
          {current?.handoff && projectId && <ReceivedHandoff key={current.id} handoff={current.handoff} insertDisabled={preparingToSend} change={async(item,allow)=>{
            if (pending) throw new Error("请等待当前对话操作完成，再调整材料授权。");
            setPending(true);
            try {
              const handoff = await chatRequest<HandoffView>('/conversations/'+current.id+'/handoff/access','材料授权未保存。',{projectId,body:{...item,allow}});
              if (!mounted.current) return;
              setDetail(previous=>previous?.id === current.id ? {...previous,handoff} : previous);
              setRefresh(value=>value+1);
            } finally {
              if (mounted.current) setPending(false);
            }
          }} insert={value=>{
            const submission = composerKey ? sendingConversations.get(composerKey) : undefined;
            if (submission?.pending && !submission.editingNext) return;
            const previous = drafts.get(current.id) ?? emptyDraft;
            const text = (previous.parts.length ? " " : "") + value;
            const end = previous.parts.reduce((sum, part) => sum + (typeof part === "string" ? part.length : 1), text.length);
            writeDraft(current.id, editDraft(previous, { parts: [...previous.parts, text], selection: { anchor: end, focus: end } }));
          }} />}
          </div>
          <div className="agent-chat-transcript" role="log" aria-label={ui("对话消息")} aria-live="off" ref={transcript}
            data-search-scope={searchOpen && searchState === 'ready' ? searchIdentity : undefined}
            onFocusCapture={({ target }) => {
              const part = target.matches('.agent-chat-tool-output') ? 'output' : target.matches('.agent-chat-tool-toggle') ? 'toggle' : undefined;
              const messageId = target.closest<HTMLElement>('article[data-message-id]')?.dataset.messageId;
              if (composerKey && part && messageId) {
                focusedTool.current = { key: composerKey, messageId, part, target };
                pauseTranscriptFollowing();
              } else focusedTool.current = undefined;
            }}
            onBlurCapture={({ relatedTarget }) => { if (relatedTarget) focusedTool.current = undefined; }}
            onScrollCapture={({ target, currentTarget }) => {
              if (target !== currentTarget && target instanceof HTMLElement && target.matches('.agent-chat-tool-output')) {
                pauseTranscriptFollowing();
                rememberTranscriptReading();
              }
            }}
            onScroll={({ currentTarget }) => {
              const position = transcriptScroll.current;
              if (!position || position.offscreen || !open || listOpen || position.restoredTop === currentTarget.scrollTop) return;
              delete position.restoredTop;
              position.following = currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop < 24;
              transcriptPositions.set(position.key, { ...transcriptPositions.get(position.key),
                top: currentTarget.scrollTop, following: position.following });
            }}>
            {!current && !detailError && <p className="agent-chat-muted">{selectedId ? ui("正在读取对话…") : conversations?.length === 0 ? ui("新建一段对话开始聊天。") : ui("正在读取对话列表…")}</p>}
            {current && messages.map(message => {
              const messageId = transcriptMessageId(message);
              const attached = message.role === 'user' && message.questionParts
                ? message.attached?.filter(card => !message.questionParts?.some(part =>
                    typeof part !== 'string' && part.reference === card.reference))
                : message.attached;
              const approval = message.approval && approvalKey(approvalTarget(current, message.approval));
              const submission = approval && lifecycleScope ? approvalSubmissions.get(approval) : undefined;
              const model = modelByMessage.get(message.id);
              const modelLabel = model && (modelLabels[model] ?? model);
              const expanded = returning?.conversationId === current.id
                ? returning.expanded.get(messageId)
                : restoreExpansions?.get(messageId);
              const reading = composerKey ? transcriptPositions.get(composerKey) : undefined;
              const toolExpanded = reading?.expanded?.get(messageId)?.includes('tool');
              const navigate: NavigateChatSource = (action, visit) => navigateMessageSource(current, message, action, visit);
              return <Fragment key={messageId}><article tabIndex={-1} data-message-id={messageId} className="agent-chat-message" data-role={message.role}
              data-search-highlight={messageId === searchLocation?.id || undefined}
              onBlur={event => {
                if (event.target === searchReadingFocus.current && event.relatedTarget) searchReadingFocus.current = undefined;
              }}
              aria-label={message.role === 'user' ? ui("你的消息") : message.role === 'assistant' ? ui("AI 回答") : undefined}>
              {message.approval && approval ? <ApprovalRequestCard card={message.approval}
                key={approval}
                headingRef={message.approval === visitedCard && message.approval.state === 'pending' &&
                  visitingApproval?.focusPending && current.activeTurnId === visitedCard.turnId ? approvalHeading : undefined}
                returnToDraft={message.approval === visitedCard ? returnToOriginalDraft : undefined}
                rememberedScope={lifecycleScope ? transcriptEvidence.approvals.get(approval) : undefined}
                submission={submission}
                disabled={pending || !!submission?.pending || stopping ||
                  current.threadId !== message.approval.threadId || current.activeTurnId !== message.approval.turnId}
                queued={!!firstApproval && message.approval !== firstApproval && message.approval.threadId === firstApproval.threadId &&
                  message.approval.turnId === firstApproval.turnId}
                submit={(token, decision, heading) => void act(`requests/${encodeURIComponent(token)}`, { decision }, { key: approval, heading })} />
                : message.turnStatus ? <div className="agent-chat-turn-divider" data-status={message.turnStatus} role="separator"
                  aria-label={ui(turnStatusLabels[message.turnStatus])}>{ui(turnStatusLabels[message.turnStatus])}</div>
                : message.role === 'tool' ? <ChatToolRecord key={current.id} text={message.text} tool={message.tool}
                  restoreExpanded={!!toolExpanded || (expanded?.includes('tool') ?? false)}
                  restoreTop={reading?.toolTops?.get(messageId)}
                  onToggle={next => rememberToolExpansion(messageId, next)} /> : <>
              {message.role === 'assistant' && model &&
                <div className="agent-chat-reply-model"><ChatMessageIcon name="model" />
                  <span title={modelLabel === model ? undefined : model}>{modelLabel}</span>
                </div>}
              {message.interruptedPreview && <p className="agent-chat-interrupted-fragment">{ui("中断前已显示的片段")}</p>}
              {message.questionParts
                ? <ChatQuestion parts={message.questionParts} onOpen={canvasContext.openCard} navigate={navigate} />
                : message.role === 'assistant' ? <div className="agent-chat-reply">
                  {message.text.split(/\u2029|\r?\n(?:[\t ]*\r?\n)+/u).filter(value => value.trim())
                    .map((paragraph, index, paragraphs) => <p key={index} data-chat-search-part>{paragraph}
                    {message.id === lastPreviewId && index === paragraphs.length - 1 && <span className="agent-chat-stream-cursor" aria-hidden="true" />}
                  </p>)}
                </div> : <p data-chat-search-part={message.role === 'user' || undefined}>{message.text}</p>}
              {!!message.fixedSnapshot?.length && <details className="agent-chat-fixed" data-chat-expansion="fixed">
                <summary className="agent-chat-fixed-snapshot-summary">{ui("本轮固定 {0} 项", message.fixedSnapshot.length)}</summary>
                <ul className="agent-chat-fixed-snapshot">{message.fixedSnapshot.map(row => {
                  const versions = row.kind === 'card'
                    ? [row.titleVersion && ui("标题版本 {0}", row.titleVersion),row.bodyVersion && ui("正文版本 {0}", row.bodyVersion)].filter(Boolean).join(' · ')
                    : row.version && `${row.kind === 'pdf' ? ui("原件版本") : ui("版本")} ${row.version}`;
                  return <li key={row.kind+':'+(row.kind === 'card' ? row.cardId : row.kind === 'pdf' ? row.assetId : row.id)}>
                    <span>{row.kind === 'pdf' ? row.name : row.title || ui("未命名卡片")}{row.deleted ? " " + ui("· 已删除") : ''}</span>
                    {versions && <small>{versions}</small>}
                  </li>;
                })}</ul>
              </details>}
              {projectId && message.answerRef && !current.busy && <HandoffPicker key={current.id+message.answerRef.turnId+message.answerRef.answerHash} text={message.text}
                projects={canvasContext.projects.filter(row=>row.id !== projectId)} submit={async(targetProjectId,paragraph,requestId)=>{
                  const result = await chatRequest<Conversation>('/conversations/'+current.id+'/handoffs','交接未完成，请重试。',{
                    projectId,body:{requestId,targetProjectId,paragraph,answerRef:message.answerRef}});
                  if (!mounted.current) return;
                  showEntry(result);
                  if (!await canvasContext.selectProject(targetProjectId)) throw new Error("交接说明已保存，请打开目标项目继续讨论。");
                }} />}
              <ChatCardLinks conversationId={current.id} imageSources={message.imageSources} onImage={canvasContext.openImage} attachedObjects={message.attachedObjects} selectionSources={message.selectionSources} projectId={projectId} pdfSources={message.pdfSources} {...(attached ? { attached } : {})} {...(message.sources ? { sources: message.sources } : {})} onOpen={canvasContext.openCard}
                restoreExpanded={expanded?.includes('sources') ?? false} navigate={navigate} />
              </>}
            </article>
            {publicActivityByMessage.get(messageId)?.map(row => renderPublicVerification(row))}
            </Fragment>;
            })}
            {conversationPublicActivities.map(row => renderPublicVerification(row, true))}
            {publicVerification.value?.error && <p className="agent-chat-muted" role="status">{chatFeedback(publicVerification.value.error, ui)}</p>}
            {publicVerificationNotice && publicVerificationNotice.key === publicVerificationScopeKey &&
              !publicVerificationActivities.some(row => row.id === publicVerificationNotice.id && row.state !== 'pending') &&
              <p className="agent-chat-muted" role="status">{chatFeedback(publicVerificationNotice.text, ui)}</p>}
            {publicVerificationScope && publicVerificationForm && publicVerificationForm.key === publicVerificationScopeKey && !listOpen &&
              (!publicVerificationForm.receiptId || resumedVerification) &&
              <PublicVerificationForm key={JSON.stringify([publicVerificationScopeKey, publicVerificationForm.receiptId])}
                scope={publicVerificationScope} request={chatRequest} disabled={publicVerificationDisabled} initialPreview={resumedVerification}
                onClose={() => {
                  setPublicVerificationForm(undefined);
                  moreTrigger.current?.focus({ preventScroll: true });
                }}
                onReadback={(id, notice) => {
                  if (notice) setPublicVerificationNotice({ key: publicVerificationForm.key, id, text: notice });
                  publicVerification.reload();
                }} />}
          </div>
          {current?.request?.type === 'input' && <NativeRequestForm key={current.request.token} prompt={current.request} pending={pending || stopping}
            submit={body => void act(`requests/${encodeURIComponent(current.request!.token)}`, body)} />}
          {current?.qualifiedOpenAI && <div className="agent-chat-compose agent-chat-qualified-controls">
            {generationSummary && <p className="agent-chat-compose-status">{generationSummary}</p>}
            {interruptButton}
            {!current.busy && !awaitingStop && <p className="agent-chat-muted">{ui("这段 OpenAI API 对话仅供回看。请新建对话发起另一次提问。")}</p>}
          </div>}
          {current && !current.qualifiedOpenAI && <form className="agent-chat-compose" onSubmit={event => void send(event)}>
            <div className="agent-chat-compose-context">
            {!!(current.pendingCards?.length || current.pendingObjects?.length) && <section className="chat-card-links" aria-label={ui("本次提问")}>
              <strong>{ui("本次提问")}</strong>
              {current.pendingCards?.map(card => <div key={card.cardId}>
                <span>{card.title || ui("未命名卡片")}</span>
                <button type="button" disabled={pending || writingPins || current.busy} aria-label={ui("移除{0}", card.title || ui("未命名卡片"))}
                  onClick={() => void updateContext({ remove: card.cardId })}>{ui("移除")}</button>
              </div>)}
              {current.pendingObjects?.map(object=><div key={object.kind+':'+object.id}><span>{object.title}{object.deleted ? " " + ui("· 已删除") : ''}</span>
                <button type="button" disabled={pending || writingPins || current.busy} aria-label={ui("移除{0}", object.title)}
                  onClick={()=>void updateContext({removeObject:{kind:object.kind,id:object.id}})}>{ui("移除")}</button></div>)}
            </section>}
            {(previewModel || (approvalWaiting && !!current.receivedCharacters) || materialSummary ||
                (sendConstraint && !externalCard && !offer) || refusedExternal || (plan && planHintFor === current.id)) &&
              <div className="agent-chat-compose-status">
                {approvalWaiting && !!current.receivedCharacters && <p>{ui("已收到")} {current.receivedCharacters} {ui("个字符")}</p>}
                {previewModel && <p title={tooltips ? ui("本轮实际模型") : undefined}>{modelLabels[previewModel] ?? previewModel}</p>}
                {sendConstraint && !externalCard && !offer && <p id="agent-chat-send-constraint">{sendConstraint}</p>}
                {materialSummary && <p>{materialSummary}</p>}
                {refusedExternal && <p role="status">{ui("已拒绝外传，本次未发送。")}</p>}
                {plan && planHintFor === current.id && <p role="status">{ui("先输出计划，经你确认后再执行")}</p>}
              </div>}
            {externalCardVisible && <DisclosureCard key={externalCard.target} title={ui("确认向外部会话发送材料")}
              confirm={{ label: ui("确认并发送"), disabled: !canSubmit || !externalAgreement || checkingExternalReview, send: () => void send(undefined, true) }}
              cancel={{ disabled: actionPending, dismiss: cancelDisclosure }} refuse={() => {
                setExternalRefusal({ key: externalCard.target, parts: draft.parts });
                cancelDisclosure();
              }}>
              <p>{ui("接收方为外部 Codex 会话「{0}」", conversationName(current.id))} · {projectLabel} · {modelLabels[selectedModel] ?? selectedModel}</p>
              <p role="status">{checkingExternalReview ? ui("正在重新核对目标与本轮材料…") : externalBlock || (projectId
                ? countVerified
                  ? previewStatus.state === 'pending'
                    ? ui("本轮选定 {0} 份材料，发送时核验权限和外部会话历史。", materials.size)
                    : ui("已核验本轮选定的 {0} 份材料。", materials.size)
                  : previewStatus ? ui("尚未核对本轮材料清单。请刷新对话后再确认。") : ui("正在核验本轮材料权限…")
                : ui("本轮发送文字提问，外部会话历史在发送时核验。"))}</p>
              {!!materials.size && <ul className="agent-chat-disclosure-materials" aria-label={ui("本轮选定材料")}>
                {[...materials].map(([key, material]) => <li key={key}>{material.title || ui("未命名卡片")}</li>)}
              </ul>}
              <label>
                <input type="checkbox" checked={externalAgreed} disabled={!externalReady || !canSubmit}
                  onChange={event => setExternalReview({ target: externalCard.target, ...(externalCard.checkedReceiptError && { checkedReceiptError: externalCard.checkedReceiptError }),
                    ...(event.target.checked && externalKey && { agreement: { key: externalKey, parts: draft.parts } }) })} />{ui("我同意向「{0}」发送这次{1}。", conversationName(current.id), materials.size ? ui("提问及 {0} 份材料", materials.size) : ui("文字提问"))}
              </label>
              {externalCard.issue && <p role="alert">{chatFeedback(externalCard.issue, ui)}</p>}
              {unconfirmedDisclosure ? <>
                <p role="alert">{chatFeedback(unconfirmedDisclosure.reason, ui)} {ui("请先核对上一轮结果，再决定是否重新发送。")}</p>
                <button type="button" disabled={pending} onClick={() => void verifyExternalReceipt()}>{ui("刷新并核对会话")}</button>
              </> : sendError?.message && (sendError.message === externalCard.checkedReceiptError
                ? <p role="status">{ui("会话已刷新。请核对聊天记录，再决定是否重新发送。")}</p>
                : <p role="alert">{chatFeedback(sendError.message, ui)}</p>)}
            </DisclosureCard>}
            {offer && <DisclosureCard key="openai" title={ui("确认向 OpenAI API 发送")}
              confirm={offer.preview ? { label: ui("确认并发送给 OpenAI API"), disabled: pending || !offer.grant, send: () => void sendOpenAI() } : undefined}
              cancel={{ disabled: actionPending, dismiss: cancelDisclosure }}>
              {offer.preview ? <>
                <p>{ui("接收方为 OpenAI API，项目 {0}，模型 {1}。", offer.preview.projectId, offer.preview.model)}</p>
                <p>{ui("发送你输入的问题和下方选中的一个正文段落，用于生成本轮回答。")}</p>
                <p>{ui("本轮关闭可取回的响应存储。")}{offer.preview.retention}</p>
                <fieldset>
                  <legend>{offer.preview.card.title || ui("未命名卡片")} {ui("· 选择一个段落")}</legend>
                  {offer.preview.paragraphs.map(paragraph => <label className="agent-chat-authorized-paragraph" key={paragraph.grant}>
                    <input type="radio" name="openai-paragraph" checked={offer.grant === paragraph.grant} disabled={pending}
                      onChange={() => setOpenAIReview({ ...offer, grant: paragraph.grant })} />
                    <span>{paragraph.text}</span>
                  </label>)}
                </fieldset>
              </> : <p role="status">{ui("正在核验可授权段落…")}</p>}
            </DisclosureCard>}
            </div>
            <ChatDraftEditor key={current.id} editor={editor} draft={draft} getDraft={() => drafts.get(current.id) ?? emptyDraft}
              placeholder={paragraph ? ui("输入问题") : ui("问本机 Codex")}
              readOnly={!open || listOpen || preparingToSend || (actionPending && !current.busy && !approvalWaiting && !awaitingStop)}
              mentionSource={projectId && current.projectId === projectId && targetProject?.id === projectId ? {
                readCandidates: () => canvasContext.readMentionCards(projectId),
                pinnedCardIds: (pinnedCards ?? []).filter(card => !card.deleted).map(card => card.cardId),
                readCard: cardId => {
                  if (mounted.current && selection.current === current.id) return canvasContext.readCard({ project: targetProject, cardId });
                },
              } : undefined}
              onOpenCard={canvasContext.openCard}
              change={next => writeDraft(current.id, next)}
              remember={position => {
                const previous = drafts.get(current.id) ?? emptyDraft;
                if (previous.selection.anchor !== position.anchor || previous.selection.focus !== position.focus)
                  writeDraft(current.id, { ...previous, selection: position });
              }}
              onSend={() => void send()}
              settings={<>
                <ChatModelPicker model={selectedModel} nativeModels={availableModels} qualified={qualifiedOpenAIAvailable}
                  disabled={pending || modelAndPlanLocked} blockedByTurn={modelAndPlanLocked}
                  onChange={model => setModelChoices(previous => ({ ...previous, [current.id]: model }))} />
                <button type="button" role="switch" aria-checked={plan} className="agent-chat-plan-switch"
                  disabled={pending || modelAndPlanLocked} title={modelAndPlanLocked ? ui("本轮结束后可切换") : undefined}
                  onClick={() => {
                    setPlanChoices(previous => ({ ...previous, [current.id]: !plan }));
                    if (plan) setPlanHintFor(undefined);
                    else if (!planHintSeen.current) {
                      planHintSeen.current = true;
                      setPlanHintFor(current.id);
                    }
                  }}>
                  <span className="agent-chat-plan-track" aria-hidden="true" />{ui("计划模式")} </button>
              </>}
              action={<div className="agent-chat-compose-action-slot" data-chat-primary={composerKey}>
                {interruptButton || <button key={sendCoolingDown ? 'send-cooldown' : 'send'}
                  type="submit" className="agent-chat-compose-action agent-chat-primary" aria-label={ui("发送")} title={tooltips ? ui("发送") : undefined} disabled={!canSend}
                  aria-describedby={sendConstraint && !externalCard && !offer ? 'agent-chat-send-constraint' : undefined}><ChatMessageIcon name="send" size={20} /></button>}
              </div>}
              metadata={<ChatMetaBar state={runState} receivedCharacters={current.receivedCharacters}
                projectDirectory={projectId ? workspaceDirectory : undefined} recordedDirectory={current.nativeCwd}
                permissions={nativePermissions} permissionIcon={<ChatMessageIcon name="shield" />}
                permissionActive={!!activeNativeTurn} permissionMismatch={!!current.nativeProjectPermissionsMismatch &&
                  !needsStatusReadback && !previewRejected && !stopUnconfirmed && !detailError}
                permissionSelection={supportsPermissionSelection || strictPermission ? { strict: strictPermission,
                  locked: permissionLocked, strictAvailable: strictPermissionAvailable,
                  capabilityUnverified: supportsPermissionSelection && chatStatus?.nativeProjectPermissionSelection !== true,
                  select: strict => { if (composerKey) selectPermission(composerKey, strict); } } : undefined}
                nativeContextUsage={runState === 'dispatch-unconfirmed' ? undefined : nativeContextUsage} selectedModel={selectedModel}
                defaultReadOnly={!!current.nativeProject} />} />
            {!offer && canChooseParagraph && <button type="button" disabled={pending || !question.trim()} onClick={() => void previewOpenAI()}>{ui("选择授权段落")}</button>}
          </form>}
        </>
      ) : null}
      </div>
      {open && removal && !approvalAccessDenied && scopeReady && <RemoveConversationDialog title={removal.title} project={removal.project}
        canRemove={!!removalMatches && canRemoveCurrent} keep={() => setRemoval(undefined)} remove={() => void removeConversation()} />}
      {!conversationVisible && !approvalAccessDenied && (
        <div className="agent-chat-sign-in">
          {!scopeReady ? <p role="status">{layoutControl.scope === 'loading' ? ui("正在读取工作区。") : ui("暂时无法读取项目，请在工作区重新打开项目。")}</p>
            : chatStatus ? (
            <p role="status">{chatStatus.message ? chatFeedback(chatStatus.message, ui) : <>{ui("请在终端运行")} <code>codex login</code>{ui("，登录后点击刷新。")}</>}</p>
          ) : !statusError && !listError && <p role="status">{ui("正在检查 Codex 登录状态…")}</p>}
        </div>
      )}
    </aside></>
  );
}
