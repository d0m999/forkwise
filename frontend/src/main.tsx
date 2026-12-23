import { ActivationNotice, startWorkspacePage, useSwitchGuard } from './workspace-activation';
import { researchError, researchText, useResearchText } from './research-language';
import { useBoardHistory, type ReadingDirection } from './board-history';
import { boardCardPosition } from './board-placement';
import { workspaceError } from './workspace-error';
import { canvasObjectKinds, canvasObjectRows, formatCanvasReference, formatCardReference, objectForCanvasItem, parseCardReference, parsePdfReference, type CanvasObjectRef } from '../../backend/src/mapping/card-reference';
import { chatImageLayout } from './chat-image-layout';
import { captureSpatial, frameCandidate, frameCreationParent, spatialItems } from '../../backend/src/mapping/frame-spatial';
import { canvasPasteAllowed, canvasPlainText } from "./canvas-paste";
import { extractVideoShare, type VideoShare } from "./video-share";
import { CANVAS_CLIPBOARD_TYPE, canCopySelection, canCutSelection, captureClipboard, clipboardAssetIds, clipboardCenter, clipboardLibrary, copiedSelection, duplicatePlan, parseClipboard, pastePlan, restoredCopyRefs } from "./canvas-snapshot";
import { captureCutCommand } from "../../backend/src/mapping/cut-command";
import { cutJournal } from "./cut-recovery";
import { pasteJournal, pasteNotCommitted, type PasteAttempt } from "./paste-recovery";
import type { CopyRef } from "./canvas-snapshot";
import { nextPaste, pasteClientPoint, pasteTranslation, type PasteSequence } from "./canvas-snapshot-geometry";
import { SnapshotMenu } from "./snapshot-menu";
import type { MiniPosition, VideoDisplay } from './canvas-video-player';
import { AddVideoLink, CanvasVideoNode, useShortLinkRequests, useVideoMetadata, videoNodes } from "./canvas-video";
import { useVideoResize, VIDEO_DEFAULT_SIZE } from "./video-resize";
import { CanvasToolButton, CanvasZoomTools } from "./canvas-tool-button";
import { ProjectMenu, type ExportStatus } from "./export-menu";
import { importDialogOpen, type ImportNotice } from "./import-package";
import { WorkspaceProjectDialog } from './workspace-project-dialog';
import { WorkspaceGuide, type GuideAccessResult } from './workspace-guide';
import { browserLanguage, messages, WorkspaceLanguage } from './workspace-language';
import { AppearanceSaveError, DialogAppearance, DialogLanguage, Tooltips, useAppearance } from './workspace-appearance';
import { WorkspaceSettings } from './workspace-settings';
import { directoryIssue, ProjectDirectoryControl } from "./project-directory-control";
import { ProjectTabs } from "./project-tabs";
import { TopbarContext, type TopbarContextAction } from "./topbar-context";
import { NewProject, type CreateProject } from "./new-project";
import { WorkspacePortal } from "./workspace-portal";
import { ChatDivider, useChatLayout } from "./chat-layout";
import type { MainView } from "./writing-board";
import { AgentChat, type ChatAnswerReturn, type ChatCardMenu } from "./agent-chat";
import { projectDisclosureMaterial } from '../../backend/src/agent-chat/disclosure';
import type { ContextTarget } from '../../backend/src/mapping/canvas-context';
import type { OpenChatCard } from './chat-card-links';
import { CardReference } from "./card-reference";
import { ProjectNavigation } from "./project-navigation";
import { WorkspaceExternalAccess } from "./workspace-external-access";
import { ExternalCandidateSourceDialog } from './workspace-external-candidates';
import type { ExternalCandidateOrigin } from '../../backend/src/mapping/external-candidate-contracts';
import { WorkspaceSelectionShare } from "./workspace-selection-share";
import { renderCanvasPng, type CanvasExportVisual } from "./canvas-export";
import { EXPORT_RENDERER_PATH } from "../../backend/src/mapping/external-export-contracts";
import { SelectionExportRenderer } from "./external-export-renderer";
import { useCanvasImageInput } from "./canvas-image-input";
import { droppedFilePlan, fileAssetPayload, runDroppedFiles, type DropFailure } from "./canvas-drop";
import { openCardAttachment } from "./card-attachments";
import { CardAttachmentList } from "./card-attachment-list";
import { ImageWriteRejected, useImageGeometry } from "./image-geometry";
import { CanvasImageNode, imageNodes, type ImageNodeGeometry } from "./canvas-image";
import { ShapeAppearanceRecovery } from "./shape-appearance-recovery";
import { ShapeAppearance, type ShapeAppearanceBinding } from "./shape-appearance";
import { useShapeTextSave } from "./shape-text-save";
import { useShapeMove } from "./shape-move";
import { ShapeTextEditor } from "./shape-text-editor";
import type { CanvasShape } from "../../backend/src/mapping/shape-contracts";
import type { CanvasStroke } from "../../backend/src/mapping/stroke-contracts";
import { TextConflictPanel } from "./text-conflict";
import { CanvasMoveConflictPanel } from "./canvas-move-conflict";
import { canvasRanks } from './canvas-order';
import { useCanvasMove } from './canvas-move';
import { selectedItemIds, useCanvasSelection } from './canvas-selection';
import { layerAvailability, layerItemIds, layerItems, type LayerOperation } from './layer-order';
import type { LayerMenuProps } from './layer-menu';
import { captureSelectionDeletion } from './canvas-selection-delete';
import { useCanvasWheel } from './canvas-wheel';
import { useCanvasEdgeScroll } from './canvas-edge-scroll';
import { useCanvasMarquee } from './canvas-selection-boundary';
import { captureMemberDeletion, ungroupSelectionCommand, createGroupCommand, groupMemberAddition, removeMemberCommand, ungroupCommand } from './canvas-group-commands';
import { CanvasGroups } from './canvas-groups';
import { CanvasFrames, useFrameMove } from './canvas-frames';
import { createFrameCommand, createFrameSelectionCommand, deleteFrameCommand, frameItemsInRect, frameSelectionRect, sameFrameResizeMembership, type FrameRect } from './canvas-frame-commands';
import { attachmentPreviewPositions } from './attachment-follow';
import { useGroupGeometry } from './group-geometry';
import { CanvasTextNode } from './canvas-text';
import { CanvasShapeNode, shapeNodes } from './canvas-shape';
import { CanvasStrokeNode, strokeNodes } from './canvas-stroke';
import { StrokeTools, type PenKind } from './stroke-tools';
import { StrokePreview, useStrokeDraw } from './stroke-draw';
import { StrokeCreateRecovery } from './stroke-create-recovery';
import { NewToolAppearance } from './connector-appearance';
import { creationStyles, type StyleTool } from './creation-styles';
import { useConnectorCreate } from './connector-create';
import { useConnectorEdit } from './connector-edit';
import { captureCardDeletion } from './connector-deletion';
import { ConnectorCreateControls, ConnectorEndpointControls, ConnectorHandles, ConnectorPathControls } from './connector-controls';
import { useConnectorTargets } from './connector-targets';
import { CanvasConnector, ConnectorPreview, ConnectorEntries } from './canvas-connector';
import { useConnectorLabelEdit } from './connector-label-edit';
import { DetachedConnectorLabelEditor } from './connector-label';
import { endpointKey, type CanvasConnector as Connector } from '../../backend/src/mapping/connector-contracts';
import { ShapeTools, type ShapeType } from './shape-tools';
import { useCanvasTexts } from './text-session';
import { ProjectSearch } from './project-search';
import type { SearchReading } from './search-reading';
import { BodyFind } from './body-find';
import { useMediaQueue } from './media-queue';
import { imageTask } from '../../backend/src/mapping/media-blocks';
import { DEFAULT_APPEARANCE } from "../../backend/src/mapping/presentation-values";
import { bodyText } from "../../backend/src/mapping/body-text";
import { BoardNavigation } from './board-navigation';
import { BoardEntry } from './board-entry';
import { WritingBoard } from "./writing-board";
import { ParagraphEditor, type TextCursor } from "./paragraph-editor";
import type { Block, HistoryAction } from "../../backend/src/mapping/contracts";
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { centeredViewport, videoIntersectsPane } from './canvas-video-layout';
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  Background,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  ViewportPortal,
  useReactFlow,
  useStoreApi,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  api,
  MappingError,
  authorizeLocalSession,
  isWorkspaceUnauthorized,
  workspaceApprovalHeaders,
  type Card,
  type Command,
  type Project,
  type ProjectState,
} from "./api";
import "./style.css";
import "./canvas-toolbar.css";
import {
  DraftRecovery,
  draftAssetIds,
  draftCoveredBy,
  sameDraftInput,
  type Draft,
  type Recovery,
} from "./draft-recovery";
import { usePoseSave } from "./pose-save";
import { alignMove, type Guide, type Position } from "./canvas-geometry";
import { useCardResize } from "./card-resize";
import { createDerivedPoseAcknowledgements } from './derived-pose-acknowledgements';
import { positionHistoryNotice } from "./nearby-canvas-controls";
import { InlineTitle } from "./inline-title";
import { CardMenu } from "./card-menu";
import { OrganizeDialog } from "./organize-dialog";
import { createOrganizeCancellationJournal } from "./organize-cancellation-recovery";
import { bodyPreviewText, useCardPresentation } from "./card-presentation";
import { useCardLayoutSave } from "./card-layout-save";
import { useAppearanceSave, type AppearanceInput } from "./appearance-save";
import { ProjectTags, CardTagSummary } from "./project-tags";
import type { Receipt, Tag } from "../../backend/src/mapping/contracts";

const brandMark = new URL('../../assets/brand/forkwise-basic-kit/01-logos/logo-mark.svg', import.meta.url).href;

// history.ts 的单对象操作使用固定名称。混合操作还可能带用户标题，必须在对象实际
// 存在的版本上确认类型；不同类型共用 ID 时保留原始标题。
function isSystemHistoryTitle(target: Receipt["historyTarget"], snapshot: ProjectState | null) {
  if (!target) return false;
  const { label, title, id } = target;
  const kind = title === '连线' ? 'connector' : title === '图片' ? 'image'
    : title === '笔迹' || title === '荧光笔' ? 'stroke' : undefined;
  if (!kind) return false;
  if (label.startsWith(kind + '.')) return true;
  if (!snapshot || !['canvas.duplicate', 'canvas.paste', 'canvas.paste-cut', 'canvas.cut', 'canvas.delete-selection',
    'canvas.move', 'canvas.move-selection', 'canvas.layer', 'group.move', 'group.scale', 'group.rotate90'].includes(label)) return false;
  const matches = canvasObjectKinds.filter(type => canvasObjectRows(snapshot, type).some(item => item.id === id));
  return matches.length === 1 && matches[0] === kind;
}

// 当前图片的操作或错误出现时，矮窗不应继续吸附到旧恢复按钮。
function showImageFeedback(element: HTMLElement | null) {
  if (element) element.parentElement!.scrollTop = 0;
}

function observeCreationDockHeight(dock: HTMLDivElement | null) {
  if (!dock) return;
  const workspace = dock.closest<HTMLElement>('.workspace')!;
  const canvas = dock.closest<HTMLElement>('.canvas')!;
  const quick = canvas.querySelector('.canvas-quick-tools');
  const feedback = canvas.querySelector<HTMLElement>('.canvas-tool-feedback')!;
  const observer = new ResizeObserver(() => {
    // 两侧各留出缩放控件及外边距。写字板或 Codex 开合时按实际画布宽度换行。
    const zoom = canvas.querySelector('.canvas-zoom-tools');
    // 矮窗沿用创作栏的 340px 分界，卡旁操作与快捷栏同行，不随工具提示显隐换位。
    workspace.toggleAttribute('data-short-canvas', canvas.clientHeight <= 340);
    workspace.toggleAttribute('data-zoom-row', canvas.clientWidth < dock.offsetWidth + 2 * ((zoom?.clientWidth ?? 128) + 40));
    workspace.style.setProperty('--canvas-feedback-height', `${feedback.offsetHeight}px`);
    if (quick) workspace.style.setProperty('--canvas-quick-right', `${quick.getBoundingClientRect().right - canvas.getBoundingClientRect().left}px`);
    workspace.style.setProperty('--canvas-dock-height', `${dock.offsetHeight}px`);
  });
  observer.observe(canvas);
  observer.observe(dock, { box: 'border-box' });
  observer.observe(feedback, { box: 'border-box' });
  if (quick) observer.observe(quick, { box: 'border-box' });
  return () => {
    observer.disconnect();
    workspace.removeAttribute('data-short-canvas');
    workspace.removeAttribute('data-zoom-row');
    workspace.style.removeProperty('--canvas-feedback-height');
    workspace.style.removeProperty('--canvas-quick-right');
    workspace.style.removeProperty('--canvas-dock-height');
  };
}

// 结构类命令的读已过期失败靠一次刷新收敛：命令集与错误码集中在这里，新增错误码不必改条件里的长行。
const ATTACHMENT_READ_FAILED = "附件已保存，列表读取失败";
const STALE_READ_COMMANDS = new Set(['attachment.attach', 'attachment.detach', 'connector.reconnect', 'connector.path', 'connector.move', 'connector.delete', 'connector.style', 'connector.reverse', 'connector.label', 'canvas.layer', 'canvas.duplicate', 'canvas.paste', 'canvas.cut', 'canvas.paste-cut']);
const STALE_READ_CODES = new Set(['VERSION_CONFLICT', 'NOT_FOUND', 'ID_CONFLICT', 'CUT_STATE_CONFLICT', 'CUT_NOT_FOUND', 'CUT_RESTORE_MISSING', 'CUT_OUTER_CHANGED', 'CUT_OUTER_UNKNOWN']);
// 一次提交的附加回调集中在具名选项里，避免位置参数与 undefined 占位。
// persist 必须在真正发送前落盘最终命令；重试同一请求时沿用同一份 options，否则成功回执不会清理恢复记录。
type ActionOptions = {
  beforeSubmit?: (attemptStartEpoch: number, actionEpoch: number) => boolean | Promise<boolean>;
  sealed?: boolean;
  onSettled?: () => void;
  persist?: (command: Command) => void;
  onCommitted?: () => void;
  onRejected?: (error: unknown, attempt: PasteAttempt) => void;
};

type ChatOrigin = import('../../backend/src/mapping/chat-candidate').ChatCandidateOrigin;
export type CardData = {
  showMenu: boolean;
  verificationAvailable: boolean;
  onChatSource:(source:ChatOrigin)=>void;
  externalCandidate?: true;
  onExternalCandidateSource: () => void;
  tags: Tag[];
  card: Card;
  previewBody: Card["body"];
  editing: boolean;
  title: string;
  onTitle: (value: string) => void;
  onFinish: () => void;
  onEdit: (origin?: HTMLButtonElement) => void;
  onBody: () => void;
  onCopyReference: () => void;
  onAI: (verification?: true) => void;
  onOpenAttachment: (assetId: string) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onAddAttachment: (file: File) => void;
  attachmentTargets: Card[];
  attachmentWriteBlocked: boolean;
  onCopyAttachment: (targetId: string, item: NonNullable<Card['attachments']>['items'][number]) => void;
  onCanvasChoice: () => void;
  onChatContextMenu: (anchor: HTMLElement, x: number, y: number, keyboard: boolean) => void;
  onDelete: () => void;
  onRemoveFromGroup?: (() => void) | undefined;
  onAppearance: (value: AppearanceInput) => void;
  layer?: LayerMenuProps | undefined;
  appearanceValue: AppearanceInput;
  onMeasure: (card: Card, height: number) => void;
  measurable: boolean;
  onComposition: (value: boolean) => void;
  onMove: (dx: number, dy: number) => void;
  strokeSelected: boolean;
  movingDisabled: boolean;
  historyBlocked: boolean;
  resizable: boolean;
  onResize: (event: React.PointerEvent<HTMLElement>, direction: string) => void;
  onResizeKey: (
    event: React.KeyboardEvent<HTMLElement>,
    direction: string,
  ) => void;
};
type CardActions = Required<Pick<CardData, Extract<keyof CardData, `on${string}`>>> & { onRemoveFromGroup: () => void };
type CardActionBinding = { projectId: string | undefined; actions: { [K in keyof CardActions]: (card: Card, ...args: Parameters<CardActions[K]>) => void } };

// Keep the view projection stable during a gesture. Resolve each action against
// the current workspace at invocation, including editing, project and write gates.
function bindCardActions(card: Card, current: React.RefObject<CardActionBinding>, projectId: string): CardActions {
  function bind<K extends keyof CardActions>(key: K) {
    return (...args: Parameters<CardActions[K]>) => {
      if (current.current.projectId === projectId) current.current.actions[key](card, ...args);
    };
  }
  return {
    onChatSource: bind("onChatSource"),
    onExternalCandidateSource: bind("onExternalCandidateSource"),
    onTitle: bind("onTitle"),
    onFinish: bind("onFinish"),
    onEdit: bind("onEdit"),
    onBody: bind("onBody"),
    onCopyReference: bind("onCopyReference"),
    onAI: bind("onAI"),
    onOpenAttachment: bind("onOpenAttachment"),
    onRemoveAttachment: bind("onRemoveAttachment"),
    onCopyAttachment: bind("onCopyAttachment"),
    onAddAttachment: bind("onAddAttachment"),
    onCanvasChoice: bind("onCanvasChoice"),
    onChatContextMenu: bind("onChatContextMenu"),
    onDelete: bind("onDelete"),
    onMeasure: bind("onMeasure"),
    onAppearance: bind("onAppearance"),
    onComposition: bind("onComposition"),
    onResize: bind("onResize"),
    onResizeKey: bind("onResizeKey"),
    onMove: bind("onMove"),
    onRemoveFromGroup: bind("onRemoveFromGroup"),
  };
}
const canvasClickDistance = 3;
function isCardPlacementTarget(target: Element) {
  return !!target.closest('.react-flow__pane, .react-flow__node') &&
    !target.closest('.canvas-frame, .frame-resize-overlay') &&
    !target.closest('.thought-card button:not(.title-button), .card-actions, .react-flow__controls, input, textarea, [contenteditable=true]');
}

function compactCardFocus() {
  return document.activeElement?.matches(".canvas .card-heading[data-compact-focus] > button:focus") === true &&
    matchMedia("(max-height: 310px) and (max-width: 500px)").matches;
}
function scrollingCardTitle(target: EventTarget) {
  if (target !== document.activeElement || !document.activeElement?.matches(".title-button") || !compactCardFocus()) return false;
  const heading = document.activeElement.parentElement!;
  return heading.scrollHeight > heading.clientHeight;
}
function ThoughtCard({ data, selected }: NodeProps<Node<CardData>>) {
  const ui = useResearchText();
  const anchor = useRef<HTMLElement>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const bodyButton = useRef<HTMLButtonElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const bridgeToolbarFocus = selected && data.showMenu && !data.editing &&
    !data.historyBlocked && !data.strokeSelected && !data.movingDisabled;
  const restoreTitleFocus = useRef(false);
  const [compactFocus, setCompactFocus] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!data.editing && restoreTitleFocus.current) {
      restoreTitleFocus.current = false;
      titleButton.current?.focus({ preventScroll: true });
    }
  }, [data.editing]);
  const compactTitle = data.editing && matchMedia("(max-height: 310px) and (max-width: 500px)").matches;
  const lines = useCardPresentation(
    anchor,
    data.card,
    data.onMeasure,
    // 极矮窗编辑框的临时换行和滚动高度不能写回卡片布局。
    data.measurable && !compactTitle && data.title === data.card.title,
  );
  const text = bodyPreviewText(data.previewBody);
  return (
    <article
      ref={anchor}
      tabIndex={-1}
      className="thought-card"
      data-compact-origin={lines === 0 || undefined}
      onClickCapture={data.onCanvasChoice}
      onMouseDownCapture={event => {
        if (!data.editing && event.button === 2 && event.currentTarget.contains(event.target as Element)) event.preventDefault();
      }}
      onContextMenu={event => {
        if (data.editing || !event.currentTarget.contains(event.target as Element)) return;
        event.preventDefault();
        event.stopPropagation();
        const origin = event.target instanceof HTMLElement ? event.target.closest("button") : undefined;
        data.onChatContextMenu(origin ?? titleButton.current ?? event.currentTarget, event.clientX, event.clientY, false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing &&
          event.keyCode !== 229 && compactCardFocus()) {
          event.currentTarget.closest<HTMLElement>(".canvas")?.focus({ preventScroll: true });
        }
        if (!data.editing && !event.nativeEvent.isComposing && event.currentTarget.contains(event.target as Element) &&
          (event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          event.stopPropagation();
          const origin = event.target as HTMLElement;
          const rect = origin.getBoundingClientRect();
          data.onChatContextMenu(origin, rect.left, rect.bottom, true);
          return;
        }
        if (!bridgeToolbarFocus || event.key !== "Tab" || event.defaultPrevented ||
          event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey ||
          !toolbar.current?.getClientRects().length || getComputedStyle(toolbar.current).visibility !== "visible") return;
        // 浮栏和弹层都挂在 body 下，按触发按钮的位置接入本卡的键盘顺序。
        const target = event.target as HTMLElement;
        const order: (HTMLElement | null)[] = [moveButton.current];
        let sourcePopup: HTMLElement | null = null;
        for (const action of toolbar.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([aria-disabled="true"])')) {
          order.push(action);
          const popupId = action.getAttribute("aria-controls");
          const popup = popupId && document.getElementById(popupId);
          if (!popup || getComputedStyle(popup).visibility !== "visible") continue;
          const items = popup.querySelectorAll<HTMLElement>("button:enabled, input:enabled:not([hidden])");
          if (popup.contains(target)) sourcePopup = popup;
          // 层级操作全禁用时，菜单本身接收初始焦点。
          if (items.length) order.push(...items);
          else order.push(popup);
        }
        order.push(bodyButton.current);
        const index = order.indexOf(target);
        if (index === -1) return;
        const next = order[index + (event.shiftKey ? -1 : 1)];
        if (!next) return;
        // 仅在同一弹层内跟随焦点滚动。
        next.focus({ preventScroll: !sourcePopup?.contains(next) });
        if (document.activeElement === next) event.preventDefault();
      }}
      style={
        {
          "--card-title-color": data.appearanceValue.titleColor,
        } as React.CSSProperties
      }
    >
      {selected && data.showMenu && (
        <CardMenu
          anchor={anchor}
          toolbar={toolbar}
          tabIndex={bridgeToolbarFocus ? -1 : undefined}
          card={data.card}
          value={data.appearanceValue}
          blocked={data.historyBlocked}
          attachmentWriteBlocked={data.attachmentWriteBlocked}
          onEdit={data.onEdit}
          onBody={data.onBody}
          onCopyReference={data.onCopyReference}
          onAI={() => data.onAI()}
          onVerification={data.verificationAvailable ? () => data.onAI(true) : undefined}
          onAddAttachment={data.onAddAttachment}
          onDelete={data.onDelete}
          onRemoveFromGroup={data.onRemoveFromGroup}
          onAppearance={data.onAppearance}
          layer={data.layer}
        />
      )}
      <header className="card-heading" data-title-color={data.appearanceValue.titleColor}
        data-compact-focus={compactFocus ? true : undefined} style={compactFocus}
        onFocus={event => {
          if (!event.target.matches("button:focus-visible") || !matchMedia("(max-height: 310px) and (max-width: 500px)").matches) return;
          // 仅让聚焦中的标题按屏幕尺寸阅读，卡片的自然测量和画布缩放保持不变。
          const card = anchor.current!;
          const box = card.getBoundingClientRect();
          const zoom = box.width / card.offsetWidth;
          const left = Math.max(4, Math.min(box.left, window.innerWidth - card.offsetWidth - 4));
          setCompactFocus({
            "--heading-scale": 1 / zoom,
            "--heading-shift": (left - box.left) / zoom + "px",
          } as CSSProperties);
        }}
        onBlur={event => {
          // 标题和卡内按钮之间换焦时，保留同一排位置直到原生 click。
          if (!event.currentTarget.contains(event.relatedTarget)) setCompactFocus(undefined);
        }}
        onTouchStartCapture={event => {
          // 在有焦点的长标题上滑动只滚动标题，不让 React Flow 同时平移画布。
          if (event.touches.length === 1 && scrollingCardTitle(event.target)) event.stopPropagation();
        }}
        onWheelCapture={event => {
          if (!event.ctrlKey && scrollingCardTitle(event.target)) event.stopPropagation();
        }}>
        {data.editing ? (
          <InlineTitle
            compact={compactTitle}
            blocked={data.historyBlocked}
            value={data.title}
            onChange={data.onTitle}
            onComposition={data.onComposition}
            onFinish={restoreFocus => {
              restoreTitleFocus.current = restoreFocus;
              data.onFinish();
            }}
          />
        ) : (
          <button
            ref={titleButton}
            className="title-button" data-untitled={ui("未命名卡片")}
            disabled={data.historyBlocked}
            onClick={event => {
              if (event.detail === 0 && !event.shiftKey) data.onEdit(event.currentTarget);
              if (event.detail === 1 && compactCardFocus())
                event.currentTarget.closest<HTMLElement>(".canvas")?.focus({ preventScroll: true });
            }}
            onDoubleClick={event => data.onEdit(document.activeElement === event.currentTarget ? event.currentTarget : undefined)}
          >
            {data.title || ui("未命名卡片")}
          </button>
        )}
        <button
          ref={moveButton}
          className="move-handle nodrag"
          aria-label={ui("移动卡片：方向键调整位置")}
          disabled={data.strokeSelected}
          aria-disabled={data.movingDisabled}
          onKeyDown={(event) => {
            const delta = {
              ArrowLeft: [-10, 0],
              ArrowRight: [10, 0],
              ArrowUp: [0, -10],
              ArrowDown: [0, 10],
            }[event.key];
            if (delta) {
              event.preventDefault();
              event.stopPropagation();
              if (!data.movingDisabled) data.onMove(delta[0]!, delta[1]!);
            }
          }}
        >
          {ui("移动")}
        </button>
        <button
          ref={bodyButton}
          className="body-button nodrag"
          disabled={data.historyBlocked}
          onClick={data.onBody}
        >
          {ui("编辑正文")}
        </button>
      </header>
      {data.card.aiOrigin && 'chat' in data.card.aiOrigin ? <button className="card-ai-origin nodrag nopan"
        aria-label={ui('查看 AI 候选的来源回答，第 {0} 段', data.card.aiOrigin.chat.paragraph)}
        onClick={event=>{event.stopPropagation();if (data.card.aiOrigin && 'chat' in data.card.aiOrigin) data.onChatSource(data.card.aiOrigin.chat);}}>
        {ui("AI 候选")}</button> : data.externalCandidate ? <button type="button" className="card-ai-origin nodrag nopan"
        aria-label={ui("查看外部 AI 候选来源")} aria-haspopup="dialog"
        onClick={event => {
          event.stopPropagation();
          data.onExternalCandidateSource();
        }}>{ui("外部 AI 候选")}</button> : data.card.aiOrigin && <span className="card-ai-origin">
        {data.card.aiOrigin.mode === 'simulate' ? ui("模拟整理") : ui("AI 候选")}
      </span>}
      {data.card.verificationOrigin && <button type="button" className="card-ai-origin nodrag nopan"
        onClick={event => { event.stopPropagation(); data.onOpenAttachment(data.card.verificationOrigin!.assetId); }}>
        {data.card.verificationOrigin.fixture ? ui("模拟查证 · 下载夹具原文") : ui("下载查证原文")}
      </button>}
      <CardAttachmentList card={data.card} projectCards={data.attachmentTargets} blocked={data.historyBlocked}
        writeBlocked={data.attachmentWriteBlocked} onOpen={data.onOpenAttachment} onRemove={data.onRemoveAttachment} onAdd={data.onAddAttachment} onCopy={data.onCopyAttachment} />
      {text && data.appearanceValue.showPreview && (
        <div
          className="preview-region"
          style={{ display: lines > 0 ? undefined : "none" }}
        >
          <p
            className="preview"
            data-preview-lines={lines}
            style={{ maxHeight: `${lines * 22}px`, WebkitLineClamp: lines }}
            onDoubleClick={data.onBody}
          >
            {text}
          </p>
        </div>
      )}
      <CardTagSummary card={data.card} tags={data.tags} onOpen={data.onBody} />
      {data.resizable &&
        Object.entries({
          nw: "左上",
          n: "上",
          ne: "右上",
          e: "右",
          se: "右下",
          s: "下",
          sw: "左下",
          w: "左",
        }).map(([direction, label]) => (
          <button
            key={direction}
            className={`card-resize ${direction} nodrag nopan`}
            aria-label={ui('调整卡片尺寸：{0}', ui(label))}
            disabled={data.movingDisabled}
            onPointerDown={(event) => data.onResize(event, direction)}
            onKeyDown={(event) => data.onResizeKey(event, direction)}
          />
        ))}
    </article>
  );
}
const nodeTypes = { canvasVideo: CanvasVideoNode, thought: memo(ThoughtCard), canvasText: CanvasTextNode, canvasShape: CanvasShapeNode, canvasStroke: memo(CanvasStrokeNode), canvasImage: memo(CanvasImageNode) };
type SelectionIntent = { projectId: string; generation: number };
function deletesCard(action: HistoryAction, cardId: string) {
  return action.deletedCardIds?.includes(cardId) || action.label === 'thought.delete' && action.target.id === cardId;
}
function redoRestoresCard(action: HistoryAction, cardId: string) {
  return action.restoredCardIds?.includes(cardId) || action.target.id === cardId &&
    ["thought.create", "organize.add", "chat.candidate.add", "external.candidate.add", "thought.delete"].includes(action.label);
}
type CardSaveOwner = Pick<Draft, "projectId" | "cardId" | "field"> & { commandId: string };
type DraftSaveFailure = { message: string; owner: CardSaveOwner; generation: number; commandRejected: boolean };

function matchesFailedDraft(draft: Draft | undefined, failure: DraftSaveFailure) {
  const { owner } = failure;
  return !!draft && draft.projectId === owner.projectId && draft.cardId === owner.cardId &&
    draft.field === owner.field && (draft.command
      ? draft.command.commandId === owner.commandId
      : failure.commandRejected && draft.generation >= failure.generation);
}

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : "本机服务暂时不可用";
}
const CREATORS_WITH_PENDING_ACTION = new Set<Command["type"]>(["thought.create", "shape.create", "stroke.create", "video.create"]);

function isShapePlacementOrAttachment(command: Command) {
  return command.type === "shape.create" || command.type === "attachment.attach" || command.type === "attachment.detach";
}

function draftKey(projectId: string, cardId: string, field: Draft["field"]) {
  return JSON.stringify([projectId, cardId, field]);
}
// 状态在切换语言时保持同一身份，用户和其他模块提供的文本不参与字典查找。
const savedLocally = { key: 'saved' } as const;
type WorkspaceStatus = string | { drop: DropFailure[] } | { imported: ImportNotice } | { key: 'saved' | 'opening' | 'pending' | 'saving' | 'failed' | 'recovery' | 'objectCopied' | 'copyFailed' };

function Workspace() {
  const [state, setState] = useState<ProjectState | null>(null);
  const [videoViewing, setVideoViewing] = useState<{ projectId: string; id: string; trigger: HTMLButtonElement; display: VideoDisplay } | null>(null);
  const miniPosition = useRef<MiniPosition | null>(null);
  function closeVideoViewer() {
    const trigger = videoViewing?.trigger;
    const canvas = trigger?.closest<HTMLElement>('.canvas');
    const sourceVisible = trigger && canvas && videoIntersectsPane(trigger.getBoundingClientRect(), canvas.getBoundingClientRect());
    flushSync(() => setVideoViewing(null));
    if (trigger?.closest('[inert]')) document.querySelector<HTMLButtonElement>('.body-editor:not([inert]) [data-board-return]')?.focus({ preventScroll: true });
    else (trigger?.disabled || !sourceVisible ? canvas : trigger)?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (videoViewing && (videoViewing.projectId !== state?.project.id ||
        !state.videos?.some(video => video.id === videoViewing.id))) setVideoViewing(null);
  }, [state?.project.id, state?.videos, videoViewing]);
  const videoMetadata = useVideoMetadata(state?.project.id, state?.videos);
  const linkRequests = useShortLinkRequests(state?.project.id, state?.videos);
  const projectTabs = useRef<HTMLDivElement>(null);
  const [workspaceAccess, setWorkspaceAccess] = useState<'loading' | 'ready' | 'project-list-unavailable' | 'project-unavailable' | 'revoked'>('loading');
  const [localSessionReady, setLocalSessionReady] = useState(false);
  const workspaceRevoked = useRef(false);
  const [guideAccess, setGuideAccess] = useState<'pending' | 'allowed' | 'retry' | 'denied'>('pending');
  const guideDialog = useRef<HTMLDialogElement>(null);
  const guideActivationBlocked = useRef(false);
  const chatActivationBlocked = useRef(() => true);
  const reviewingBackup = useRef(false);
  const deferredBackupSave = useRef(false);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const [settingsSource, setSettingsSource] = useState<HTMLButtonElement | null>(null);
  const newProjectDialog = useRef<HTMLDialogElement>(null);
  const externalAccessDialog = useRef<HTMLDialogElement>(null);
  const [externalAccessProjectId, setExternalAccessProjectId] = useState<string>();
  const selectionShareDialog = useRef<HTMLDialogElement>(null);
  const [pickerProject, setPickerProject] = useState<string>();
  const workspaceModalOpen = () => !!pickerProject || mobileNavigation || newProjectDialog.current?.open || settingsDialog.current?.open || externalAccessDialog.current?.open || selectionShareDialog.current?.open;
  const navigation = useRef<HTMLButtonElement>(null);
  type AnnotationPick = { projectId: string; itemId: string; trigger: HTMLButtonElement };
  const [annotationPick, setAnnotationPickView] = useState<AnnotationPick | null>(null);
  const annotationPickIntent = useRef<AnnotationPick | null>(null);
  function setAnnotationPick(next: AnnotationPick | null) {
    annotationPickIntent.current = next;
    setAnnotationPickView(next);
  }
  const canvasSelection = useCanvasSelection(state);
  const disabledMovePointer = useRef<{ card: Element; pointerId: number } | null>(null);
  const selection = canvasSelection.directItemIds, setSelection = canvasSelection.setItems;
  const flowSelection = canvasSelection.flowSelectedItemIds;
  const singleTarget = canvasSelection.value.targets.length === 1 ? canvasSelection.value.targets[0] : undefined;
  const singleItemId = singleTarget?.kind === "item" ? singleTarget.itemId : null;
  const [panTool, setPanTool] = useState(false);
  const [frameTool, setFrameTool] = useState(false);
  const [frameSelection, setFrameSelection] = useState<{ projectId: string; ids: string[]; generation: number } | null>(null);
  const [frameEditorEpoch, setFrameEditorEpoch] = useState(0);
  const frameEditorFocus = useRef<{ projectId: string; id: string } | null>(null);
  const [frameDropCandidate, setFrameDropCandidate] = useState<string | null>(null);
  const frameDropSnapshot = useRef<ProjectState | null>(null);
  const [frameDrawMemberIds, setFrameDrawMemberIds] = useState<string[]>([]);
  const [framePreview, setFramePreview] = useState<FrameRect | null>(null);
  const frameDrag = useRef<{ projectId: string; state: ProjectState; start: { x: number; y: number } } | null>(null);
  const [shapePreset, setShapePresetView] = useState<ShapeType | null>(null);
  const shapePlacement = useRef<{ preset: ShapeType } | null>(null);
  function setShapePreset(preset: ShapeType | null) {
    shapePlacement.current = preset ? { preset } : null;
    setShapePresetView(preset);
  }
  const shapeCreating = useRef(false);
  const [guides, setGuides] = useState<Guide[]>([]);
  const moving = useRef<{
    projectId: string;
    cards: Card[];
    anchor: Card;
    raw?: Position;
    bypass?: boolean;
  } | null>(null);
  const moveFrame = useRef<number | null>(null);
  function cancelMoveFrame() {
    if (moveFrame.current !== null) cancelAnimationFrame(moveFrame.current);
    moveFrame.current = null;
  }
  useLayoutEffect(() => cancelMoveFrame, [state?.project.id]);
  const bypass = useRef(false);
  const [dimensions, setDimensions] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [projects, setProjects] = useState<Project[]>([]);
  function publishProjects(all: Project[]) {
    if (!workspaceRevoked.current) setProjects(all);
  }
  const activeProjectId = state?.project.id;
  const navigationProjects = projects.map(project => project.id === state?.project.id ? state.project : project);
  const [topbarPopover, setTopbarPopover] = useState<'project' | 'context' | null>(null);
  const [addedCandidate, setAddedCandidate] = useState<{ projectId: string; itemId: string }>();
  const [organizing, setOrganizing] = useState<{ projectId: string; source?: Card; verification?: true } | null>(null);
  const [organizeCancellationJournal] = useState(createOrganizeCancellationJournal);
  const [organizeCancellations, setOrganizeCancellations] = useState(() => organizeCancellationJournal.snapshot);
  const authority = useRef<ProjectState | null>(null);
  const [selectedConnectors, setSelectedConnectors] = useState<string[]>([]);
  const selectedFrameIds = frameSelection?.projectId === state?.project.id && frameSelection?.generation === canvasSelection.generation()
    ? frameSelection.ids.filter(id => state?.frames?.some(frame => frame.id === id)) : [];
  const selectedFrameId = selectedFrameIds.length === 1 && !selectedConnectors.length && !canvasSelection.value.targets.length ? selectedFrameIds[0]! : null;
  useEffect(() => {
    setFrameSelection(current => {
      if (!current || current.projectId !== state?.project.id || current.generation !== canvasSelection.generation()) return null;
      const ids = current.ids.filter(id => state.frames?.some(frame => frame.id === id));
      return ids.length === current.ids.length ? current : ids.length ? { ...current, ids } : null;
    });
  }, [state, canvasSelection.value]);
  const selectedConnector = selectedConnectors.length === 1 ? selectedConnectors[0]! : null;
  const exclusiveConnector = !canvasSelection.value.targets.length && !selectedFrameIds.length ? selectedConnector : null;
  const exclusiveItemId = !selectedConnectors.length && !selectedFrameIds.length ? singleItemId : null;
  const attachmentPick = annotationPick?.projectId === state?.project.id && annotationPick?.itemId === exclusiveItemId ? annotationPick : null;
  useEffect(() => {
    if (!attachmentPick) {
      if (annotationPick) setAnnotationPick(null);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as Element;
      const canvasTarget = target.id === "project-canvas" || target.closest(".react-flow__node-thought, .react-flow__node-canvasImage, .react-flow__pane");
      const sourceToolbar = attachmentPick.trigger.closest("[role=toolbar]");
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        !(canvasTarget || sourceToolbar?.contains(target)) ||
        target.closest("input, textarea, [contenteditable=true], dialog, [role=dialog], [role=menu], [aria-expanded=true], .text-color-panel")) return;
      event.preventDefault();
      event.stopPropagation();
      setAnnotationPick(null);
      if (attachmentPick.trigger.isConnected) attachmentPick.trigger.focus({ preventScroll: true });
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!attachmentPick.trigger.contains(target) && !target.closest(".react-flow__node-thought, .react-flow__node-canvasImage, [data-project-navigation], [data-workspace-guide], [data-workspace-backup], .project-menu-trigger, [data-workspace-external-access]")) setAnnotationPick(null);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [annotationPick, attachmentPick]);
  function setSelectedConnector(id: string | null) { setSelectedConnectors(id ? [id] : []); }
  const strokeSelected = selection.some(id => state?.strokes?.some(stroke => stroke.item.id === id));
  const [layerHold, setLayerHold] = useState<{ projectId: string; generation: number } | null>(null);
  const layerHoldActive = !!state && layerHold?.projectId === state.project.id && layerHold.generation === canvasSelection.generation();
  const [syncNotice, setSyncNotice] = useState<'' | 'revoked' | 'syncLost'>('');
  const [exportStatus, setExportStatus] = useState<ExportStatus | null>(null);
  // 同一项目中，重开菜单和保存只清除已完成的提示，保留进度和失败原因。
  const clearCompletedExport = () => setExportStatus(current => current?.phase === 'done' ? null : current);
  const [exportVisual, setExportVisual] = useState<CanvasExportVisual | null>(null);
  const [exportEndpoints, setExportEndpoints] = useState<{
    snapshot: string; resolve: ReturnType<typeof useConnectorTargets>['resolve'];
  } | null>(null);
  const activePngExport = useRef<typeof exportEndpoints>(null);
  const frameDraft = useRef(false);
  const [frameDrafting, setFrameDrafting] = useState(false);
  const labelPositionPreview = useRef(new Set<string>());
  function noteFrameDraft(dirty: boolean) {
    frameDraft.current = dirty;
    setFrameDrafting(current => current === dirty ? current : dirty);
  }
  function noteLabelPositionPreview(id: string, active: boolean) {
    if (active) labelPositionPreview.current.add(id);
    else labelPositionPreview.current.delete(id);
  }
  const [focusProject, setFocusProject] = useState<string>();
  const [nav, setNav] = useState(false),
    [pinned, setPinned] = useState(false);
  const [switchError, setSwitchError] = useState<Error | string>();
  const projectSelectionLock = useRef(false);
  const [selectingProject, setSelectingProject] = useState(false);
  const [completedNavigationSource, setCompletedNavigationSource] = useState<HTMLButtonElement | 'tab' | null>(null);
  useEffect(() => {
    if (topbarPopover && !pinned) setNav(false);
  }, [topbarPopover, pinned]);
  const [renaming, setRenaming] = useState<string | null>(null),
    [name, setName] = useState("");
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const [newProjectSource, setNewProjectSource] = useState<HTMLButtonElement | null>(null);
  const renameDialog = useRef<HTMLDialogElement>(null);
  function closeRename() {
    if (renameDialog.current?.open) {
      renameDialog.current.close();
      renameTrigger.current?.focus({ preventScroll: true });
    }
    setRenaming(null);
  }
  const [placing, setPlacingView] = useState(false),
    [editing, setEditing] = useState<string | null>(null),
    [bodyCard, setBodyCard] = useState<string | null>(null);
  const cardPlacement = useRef(0);
  function setPlacing(active: boolean) {
    cardPlacement.current++;
    setPlacingView(active);
  }
  const [mainView, setMainView] = useState<MainView>("board");
  const [recentMain, setRecentMain] = useState<'canvas' | 'board' | 'canvas-interaction'>('board');
  const workspaceAppearance = useAppearance(localSessionReady && workspaceAccess !== 'revoked', revokeWorkspaceView);
  const language = workspaceAppearance.value?.language ?? browserLanguage();
  const t = messages[language];
  const ui = researchText(language);
  const feedback = (detail: string) => researchError(detail, language);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = t.title;
  }, [language, t]);
  const tooltips = workspaceAppearance.value?.tooltips ?? true;
  const layout = useChatLayout(localSessionReady && workspaceAccess !== "revoked", !!bodyCard && mainView === "split");
  const mobileNavigation = nav && layout.viewport <= 520;
  // 在菜单的 window 捕获监听和按钮/表单的默认动作前保护输入法选字。
  useLayoutEffect(() => {
    let composing: EventTarget | null = null;
    const start = (event: CompositionEvent) => { composing = event.target; };
    const end = () => { composing = null; };
    const keydown = (event: KeyboardEvent) => {
      if ((event.key !== 'Enter' && event.key !== 'Escape') || !(event.target instanceof Element) ||
        (!event.isComposing && event.keyCode !== 229 && event.target !== composing) ||
        !event.target.closest('[data-project-navigation], .project-menu, .organize-dialog, .workspace-external-access, .workspace-project-dialog')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('compositionstart', start, true);
    window.addEventListener('compositionend', end, true);
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('compositionstart', start, true);
      window.removeEventListener('compositionend', end, true);
      window.removeEventListener('keydown', keydown, true);
    };
  }, []);
  const restoreNavigationFocus = useRef(false);
  function closeNavigation(returnFocus: boolean) {
    restoreNavigationFocus.current = returnFocus;
    setNav(false);
  }
  useLayoutEffect(() => {
    // 手机导航卸载并解除背景隔离后，Logo 才能接收焦点。
    if (nav || !restoreNavigationFocus.current) return;
    restoreNavigationFocus.current = false;
    if (document.activeElement === document.body) navigation.current?.focus({ preventScroll: true });
  }, [nav, focusProject]);
  useLayoutEffect(() => {
    if (!completedNavigationSource) return;
    setCompletedNavigationSource(null);
    // 等待页签交接时仍可打开导航、切换保持展开或缩到手机，按提交后的状态收起。
    if (completedNavigationSource === 'tab') {
      if (nav && (!pinned || mobileNavigation)) closeNavigation(true);
      return;
    }
    const row = completedNavigationSource;
    // 交接提交后，旧编辑器可能已卸载。尊重重新打开的导航和仍在使用的控件。
    if (!row.isConnected) return;
    if (pinned && !mobileNavigation) {
      if (document.activeElement === document.body) row.focus({ preventScroll: true });
      return;
    }
    closeNavigation(document.activeElement === document.body || !!row.closest('#project-navigation')?.contains(document.activeElement));
  }, [completedNavigationSource, nav, pinned, mobileNavigation]);
  const chatEntry = useRef<HTMLButtonElement>(null);
  const [chatEntryApproval, setChatEntryApproval] = useState<HTMLSpanElement | null>(null);
  const [chatOpened, setChatOpened] = useState(0);
  function closeChat() {
    finishAnswerReturn();
    layout.toggle();
    chatEntry.current?.focus({ preventScroll: true });
  }
  const mainWidth = layout.viewport - (layout.sidebar ? layout.width : 0);
  const narrowBoard = !layout.canSplit;
  // 无对话时，普通画布操作不覆盖收窄后阅读正文的默认行为。主动定位仍显示画布。
  const narrowView = recentMain === 'canvas-interaction' ? (layout.value.visible ? 'canvas' : 'board') : recentMain;
  // 只在退让时确定主视图，随后单独收放聊天不再改变它。
  useLayoutEffect(() => {
    if (narrowBoard && recentMain === 'canvas-interaction') setRecentMain(narrowView);
  }, [narrowBoard, recentMain, narrowView]);
  const visibleMainView = mainView === 'split' && narrowBoard ? narrowView : mainView;
  function revealCanvas() {
    setRecentMain('canvas');
    setMainView(view => view === 'split' ? view : 'canvas');
  }
  function changeMainView(view: MainView, keepSplit = false) {
    const epoch = ++editorEpoch.current;
    // 从写字板返回时，沿用刚打开的卡片引用。其他编辑或新选区仍会取消旧定位。
    if (!canvasVisible && view !== 'board' && canvasLocation?.target.kind === 'card' && canvasLocation.epoch === epoch - 1) {
      setCanvasLocation({ ...canvasLocation, epoch });
    }
    setRecentMain(view === 'canvas' ? 'canvas' : 'board');
    if (!keepSplit) setMainView(view);
  }
  function switchPrimary(view: 'board' | 'canvas') {
    layout.noteMain();
    changeMainView(view, mainView === 'split' && narrowBoard);
  }
  function interact(target: EventTarget) {
    layout.interact(target);
    if (mainView !== 'split' || !(target instanceof Element)) return;
    if (target.closest('.body-editor, [data-workspace-tools="board"]')) setRecentMain('board');
    else if (!narrowBoard && target.closest('.canvas, [data-workspace-tools="canvas"]')) setRecentMain('canvas-interaction');
  }
  const [canvasTools, setCanvasTools] = useState<HTMLDivElement | null>(null);
  const [boardTools, setBoardTools] = useState<HTMLDivElement | null>(null);
  const readingTrail = useBoardHistory(state?.cards ?? [], bodyCard);
  const [bodyOpened, setBodyOpened] = useState(0);
  const [searchSeed, setSearchSeed] = useState<SearchReading | null>(null), [bodySearchReading, setBodySearchReading] = useState<SearchReading | null>(null);
  const bodyBinding = useRef<{
    projectId: string;
    card: Card;
    removalActionId?: string;
    restoreDirection?: "undo" | "redo";
    wasDeleted?: boolean;
    retainedContent?: Card;
  } | null>(null);
  const awaitBodySelection = useRef(false);
  const [deletedBody, setDeletedBody] = useState<{
    projectId: string;
    card: Card;
    actionId?: string;
    canRestore: boolean;
    direction: "undo" | "redo";
  } | null>(null);
  const [draftView, setDraftView] = useState<Record<string, Draft>>({}),
    drafts = useRef<Record<string, Draft>>({});
  const unconfirmed = useRef<Draft | null>(null);
  const recovery = useRef<DraftRecovery | null>(null);
  const recoveryTask = useRef(0),
    editorEpoch = useRef(0);
  const [recoveries, setRecoveries] = useState<
    { key: string; value: Recovery }[]
  >([]);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [deletedRecovery, setDeletedRecovery] = useState<{
    projectId: string;
    cardId: string;
    actionId?: string;
    direction?: "undo" | "redo";
  } | null>(null);
  function persistDrafts() {
    try {
      recovery.current ??= new DraftRecovery();
      recovery.current.write(
        Object.values(drafts.current),
        closedDrafts.current,
        unconfirmed.current,
      );
      setRecoveryError(
        recovery.current.damaged
          ? "部分恢复记录损坏，原件已保留；其他草稿仍可恢复"
          : "",
      );
      return true;
    } catch {
      setRecoveryError(
        "恢复区写入失败，请保留当前页面并重试；未确认输入可能无法在重开后恢复",
      );
      return false;
    }
  }
  function scanRecovery() {
    try {
      recovery.current ??= new DraftRecovery();
      const entries = recovery.current.list();
      setRecoveries(entries);
      if (recovery.current.damaged)
        setRecoveryError("部分恢复记录损坏，原件已保留；其他草稿仍可恢复");
      return entries.some(
        (entry) => entry.value.projectId === authority.current?.project.id,
      );
    } catch {
      setRecoveryError("恢复区无法读取，原始草稿已保留");
      return false;
    }
  }
  async function restoreDraft(entry: { key: string; value: Recovery }) {
    if (historyBlocked || composition.current) return;
    const saved = entry.value;
    const task = ++recoveryTask.current;
    setRecoveryNotice("");
    const epoch = editorEpoch.current,
      inputGeneration = generation.current;
    const projectId = authority.current?.project.id;
    const boundCardId = bodyBinding.current?.card.id;
    // Authorization to recover is tied to this task and the editor state at
    // the click, including edits that have already received an ACK by readback.
    const stillCurrent = () => {
      if (task !== recoveryTask.current) return false;
      if (
        epoch === editorEpoch.current &&
        inputGeneration === generation.current &&
        authority.current?.project.id === projectId &&
        projectId === saved.projectId &&
        bodyBinding.current?.card.id === boundCardId &&
        !composition.current &&
        !historyLock.current &&
        !historyCommand.current &&
        !pendingAction.current
      )
        return true;
      setRecoveryNotice(
        "恢复检查期间内容或编辑对象已变化，原草稿仍保留，请重新选择恢复",
      );
      return false;
    };
    try {
      if (!(await flush()) || !stillCurrent()) return;
      const identity = await api.cardIdentity(saved.projectId, saved.cardId);
      if (!stillCurrent()) return;
      if (identity.availability === "not_found")
        throw new Error("草稿身份不属于此项目，原件已保留");
      const latest = await api.project(saved.projectId);
      if (!stillCurrent()) return;
      const card = latest.cards.find((c) => c.id === saved.cardId);
      if (!card) {
        const timeline = await api.history(saved.projectId);
        if (!stillCurrent()) return;
        const deletion = [...timeline.undo].reverse().find(a => deletesCard(a, saved.cardId));
        const target = deletion ?? timeline.redo.at(-1);
        const eligible = timeline.revision === latest.project.revision && target &&
          (deletion ? timeline.undo.at(-1)?.id === target.id : redoRestoresCard(target, saved.cardId));
        setDeletedRecovery({
          projectId: saved.projectId,
          cardId: saved.cardId,
          ...(eligible
            ? { actionId: target.id, direction: deletion ? "undo" as const : "redo" as const }
            : {}),
        });
        setRecoveryError("这张卡片已删除，恢复草稿已保留，不能自动复活");
        return;
      }
      if (authority.current?.project.id !== saved.projectId) return;
      updateState(latest);
      breakBodyGroup();
      for (const draft of [
        ...saved.closed,
        ...saved.drafts,
        ...(saved.pending ? [saved.pending] : []),
      ])
        generation.current = Math.max(generation.current, draft.generation);
      for (const draft of saved.drafts)
        drafts.current[draftKey(draft.projectId, draft.cardId, draft.field)] =
          draft;
      closedDrafts.current.push(...saved.closed);
      unconfirmed.current = saved.pending;
      // Transfer ownership only after the full journal is durable at its new key.
      if (!persistDrafts()) return;
      recovery.current!.remove(entry.key);
      scanRecovery();
      setDraftView({ ...drafts.current });
      readingTrail.open(boundCardId, card.id, false);
      awaitBodySelection.current = true;
      bodyBinding.current = { projectId: saved.projectId, card };
      setRecentMain("board");
      setMainView(view => view === "split" ? "split" : "board");
      setBodyCard(card.id);
      setDeletedBody(null);
      await flush();
    } catch (e) {
      if (stillCurrent()) fail(e);
    }
  }
  const closedDrafts = useRef<Draft[]>([]);
  const bodyGroup = useRef<{
    id: string;
    cardId: string;
    at: number;
    inputType: string;
    start: number;
    end: number;
    blockId?: string;
  } | null>(null);
  function breakBodyGroup() {
    // Focus changes must not split an unfinished IME unit into saved fragments.
    if (composition.current) return;
    const group = bodyGroup.current;
    if (group) {
      const draft = Object.values(drafts.current).find(
        (d) =>
          d.field === "body" &&
          d.cardId === group.cardId &&
          d.editGroup === group.id,
      );
      if (
        draft &&
        !draft.rejected &&
        draft.generation !== unconfirmed.current?.generation &&
        !closedDrafts.current.some((d) => d.generation === draft.generation)
      )
        closedDrafts.current.push(draft);
    }
    bodyGroup.current = null;
  }
  useEffect(() => {
    const beforeInput = (event: Event) => {
      if (
        !(event.target instanceof HTMLElement) ||
        event.target.id !== "card-body"
      )
        return;
      const input = event as InputEvent;
      if (
        !input.isComposing &&
        /^(format|insertFromPaste|insertFromDrop)/.test(input.inputType)
      )
        breakBodyGroup();
    };
    document.addEventListener("beforeinput", beforeInput, true);
    return () => document.removeEventListener("beforeinput", beforeInput, true);
  });
  const conflictRef = useRef<{ draft: Draft; remote: Card } | null>(null);
  const [conflict, setConflict] = useState<{
    draft: Draft;
    remote: Card;
  } | null>(null);
  const [status, setStatus] = useState<WorkspaceStatus>({ key: 'opening' }),
    [error, setError] = useState<string | Error>(""),
    [busy, setBusy] = useState(true);
  const [draftFailure, setDraftFailure] = useState<DraftSaveFailure | null>(null);
  const [savingDraft, setSavingDraft] = useState<CardSaveOwner | null>(null);
  const [savingBodyAction, setSavingBodyAction] = useState<CardSaveOwner | null>(null);
  const [previousProjectFeedback, setPreviousProjectFeedback] = useState<{ commandId: string; message: string } | null>(null);
  const [attachmentResult, setAttachmentResult] = useState<{
    projectId: string;
    outcome: "saved" | "rejected";
    message: string;
  } | null>(null);
  const [attachmentProjectSwitches, setAttachmentProjectSwitches] = useState(0);
  const pendingAction = useRef<{
    command: Command;
    onDone?: () => void;
    onSettled?: () => void;
    selectionIntent?: SelectionIntent;
    receipt?: Awaited<ReturnType<typeof api.execute>>;
    attachmentReadFailed?: true;
    cardCreationFailure?: string;
    rejected?: string;
    bodyFailure?: { message: string; owner: CardSaveOwner };
    options?: ActionOptions;
  } | null>(null);
  const preparingActions = useRef(0);
  const cardDeletion = useRef<ReturnType<typeof captureCardDeletion>>(null);
  const selectionDeletion = useRef<ReturnType<typeof captureSelectionDeletion>>(null);
  const previewPoseAcks = useRef(createDerivedPoseAcknowledgements(() => authority.current)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const maxTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const composition = useRef(false),
    compositionPrefixCutoff = useRef(0),
    generation = useRef(0),
    saving = useRef<Promise<boolean> | null>(null);
  const layoutBarrier = useRef<{ cutoff: number } | null>(null);
  const flow = useReactFlow();
  const canvasStore = useStoreApi();
  useLayoutEffect(() => {
    if (!addedCandidate) return;
    if (addedCandidate.projectId !== state?.project.id) {
      setAddedCandidate(undefined);
      return;
    }
    const card = state.cards.find(value => value.item.id === addedCandidate.itemId);
    if (!card) {
      setAddedCandidate(undefined);
      return;
    }
    const measured = dimensions[card.item.id];
    if (!measured) return;
    const { width, height, minZoom, domNode } = canvasStore.getState();
    if (!width || !height) return;
    const { x, y } = card.item.pose;
    const viewport = flow.getViewport();
    const inset = 24;
    const topbar = domNode?.closest('.workspace')?.querySelector<HTMLElement>('.topbar')?.offsetHeight ?? 0;
    const top = topbar + inset;
    const right = width - inset;
    const bottom = height - Math.min(96, (height - topbar) / 3);
    const zoom = Math.max(minZoom, Math.min(viewport.zoom, (right - inset) / measured.width,
      (bottom - top) / measured.height));
    const next = zoom === viewport.zoom
      ? { x: Math.max(inset - x * zoom, Math.min(viewport.x, right - (x + measured.width) * zoom)),
          y: Math.max(top - y * zoom, Math.min(viewport.y, bottom - (y + measured.height) * zoom)), zoom }
      : { x: (inset + right - measured.width * zoom) / 2 - x * zoom,
          y: Math.max(top, (top + bottom - measured.height * zoom) / 2) - y * zoom, zoom };
    if (next.x !== viewport.x || next.y !== viewport.y || next.zoom !== viewport.zoom) void flow.setViewport(next);
    setAddedCandidate(undefined);
  }, [addedCandidate, state, dimensions, canvasStore, flow]);
  const titleGroup = useRef<{ cardId: string; id: string; created?: boolean } | null>(null);
  const historyLock = useRef(false);
  // 非空文字几何变更和撤销记录同事务提交。在同版本历史读回前，回执只证明可以撤销。
  const [textUndo, setTextUndo] = useState<{ projectId: string; revision: number }>();
  const [historyStack, setHistoryStack] = useState<{ projectId: string; revision: number; undo: boolean; redo: boolean }>();
  function publishHistory(projectId: string, timeline: Awaited<ReturnType<typeof api.history>>) {
    setHistoryStack({ projectId, revision: timeline.revision, undo: !!timeline.undo.length, redo: !!timeline.redo.length });
  }
  const currentStack = historyStack?.projectId === state?.project.id && historyStack?.revision === state?.project.revision
    ? historyStack : undefined;
  // 刷新与增量同步已带回历史。首次进入、切换项目和只回读投影的写入另取同版本栈。
  useEffect(() => {
    const project = state?.project;
    if (!project || currentStack) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    async function readStack(id: string, revision: number) {
      try {
        const timeline = await api.history(id);
        if (!active || workspaceRevoked.current) return;
        if (timeline.revision === revision) publishHistory(id, timeline);
      } catch (error) {
        if (!active) return;
        if (error instanceof MappingError && ["UNAUTHORIZED", "PROJECT_FORBIDDEN", "UNTRUSTED_PRINCIPAL"].includes(error.code)) {
          revokeWorkspaceView();
        } else retry = setTimeout(() => void readStack(id, revision), 1000);
      }
    }
    void readStack(project.id, project.revision);
    return () => { active = false; clearTimeout(retry); };
  }, [state?.project.id, state?.project.revision, currentStack]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyNotice, setHistoryNotice] = useState<{ action: 'history.undo' | 'history.redo'; title: string; systemTitle: boolean }>();
  const [unavailableActionId, setUnavailableActionId] = useState<string>();
  useEffect(() => {
    if (!historyNotice) return;
    const dismiss = () => setHistoryNotice(undefined);
    const timer = window.setTimeout(dismiss, 3000);
    window.addEventListener('resize', dismiss);
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', dismiss, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', dismiss, true);
    };
  }, [historyNotice]);
  const historyCommand = useRef<Extract<
    Command,
    { type: "history.undo" | "history.redo" }
  > | null>(null);
  const historyActionId = useRef<string | null>(null);
  const connectorLabelHistory = useRef<{ projectId: string; id: string; versionId: string } | null>(null);
  const [connectorLabelHistoryBusy, setConnectorLabelHistoryBusy] = useState(false);
  const connectorPending = useRef<() => boolean>(() => false);
  const [groupGeometryLocked, setGroupGeometryLocked] = useState(false);
  const historyBlocked = historyBusy || !!historyCommand.current || connectorPending.current() || groupGeometryLocked;
  async function travel(
    direction: "undo" | "redo" | "retry",
    restoreActionId?: string,
    keepConnectorLabel = false,
  ) {
    const ownerProjectId = authority.current?.project.id;
    if (
      !ownerProjectId || connectorPending.current() || imageGeometry.hasPending(ownerProjectId) || imageInput.hasPending(ownerProjectId) ||
      historyLock.current ||
      composition.current ||
      busy ||
      pendingAction.current || strokeDraw.hasPending() ||
      // Unknown results can only resume through the explicit retry action.
      (historyCommand.current ? direction !== "retry" : direction === "retry")
    )
      return;
    if (!(await shapeMove.flush()) ||
      (!connectorLabelHistory.current && !(await (keepConnectorLabel ? connectorLabel.flush() : connectorLabel.finish()))) ||
      !(await shapeText.finish()) || !(await texts.finish())) return;
    if (authority.current?.project.id !== ownerProjectId || connectorPending.current() || imageGeometry.hasPending(ownerProjectId) || imageInput.hasPending(ownerProjectId) ||
      historyLock.current || composition.current || pendingAction.current || strokeDraw.hasPending() ||
      (historyCommand.current ? direction !== "retry" : direction === "retry")) return;
    if (keepConnectorLabel && !connectorLabelHistory.current) {
      const editingLabel = connectorLabel.currentSession();
      if (!editingLabel || editingLabel.projectId !== ownerProjectId) return;
      connectorLabelHistory.current = { projectId: ownerProjectId, id: editingLabel.value.id, versionId: editingLabel.value.versionId };
    }
    editorEpoch.current++;
    historyLock.current = true;
    setHistoryBusy(true);
    try {
      breakBodyGroup();
      const excluded = restoreActionId ? (deletedBody?.actionId === restoreActionId ? deletedBody.card.id : deletedRecovery?.actionId === restoreActionId ? deletedRecovery.cardId : undefined) : undefined;
      if (
        !(await appearance.flush()) ||
        !(await cardLayout.flush()) ||
        !(await pose.flush()) ||
        !(await flush(Infinity, false, excluded))
      )
        return;
      setEditing(null);
      titleGroup.current = null;
      const projectId = authority.current?.project.id;
      if (!projectId) return;
      if (!historyCommand.current && direction !== "retry") {
        const timeline = await api.history(projectId);
        const target = (
          direction === "undo" ? timeline.undo : timeline.redo
        ).at(-1);
        if (restoreActionId && target?.id !== restoreActionId) {
          setDeletedBody((previous) =>
            previous ? { ...previous, canRestore: false } : previous,
          );
          setUnavailableActionId(restoreActionId);
          return;
        }
        historyActionId.current = target?.id ?? null;
        // The same revision checked by execute binds this request to the exact
        // action inspected above. A racing write rejects the whole travel.
        historyCommand.current = {
          commandId: crypto.randomUUID(),
          projectId,
          type: direction === "undo" ? "history.undo" : "history.redo",
          expected: timeline.revision,
          payload: restoreActionId ? { actionId: restoreActionId } : {},
        };
      }
      const command = historyCommand.current;
      if (!command) return;
      const beforeTravel = authority.current;
      const receipt = await api.execute(command);
      const binding = bodyBinding.current;
      if (
        binding?.projectId === projectId &&
        receipt.deletedIds?.includes(binding.card.id) &&
        historyActionId.current
      )
        { binding.removalActionId = historyActionId.current; binding.restoreDirection = command.type === "history.undo" ? "redo" : "undo"; }
      await refresh(projectId);
      const labelOwner = connectorLabelHistory.current;
      if (labelOwner?.projectId === projectId) {
        const value = authority.current?.connectors?.find(line => line.id === labelOwner.id) ?? null;
        const expected = receipt.connectorVersions?.[labelOwner.id] ?? labelOwner.versionId;
        connectorLabel.acceptHistory(value, receipt.deletedIds?.includes(labelOwner.id) ? value !== null : value?.versionId !== expected);
      }
      historyCommand.current = null;
      historyActionId.current = null;
      const target = receipt.historyTarget;
      const removal = target?.label === 'canvas.cut' || target?.label === 'canvas.delete-selection';
      const useBefore = (command.type === 'history.undo') !== removal;
      const snapshot = useBefore ? beforeTravel : authority.current;
      const exact = snapshot?.project.id === projectId && snapshot.project.revision === (useBefore ? command.expected : receipt.revision);
      setUnavailableActionId(undefined);
      setHistoryNotice({ action: command.type, title: target?.title ?? '',
        systemTitle: isSystemHistoryTitle(target, exact ? snapshot : null) });
      const retained = !!unconfirmed.current || closedDrafts.current.length > 0 || Object.keys(drafts.current).length > 0;
      setStatus(retained ? { key: 'failed' } : savedLocally);
      setError(retained ? "原卡草稿仍未确认，请重试原请求或明确处理版本冲突" : "");
    } catch (e) {
      if (
        e instanceof MappingError &&
        ["VERSION_CONFLICT", "HISTORY_EMPTY", "HISTORY_TARGET_CHANGED"].includes(e.code)
      ) {
        const projectId = historyCommand.current?.projectId;
        historyCommand.current = null;
        historyActionId.current = null;
        setDeletedBody((previous) =>
          previous ? { ...previous, canRestore: false } : previous,
        );
        if (projectId) {
          try {
            await refresh(projectId);
          } catch {
            /* Keep the bound panel; recovery remains unconfirmed. */
          }
        }
      }
      fail(e);
    } finally {
      historyLock.current = false;
      setHistoryBusy(false);
      if (!historyCommand.current) connectorLabelHistory.current = null;
      setConnectorLabelHistoryBusy(!!connectorLabelHistory.current && !!historyCommand.current);
    }
  }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        !["z", "y"].includes(event.key.toLowerCase())
      )
        return;
      if (event.isComposing || event.keyCode === 229 || composition.current)
        return;
      const target = event.target as HTMLElement;
      if (!layout.mainVisible || videoViewing?.display.full || workspaceModalOpen() || target.closest(
        ".agent-chat, [data-chat-layout-control], .link-popover, dialog.card-reference-dialog, dialog.project-search, dialog.shape-appearance-dialog, dialog.organize-dialog, dialog.attachment-copy-dialog",
      )) return;
      // 导入和改名是模态表单：打开期间画布动作历史一律不动。
      // 这里直接返回、不 preventDefault，名称输入框的原生撤销照常生效。
      if (importDialogOpen() || renameDialog.current?.open) return;
      // Text inputs and title rounds own native text undo; non-text controls
      // such as the appearance checkbox use the project's action history.
      const input = target.closest("input");
      if (
        (input &&
          ["text", "search", "email", "url", "tel", "password", "number"].includes(
            input.type,
          )) ||
        target.closest(".card-title, .shape-text-input, .connector-label-input, [contenteditable=true]")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void travel(
        event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo",
      ).finally(() => {
        // History temporarily disables non-text inputs. Restore only the
        // surviving control, without stealing focus after a selection change.
        requestAnimationFrame(() => {
          if (
            input?.isConnected &&
            !input.disabled &&
            document.activeElement === document.body
          )
            input.focus();
        });
      });
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });
  const updateState = (
    value: ProjectState,
    timeline?: Awaited<ReturnType<typeof api.history>>,
  ) => {
    if (workspaceRevoked.current) return;
    const current = authority.current;
    // Concurrent action/save readbacks may arrive out of order. Never replace
    // an acknowledged project revision with an older snapshot.
    if (
      current?.project.id === value.project.id &&
      value.project.revision < current.project.revision
    )
      return;
    const binding = bodyBinding.current;
    if (binding?.projectId === value.project.id) {
      const card = value.cards.find((c) => c.id === binding.card.id);
      if (card) {
        binding.card = card;
        binding.wasDeleted = false;
        delete binding.retainedContent;
        delete binding.removalActionId;
        delete binding.restoreDirection;
        setDeletedBody(null);
      } else {
        if (!binding.retainedContent) {
          // The readonly panel retains what the user was seeing at deletion,
          // independently from ACK retirement of the original save request.
          // This is a local projection, never a new authoritative Body version.
          const retained = structuredClone(binding.card);
          const input = [unconfirmed.current, ...closedDrafts.current, ...Object.values(drafts.current)]
            .filter((draft): draft is Draft => !!draft && draft.projectId === binding.projectId && draft.cardId === binding.card.id)
            .sort((a, b) => b.generation - a.generation);
          const title = input.find(draft => draft.field === "title");
          const body = input.find(draft => draft.field === "body");
          if (title) retained.title = title.value;
          if (body) retained.body.blocks = structuredClone(body.blocks ?? [{ ...retained.body.blocks[0]!, text: body.value }]);
          binding.retainedContent = retained;
        }
        // Filtering a deleted item out of a multi-selection is a system
        // cleanup, not an explicit selection of the surviving single card.
        if (!binding.wasDeleted) awaitBodySelection.current = true;
        binding.wasDeleted = true;
        const deletion = timeline && [...timeline.undo].reverse().find(a => deletesCard(a, binding.card.id));
        const removed = deletion ?? timeline?.redo.at(-1);
        if (
          !binding.removalActionId &&
          timeline?.revision === value.project.revision &&
          removed && (deletion || redoRestoresCard(removed, binding.card.id))
        )
          { binding.removalActionId = removed.id; binding.restoreDirection = deletion ? "undo" : "redo"; }
        if (composition.current) compose(false);
        setEditing(previous => previous === binding.card.id ? null : previous);
        setDeletedBody({
          projectId: binding.projectId,
          card: binding.retainedContent,
          ...(binding.removalActionId
            ? { actionId: binding.removalActionId }
            : {}),
          canRestore:
            !!binding.removalActionId &&
            timeline?.revision === value.project.revision &&
            (binding.restoreDirection === "undo" ? timeline?.undo : timeline?.redo)?.at(-1)?.id === binding.removalActionId,
          direction: binding.restoreDirection ?? "redo",
        });
      }
    }
    if (current?.project.id !== value.project.id) {
      setHistoryNotice(undefined);
      setUnavailableActionId(undefined);
      setTextUndo(undefined);
      setExternalAccessProjectId(undefined);
      setSwitchError(undefined);
    }
    authority.current = value;
    if (current && current.project.id !== value.project.id) {
      // 只清除旧项目还没提交的连线手势，保留已发送的命令和新项目焦点。
      if (connectorEdit.hasGesture()) connectorEdit.cancel({ restoreFocus: false });
      if (connectorCreate.hasGesture()) connectorCreate.deactivate();
    }
    setSelectedConnectors(previous => current?.project.id === value.project.id ? previous.filter(id => value.connectors?.some(line => line.id === id)) : []);
    const intent = pendingAction.current?.selectionIntent;
    const ownsSelection = intent?.projectId === value.project.id && intent.generation === canvasSelection.generation();
    canvasSelection.reconcile(value, current?.project.id === value.project.id);
    if (ownsSelection) intent.generation = canvasSelection.generation();
    if (timeline) publishHistory(value.project.id, timeline);
    setState(value);
  };
  const [strokeJournal] = useState(() => new StrokeCreateRecovery());
  const [strokeRecoveries, setStrokeRecoveries] = useState<ReturnType<StrokeCreateRecovery["list"]>>([]);
  const [strokeRecoveryError, setStrokeRecoveryError] = useState("");
  const strokeRecoveryRunning = useRef(false);
  function scanStrokeRecoveries() {
    try { setStrokeRecoveries(strokeJournal.list()); setStrokeRecoveryError(""); }
    catch { setStrokeRecoveryError("未确认笔迹恢复区无法读取，原始记录仍保留"); }
  }
  useEffect(() => { if (state?.project.id) scanStrokeRecoveries(); }, [state?.project.id]);
  const [shapeJournal] = useState(() => new ShapeAppearanceRecovery());
  const shapeRecoveryRunning = useRef(false);
  const [shapeRecoveries, setShapeRecoveries] = useState<ReturnType<ShapeAppearanceRecovery["list"]>>([]);
  const [shapeRecoveryError, setShapeRecoveryError] = useState("");
  const [shapeAppearance, setShapeAppearance] = useState<ShapeAppearanceBinding | null>(null);
  const shapeAppearanceOwner = useRef<ShapeAppearanceBinding | null>(null);
  useEffect(() => {
    if (!state?.project.id) return;
    try {
      setShapeRecoveries(shapeJournal.list());
      setShapeRecoveryError(shapeJournal.damaged ? "部分形状外观恢复记录损坏，原件已保留" : "");
    } catch { setShapeRecoveryError("形状外观恢复区无法读取，原始草稿已保留"); }
  }, [state?.project.id, shapeAppearance]);
  const shapeText = useShapeTextSave(value => {
    if (authority.current?.project.id === value.project.id) updateState(value);
  });
  const connectorLabel = useConnectorLabelEdit(value => {
    if (authority.current?.project.id === value.project.id) updateState(value);
  }, () => authority.current);
  async function travelConnectorLabel(direction: 'undo' | 'redo') {
    if (connectorLabelHistoryBusy || !connectorLabel.currentSession() || connectorLabel.isComposing()) return;
    setConnectorLabelHistoryBusy(true);
    try { await travel(direction, undefined, true); }
    finally { setConnectorLabelHistoryBusy(!!connectorLabelHistory.current && !!historyCommand.current); }
  }
  const connectorLabelOrigin = useRef<{ projectId: string; id: string; element: HTMLElement | SVGElement } | null>(null);
  async function finishConnectorLabel() {
    const session = connectorLabel.currentSession(), origin = connectorLabelOrigin.current;
    const focused = document.activeElement, epoch = editorEpoch.current;
    if (!session || !(await connectorLabel.finish())) return;
    requestAnimationFrame(() => {
      if (authority.current?.project.id !== session.projectId || editorEpoch.current !== epoch || connectorLabel.currentSession() ||
        document.activeElement !== focused && document.activeElement !== document.body) return;
      if (origin?.projectId === session.projectId && origin.id === session.value.id && origin.element.isConnected) origin.element.focus();
      else document.querySelector<SVGSVGElement>(`.canvas-connector[data-connector-id="${CSS.escape(session.value.id)}"]`)?.focus();
    });
  }
  async function beginConnectorLabel(id: string, origin: HTMLElement | SVGElement) {
    if (busy || historyBlocked || composition.current || pendingAction.current || connectorEdit.hasPending() || connectorCreate.hasPending()) return;
    const projectId = authority.current?.project.id, epoch = editorEpoch.current;
    if (!(await connectorLabel.finish()) || !(await shapeMove.flush()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
    const current = authority.current, value = current?.connectors?.find(line => line.id === id);
    if (!current || !value || current.project.id !== projectId || editorEpoch.current !== epoch) return;
    connectorLabelOrigin.current = { projectId: current.project.id, id, element: origin };
    setSelection([]); setSelectedConnector(id); connectorLabel.begin(current.project.id, value);
  }
  async function recoverConnectorLabel(key: string, targetId: string) {
    const projectId = authority.current?.project.id;
    if (!projectId || busy || historyBlocked || composition.current || pendingAction.current ||
      shapeAppearanceOwner.current || shapeRecoveryRunning.current || connectorCreate.hasPending() || connectorEdit.hasPending()) return;
    const record = connectorLabel.recoveries.find(record => record.key === key && record.value.session.projectId === projectId && record.value.session.value.id === targetId);
    if (!record) return;
    const epoch = ++editorEpoch.current;
    const stillCurrent = () => authority.current?.project.id === projectId && editorEpoch.current === epoch &&
      !historyLock.current && !historyCommand.current && !pendingAction.current && !composition.current && !connectorLabel.isComposing() &&
      !shapeAppearanceOwner.current && !shapeRecoveryRunning.current && !connectorCreate.hasPending() && !connectorEdit.hasPending();
    try {
      for (const finish of [shapeMove.flush, connectorLabel.finish, shapeText.finish, texts.finish, appearance.flush, cardLayout.flush, pose.flush, flush]) {
        if (!stillCurrent() || !(await finish()) || !stillCurrent()) return;
      }
      const latest = await api.project(projectId);
      if (!stillCurrent() || connectorLabel.currentSession() || shapeText.currentSession()) return;
      updateState(latest); // Refresh comparison only; recovery keeps its original request and expected version.
      if (connectorLabel.restore(key, targetId)) { connectorLabelOrigin.current = null; setSelection([]); setSelectedConnector(targetId); }
    } catch (failure) { fail(failure); }
  }
  async function recoverCanvasText(key: string, kind: 'draft' | 'conflict' | 'create' | 'format') {
    const projectId = authority.current?.project.id;
    if (!projectId || busy || historyBlocked || composition.current || pendingAction.current ||
      shapeAppearanceOwner.current || shapeRecoveryRunning.current || connectorCreate.hasPending() || connectorEdit.hasPending()) return;
    const found = kind === 'draft' ? texts.recoveries.some(record => record.key === key && record.value.session.projectId === projectId)
      : kind === 'conflict' ? texts.conflictRecoveries.some(record => record.key === key && record.value.projectId === projectId)
        : kind === 'create' ? texts.createRecoveries.some(record => record.key === key && record.command.projectId === projectId)
          : texts.formatRecoveries.some(record => record.key === key && record.projectId === projectId);
    if (!found) return;
    const epoch = ++editorEpoch.current;
    const stillCurrent = () => authority.current?.project.id === projectId && editorEpoch.current === epoch &&
      !historyLock.current && !historyCommand.current && !pendingAction.current && !composition.current && !connectorLabel.isComposing() &&
      !shapeAppearanceOwner.current && !shapeRecoveryRunning.current && !connectorCreate.hasPending() && !connectorEdit.hasPending();
    try {
      for (const finish of [shapeMove.flush, connectorLabel.finish, shapeText.finish, texts.finish, appearance.flush, cardLayout.flush, pose.flush, flush]) {
        if (!stillCurrent() || !(await finish()) || !stillCurrent()) return;
      }
      const latest = await api.project(projectId);
      if (!stillCurrent() || connectorLabel.currentSession() || shapeText.currentSession()) return;
      updateState(latest); // Authorization and display only; each recovery retains its original command.
      if (kind === 'draft') await texts.recover(key);
      else if (kind === 'conflict') texts.recoverConflict(key);
      else if (kind === 'create') await texts.recoverCreate(key);
      else texts.recoverFormat(key);
    } catch (failure) { fail(failure); }
  }
  async function afterConnectorLabel(value: Connector, perform: (prepared: Connector) => void) {
    const projectId = authority.current?.project.id, own = connectorLabel.currentSession();
    if (!projectId) return;
    if (!(await connectorLabel.finish()) || authority.current?.project.id !== projectId) return;
    if (own && own.projectId === projectId && own.value.id === value.id) {
      const acknowledged = connectorLabel.confirmed();
      if (!acknowledged || acknowledged.projectId !== projectId || acknowledged.value.id !== value.id) return;
      perform(acknowledged.value);
    } else perform(value);
  }
  async function leaveConnectorLabel(itemId: string | null, lineId: string | null, extend: boolean) {
    if (connectorLabelHistoryBusy) return;
    const projectId = authority.current?.project.id, epoch = ++editorEpoch.current;
    const generation = canvasSelection.generation();
    if (!(await connectorLabel.finish()) || authority.current?.project.id !== projectId || epoch !== editorEpoch.current ||
      canvasSelection.generation() !== generation) return;
    if (lineId && authority.current?.connectors?.some(line => line.id === lineId)) {
      setFrameSelection(null);
      if (!extend) setSelection([]);
      setSelectedConnectors(previous => extend ? previous.includes(lineId) ? previous.filter(id => id !== lineId) : [...previous, lineId] : [lineId]); return;
    }
    if (!itemId) { marqueeSelection.retire(); if (extend) return; }
    clearConnectorSelection(extend); setEditing(null); titleGroup.current = null; awaitBodySelection.current = false;
    if (itemId && authority.current?.groups?.some(group => group.memberItemIds.includes(itemId))) canvasSelection.choose(itemId, extend);
    else setSelection(previous => itemId ? extend ? [...new Set([...previous, itemId])] : [itemId] : extend ? previous : []);
  }
  const [shapeTextRecoveries, setShapeTextRecoveries] = useState<ReturnType<typeof shapeText.journal.list>>([]);
  const [shapeTextRecoveryError, setShapeTextRecoveryError] = useState("");
  useEffect(() => {
    if (!state?.project.id) return;
    try {
      setShapeTextRecoveries(shapeText.journal.list());
      setShapeTextRecoveryError(shapeText.journal.damaged ? "部分形状文字恢复记录损坏，原件已保留" : "");
    } catch { setShapeTextRecoveryError("形状文字恢复区无法读取，原始草稿已保留"); }
  }, [state?.project.id, shapeText.session?.value.id]);
  const refresh = async (id: string, selectionIntent?: SelectionIntent, beforePublish?: () => void) => {
    const capturedProject = authority.current?.project.id;
    const value = await api.project(id);
    const timeline = await api.history(id);
    beforePublish?.();
    if (capturedProject === id && authority.current?.project.id === id) {
      const ownsSelection = selectionIntent?.projectId === id && selectionIntent.generation === canvasSelection.generation();
      updateState(value, timeline);
      if (ownsSelection) selectionIntent.generation = canvasSelection.generation();
      const all = await api.projects();
      if (authority.current?.project.id === id) publishProjects(all);
    }
    return value;
  };
  function hideGuide() {
    const dialog = guideDialog.current;
    const wasOpen = dialog?.open;
    dialog?.close();
    const focus = document.activeElement;
    if (focus?.closest('.workspace-guide-invitation, .project-nav [data-workspace-guide]') ||
      (wasOpen && focus === document.body)) {
      navigation.current?.focus({ preventScroll: true });
    }
    setGuideAccess('denied');
  }
  function revokeWorkspaceView() {
    workspaceRevoked.current = true;
    // 同步监听可能早于导航打开，撤权时以当前挂载的模态为准。
    if (document.querySelector('#project-navigation[aria-modal="true"]')) closeNavigation(true);
    persistDrafts();
    authority.current = null;
    setTextUndo(undefined);
    const focused = document.activeElement;
    const rename = renameDialog.current;
    const guide = guideDialog.current;
    const settings = settingsDialog.current;
    const projectDialog = externalAccessDialog.current ?? selectionShareDialog.current ??
      document.querySelector<HTMLDialogElement>('dialog.organize-dialog[open]');
    // Project actions disappear and workspace controls become disabled on revocation.
    const focusInRevokedAction = focused?.closest('[data-project-action], [data-workspace-required]') ||
      // 下载按钮在请求期间禁用，浏览器可能已把焦点退回 body。
      (focused === document.body && document.querySelector('.export-popover:not([hidden]) [data-project-action][aria-busy="true"]:not([hidden])')) ||
      (projectDialog?.open && (projectDialog.contains(focused) || focused === document.body));
    const focusInRename = rename?.open && (rename.contains(focused) || focused === document.body);
    const focusInGuide = guide?.open && (guide.contains(focused) || focused === document.body);
    const focusInSettings = settings?.open && (settings.contains(focused) || focused === document.body);
    rename?.close();
    projectDialog?.close();
    settings?.close();
    setSettingsSource(null);
    hideGuide();
    setWorkspaceAccess('revoked');
    setExternalAccessProjectId(undefined);
    setOrganizing(null);
    setRenaming(null);
    setName('');
    if (focusInRevokedAction) {
      setTopbarPopover(null);
      renameTrigger.current?.focus({ preventScroll: true });
    } else if (focusInRename || focusInGuide || focusInSettings || projectTabs.current?.contains(focused) ||
      focused?.closest('.workspace-empty, .project-nav-list, [data-language], .language-options, [data-workspace-settings], [data-workspace-backup]')) navigation.current?.focus({ preventScroll: true });
    setState(null);
    setProjects([]);
    setSyncNotice('revoked');
  }
  useEffect(() => {
    const id = state?.project.id;
    if (!id) return;
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    const synchronize = async () => {
      if (!active || running) return;
      const captured = authority.current;
      if (!captured || captured.project.id !== id) return;
      const inputGeneration = generation.current;
      const inputEpoch = editorEpoch.current;
      const stillCurrent = () =>
        active &&
        authority.current === captured &&
        generation.current === inputGeneration &&
        editorEpoch.current === inputEpoch;
      running = true;
      clearTimeout(timer);
      try {
        const latest = await api.synchronize(captured);
        if (!stillCurrent()) return;
        if (latest !== captured) {
          const timeline = await api.history(id);
          if (!stillCurrent()) return;
          const all = await api.projects();
          if (!stillCurrent()) return;
          updateState(latest, timeline);
          publishProjects(all);
        }
        if (active) setSyncNotice("");
      } catch (error) {
        if (!active || authority.current?.project.id !== id) return;
        if (
          error instanceof MappingError &&
          ["UNAUTHORIZED", "PROJECT_FORBIDDEN", "UNTRUSTED_PRINCIPAL"].includes(
            error.code,
          )
        ) {
          revokeWorkspaceView();
        } else setSyncNotice('syncLost');
      } finally {
        running = false;
        if (active) timer = setTimeout(() => void synchronize(), 1000);
      }
    };
    const resume = () => void synchronize();
    timer = setTimeout(resume, 1000);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
    };
  }, [state?.project.id]);
  const pose = usePoseSave(refresh,
    (command, receipt) => { cardDeletion.current?.acknowledge(command, receipt); selectionDeletion.current?.acknowledge(command, receipt); },
    () => authority.current, previewPoseAcks);
  const cardLayout = useCardLayoutSave((id, beforePublish) => refresh(id, undefined, beforePublish), () => authority.current,
    (command, receipt) => { cardDeletion.current?.acknowledge(command, receipt); selectionDeletion.current?.acknowledge(command, receipt); });
  const appearance = useAppearanceSave(
    () => authority.current,
    refresh,
    async () => {
      breakBodyGroup();
      return await connectorLabel.finish() && await shapeText.finish() && await flush();
    },
    (command, receipt) => { previewPoseAcks.record(command, receipt); cardDeletion.current?.acknowledge(command, receipt); selectionDeletion.current?.acknowledge(command, receipt); },
  );
  const imageGeometry = useImageGeometry(() => authority.current,
    (command, done, prepare) => action(command, done, prepare ? { beforeSubmit: prepare } : {}), refresh,
    () => historyLock.current || !!historyCommand.current, previewPoseAcks);
  const shapeMove = useShapeMove(() => authority.current, value => {
    if (authority.current?.project.id === value.project.id) updateState(value);
  }, async () => await connectorLabel.finish() && await shapeText.finish() && await texts.finish() && await appearance.flush() &&
    await cardLayout.flush() && await pose.flush() && await flush(),
    (command, receipt) => selectionDeletion.current?.acknowledge(command, receipt), previewPoseAcks);
  const [styleTool, setStyleTool] = useState<StyleTool>('connector');
  const preferences = workspaceAppearance.value;
  const snap = preferences?.alignmentSnap ?? true;
  const canvasDots = preferences?.canvasDots ?? true;
  const toolLock = preferences?.toolLock ?? false;
  const lockAtCompletion = useRef(toolLock);
  lockAtCompletion.current = toolLock;
  const stylesUnavailable = !preferences && workspaceAppearance.issue !== 'denied';
  const recentStyles = creationStyles(preferences ?? {}, false);
  const strokeDraw = useStrokeDraw({
    styles: recentStyles,
    projectId: () => authority.current?.project.id,
    blocked: () => stylesUnavailable || busy || historyBlocked || composition.current || !!pendingAction.current ||
      shapeMove.hasPending() || !!shapeText.session || texts.hasPending() || appearance.hasPending() ||
      cardLayout.hasPending() || pose.hasPending(),
    point: client => flow.screenToFlowPosition(client), commit: action,
  });
  const currentBody = bodyCard ? state?.cards.find(card => card.id === bodyCard) : undefined;
  const panelCard = currentBody ?? (deletedBody && deletedBody.projectId === state?.project.id && deletedBody.card.id === bodyCard
    ? deletedBody.card : undefined);
  const canvasVisible = layout.mainVisible && (!panelCard || visibleMainView === "canvas" || (visibleMainView === "split" && !narrowBoard));
  const focusExit = useRef<HTMLButtonElement>(null);
  const focusAvailable = canvasVisible && workspaceAccess === 'ready' ? state?.project.id : undefined;
  const canvasWheel = useCanvasWheel(canvasStore, preferences?.inputDevice);
  const edgeScroll = useCanvasEdgeScroll(canvasStore, preferences?.edgeAutoScroll === false || mobileNavigation ? undefined : focusAvailable);
  const focusMode = !!focusAvailable && focusProject === focusAvailable;
  useLayoutEffect(() => {
    if (!focusMode) setFocusProject(undefined);
    // 导航卸载后再交接焦点。鼠标切换时保留画布上仍在输入的编辑器。
    else if (document.activeElement === document.body || document.activeElement === navigation.current) focusExit.current?.focus({ preventScroll: true });
  }, [focusMode]);
  const connectorTargets = useConnectorTargets(state, canvasVisible && !exportVisual, client => flow.screenToFlowPosition(client, { snapToGrid: false }), ui, mobileNavigation);
  const marqueeSelection = useCanvasMarquee(canvasStore, state, canvasSelection, {
    targets: connectorTargets.values, fullCardSelection: preferences?.fullCardSelection ?? true,
    connectors: selectedConnectors, frames: selectedFrameIds,
    apply(connectors, frames) {
      setSelectedConnectors(connectors);
      setFrameSelection(state && frames.length
        ? { projectId: state.project.id, ids: frames, generation: canvasSelection.generation() } : null);
    },
  });
  const drawnEndpoint = exportEndpoints && exportEndpoints.snapshot === state?.snapshot ? exportEndpoints.resolve : connectorTargets.resolve;
  function connectorCreationBlocked() {
    return busy || historyBusy || !!historyCommand.current || composition.current || !!pendingAction.current || strokeDraw.hasPending() ||
      shapeMove.hasPending() || !!shapeText.session || texts.hasPending() || appearance.hasPending() || cardLayout.hasPending() || pose.hasPending();
  }
  const connectorCreate = useConnectorCreate({
    trackEdge: edgeScroll.track,
    defaults: recentStyles.connector,
    toolLock,
    current: () => authority.current,
    blocked: () => stylesUnavailable || connectorCreationBlocked() || connectorEdit.hasPending(),
    prepare: async projectId => {
      const epoch = ++editorEpoch.current;
      if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) ||
        !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return false;
      if (authority.current?.project.id !== projectId || editorEpoch.current !== epoch) return false;
      setStyleTool('connector');
      strokeDraw.setMode(null); setSelection([]); setSelectedConnector(null); setPlacing(false); setShapePreset(null); texts.setPlacing(false); setPanTool(false); setFrameTool(false);
      return true;
    },
    point: client => flow.screenToFlowPosition(client, { snapToGrid: false }),
    center: () => {
      const element = document.querySelector('.canvas .react-flow');
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return flow.screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, { snapToGrid: false });
    },
    origin: connectorTargets.origin,
    execute: command => api.execute(command), read: projectId => api.project(projectId),
    publish: (value, id) => {
      if (authority.current?.project.id !== value.project.id) return;
      updateState(value); setSelection([]); setSelectedConnector(value.connectors?.some(line => line.id === id) ? id : null);
      setStatus(savedLocally); setError('');
    },
  });
  connectorPending.current = connectorCreate.hasPending;
  const connectorEdit = useConnectorEdit({
    trackEdge: edgeScroll.track,
    current: () => authority.current,
    blocked: () => busy || historyBlocked || composition.current || !!pendingAction.current || connectorCreate.hasPending() || strokeDraw.hasPending(),
    point: client => flow.screenToFlowPosition(client, { snapToGrid: false }), origin: connectorTargets.origin,
    resolve: connectorTargets.resolve,
    commit: async (command, done) => {
      let submitted = false, confirmed = false;
      try { confirmed = (await action(command, done, { beforeSubmit: () => { submitted = true; return true; } })) === true; }
      catch (error) { fail(error); }
      return { submitted, confirmed };
    },
  });
  function clearConnectorSelection(keepSelected = false) {
    connectorEdit.cancel({ restoreFocus: false });
    if (!keepSelected) setSelectedConnector(null);
  }
  function chooseFrame(id: string | null, extend = false) {
    if (id === null) { setFrameSelection(null); return; }
    const projectId = authority.current?.project.id;
    if (!projectId || selectedFrameId === id) return;
    if (!extend || !selectedFrameIds.includes(id)) editorEpoch.current++;
    if (!extend) { canvasSelection.set({ targets: [], enteredGroupId: null }); clearConnectorSelection(); }
    setFrameSelection({ projectId, ids: extend ? [...new Set([...selectedFrameIds, id])] : [id], generation: canvasSelection.generation() });
  }
  async function reverseConnectors() {
    const current = authority.current;
    if (!current || busy || historyBlocked || composition.current || pendingAction.current || connectorEdit.hasPending()) return;
    const lines = (current.connectors ?? []).filter(line => selectedConnectors.includes(line.id));
    if (!lines.length) return;
    const own = connectorLabel.currentSession();
    if (!(await connectorLabel.finish()) || authority.current?.project.id !== current.project.id) return;
    const acknowledged = connectorLabel.confirmed();
    const prepared = lines.map(line => own?.projectId === current.project.id && own.value.id === line.id && acknowledged?.value.id === line.id ? acknowledged.value : line);
    void action({ commandId: crypto.randomUUID(), projectId: current.project.id, type: 'connector.reverse',
      expected: Object.fromEntries(prepared.map(line => [line.id, line.versionId])), payload: { ids: prepared.map(line => line.id) } });
  }
  function chooseSelectionTool() {
    if (strokeDraw.hasPending() || connectorCreate.hasPending()) return false;
    editorEpoch.current++;
    setAnnotationPick(null);
    connectorEdit.cancel();
    connectorCreate.deactivate();
    strokeDraw.setMode(null);
    setPlacing(false);
    setShapePreset(null);
    texts.setPlacing(false);
    setPanTool(false);
    setFrameTool(false);
    return true;
  }
  function beginCreationToolChoice() {
    setAnnotationPick(null);
    const epoch = ++editorEpoch.current;
    connectorEdit.cancel();
    connectorCreate.deactivate();
    setFrameTool(false);
    setFrameSelection(null);
    frameDrag.current = null;
    setFramePreview(null);
    return epoch;
  }
  // 退出保存完成后，旧文字节点可能还在渲染。按下时用当前会话区分真实编辑。
  function canPlaceCardAfterText(phase = texts.closePhase()) {
    return placing && phase !== 'editing';
  }
  function chooseCardPlacement() {
    if (strokeDraw.hasPending() || projectSelectionLock.current) return false;
    beginCreationToolChoice();
    strokeDraw.setMode(null);
    setPanTool(false);
    setShapePreset(null);
    texts.setPlacing(false);
    setPlacing(true);
    return true;
  }
  async function chooseStroke(kind: PenKind) {
    const projectId = authority.current?.project.id;
    if (!projectId || busy || historyBlocked || composition.current || pendingAction.current ||
      shapeAppearance || shapeRecoveryRunning.current || strokeDraw.hasPending()) return;
    const epoch = beginCreationToolChoice();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) ||
      !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
    if (authority.current?.project.id !== projectId || editorEpoch.current !== epoch || historyLock.current || historyCommand.current ||
      composition.current || pendingAction.current) return;
    setSelection([]); setPlacing(false); setShapePreset(null); texts.setPlacing(false); setPanTool(false); setFrameTool(false);
    setStyleTool(kind);
    strokeDraw.setMode(kind);
  }
  function startMove(projectId: string, card: Card, resizing = false) {
    if (canvasSelection.hasDirectStroke()) return false;
    // Geometry remains interactive while the prefix of input waits for ACK.
    // Reserve this boundary so later typing cannot overtake the move either.
    breakBodyGroup();
    const barrier = {
      cutoff: composition.current
        ? compositionPrefixCutoff.current
        : generation.current,
    };
    const cards =
      !resizing && selection.includes(card.item.id)
        ? [
            card,
            ...authority.current!.cards.filter(
              (c) => c.id !== card.id && selection.includes(c.item.id),
            ),
          ]
        : [card];
    if (
      !pose.start(
        projectId,
        cards,
        {
          ...(!resizing && authority.current ? { placement: captureSpatial(authority.current) } : {}),
          beforeSubmit: async () =>
            (await drainCompletedPrefix(barrier.cutoff)) !== "unknown",
          afterAttempt: () => {
            if (layoutBarrier.current === barrier) layoutBarrier.current = null;
            void flush();
          },
        },
        resizing,
      )
    )
      return false;
    layoutBarrier.current = barrier;
    moving.current = resizing ? null : { projectId, cards, anchor: card };
    return true;
  }
  const resize = useCardResize({
    start: (card) =>
      !!authority.current &&
      startMove(authority.current.project.id, card, true),
    preview: pose.preview,
    finish: resize => pose.finish(undefined, undefined, resize),
    cancel: pose.cancel,
    zoom: () => flow.getZoom(),
  });
  function cancelGesture() {
    edgeScroll.stop();
    cancelMoveFrame();
    groupGeometry.cancel();
    connectorEdit.cancel();
    connectorCreate.cancelDraft();
    strokeDraw.cancel();
    pose.cancel();
    texts.cancelMove();
    canvasMove.cancel();
    frameDropSnapshot.current = null;
    frameMove.cancel();
    canvasSelection.cancelDrag();
    shapeMove.cancel();
    imageGeometry.cancel();
    videoResize.cancel();
    resize.cancel();
    moving.current = null;
    bypass.current = false;
    setGuides([]);
    marqueeSelection.cancel();
    frameDrag.current = null;
    setFramePreview(null); setFrameDropCandidate(null); setFrameDrawMemberIds([]);
  }
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const current = frameDrag.current;
      if (!current || authority.current?.project.id !== current.projectId) return;
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
      const rect = { x: Math.min(current.start.x, point.x), y: Math.min(current.start.y, point.y),
        width: Math.abs(point.x - current.start.x), height: Math.abs(point.y - current.start.y) };
      setFramePreview(rect);
      setFrameDropCandidate(frameCreationParent(current.state, rect)?.id ?? null);
      setFrameDrawMemberIds(frameItemsInRect(current.state, rect));
    };
    const up = (event: PointerEvent) => {
      const current = frameDrag.current;
      frameDrag.current = null;
      setFramePreview(null); setFrameDropCandidate(null); setFrameDrawMemberIds([]);
      const snapshot = current?.state;
      if (!current || !snapshot || snapshot.project.id !== current.projectId) return;
      const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
      const pose = { x: Math.min(current.start.x, point.x), y: Math.min(current.start.y, point.y),
        width: Math.abs(point.x - current.start.x), height: Math.abs(point.y - current.start.y) };
      if (pose.width > 0 && pose.height > 0) {
        const command = createFrameCommand(snapshot, frameItemsInRect(snapshot, pose), pose);
        void action(command, () => { chooseFrame(command.payload.id); setFrameTool(false); });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  });
  useEffect(() => {
    const cancel = () => cancelGesture();
    const released = () => { edgeScroll.stop(); canvasMove.endArmedPointer(); };
    const lostCapture = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.image-crop, .video-resize')) return;
      cancel();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (
        !layout.mainVisible || event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        composition.current ||
        workspaceModalOpen() ||
        (event.target as HTMLElement).closest(
          "input, textarea, [contenteditable=true], dialog.organize-dialog, dialog.workspace-project-dialog",
        )
      )
        return;
      if (videoViewing?.display.full) {
        event.preventDefault();
        setVideoViewing(current => current && { ...current, display: { ...current.display, full: false } });
        return;
      }
      setShapePreset(null);
      if (frameDrag.current || groupGeometry.hasGesture() || connectorEdit.hasGesture() || connectorCreate.hasGesture() || strokeDraw.hasGesture() || pose.dragging || texts.hasMove() || canvasMove.dragging || canvasMove.hasPointerGesture() || frameMove.hasGesture() || shapeMove.dragging || imageGeometry.dragging || videoResize.hasGesture() || marqueeSelection.hasGesture()) {
        event.preventDefault();
        cancel();
        return;
      }
      if (shapeText.session || connectorLabel.session ||
        (texts.nodes.some(node => node.data.editing) && !canPlaceCardAfterText())) return;
      const target = event.target as HTMLElement;
      if (videoViewing?.display.base === 'inline' && !editing && !showingPlacement && !panTool && !imageGeometry.cropping && !attachmentPick &&
          !target.closest('dialog, [role=dialog], [role=menu], [aria-expanded=true]')) {
        event.preventDefault();
        closeVideoViewer();
        return;
      }
      chooseSelectionTool();
      event.preventDefault();
      canvasSelection.set({ targets: [], enteredGroupId: null });
      setFrameSelection(null);
      clearConnectorSelection();
    };
    window.addEventListener("pointerup", released, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("lostpointercapture", lostCapture, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("keydown", escape);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerup", released, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("lostpointercapture", lostCapture, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("keydown", escape);
      document.removeEventListener("visibilitychange", hidden);
    };
  });
  function alignedMove(position: Position, temporaryBypass: boolean) {
    const current = moving.current;
    return current && snap && !temporaryBypass
      ? alignMove(current.cards, current.anchor, position, authority.current?.cards ?? [], flow.getZoom())
      : { position, guides: [] };
  }
  function previewMove(position: Position, temporaryBypass = bypass.current, afterPan = false) {
    const current = moving.current;
    if (!current) return;
    current.raw = position;
    current.bypass = temporaryBypass;
    const draw = () => {
      moveFrame.current = null;
      if (moving.current !== current || !current.raw) return;
      const result = alignedMove(current.raw, !!current.bypass);
      setGuides(previous => previous.length || result.guides.length ? result.guides : previous);
      pose.previewTranslation(result.position);
    };
    if (afterPan) { cancelMoveFrame(); draw(); }
    else moveFrame.current ??= requestAnimationFrame(draw);
  }
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Alt" || event.isComposing) return;
      bypass.current = event.type === "keydown";
      if (moving.current?.raw) previewMove(moving.current.raw);
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("keyup", keys);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keyup", keys);
    };
  });
  const handoff = async (id: string, valid = () => true, onReadError?: (error: unknown) => void) => {
    if (workspaceRevoked.current) return false;
    let value: ProjectState, all: Project[];
    try {
      value = await api.project(id);
      all = await api.projects();
    } catch (error) {
      if (!onReadError) throw error;
      onReadError(error);
      return false;
    }
    // Keep the old project's authority while the destination is loading: the
    // visible editors may still accept input during those requests.
    if (!valid() || !(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) ||
      !(await pose.flush()) || !(await flush()) || !valid()) return false;
    if (workspaceRevoked.current) return false;
    updateState(value);
    publishProjects(all);
    setWorkspaceAccess('ready');
    return true;
  };
  function belongsToPreviousProject(command: Command) {
    return (command.type === "card.attachment.add" || isShapePlacementOrAttachment(command)) &&
      command.projectId !== authority.current?.project.id;
  }
  function blocksNewAction(commandId?: string) {
    const pending = pendingAction.current;
    if (!pending || pending.command.commandId === commandId) return false;
    if (!pending.attachmentReadFailed && !belongsToPreviousProject(pending.command)) fail(new Error("请先重试未完成的保存"), true);
    return true;
  }
  const select = async (id: string, valid?: () => boolean, source?: 'navigation' | 'tab') => {
    if (historyLock.current || historyCommand.current || strokeDraw.hasPending()) return;
    if (blocksNewAction() || projectSelectionLock.current) return;
    // 各入口在前置保存前就要互斥，选中当前项目也会等待保存。原编辑器仍能接收输入。
    projectSelectionLock.current = true;
    setSelectingProject(true);
    const switchingProjects = id !== authority.current?.project.id;
    if (switchingProjects) setAttachmentProjectSwitches(count => count + 1);
    try {
      const epoch = ++editorEpoch.current;
      const stillSelecting = valid && (() => valid() && editorEpoch.current === epoch);
      breakBodyGroup();
      if (
        !(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) ||
        !(await appearance.flush()) ||
        !(await cardLayout.flush()) ||
        !(await pose.flush()) ||
        !(await flush())
      )
        return;
      if (stillSelecting && !stillSelecting()) return;
      if (id === authority.current?.project.id) return true;
      setBusy(true);
      try {
        const origin = authority.current?.project.id;
        const onReadError = (error: unknown) => {
          if (workspaceRevoked.current || origin !== authority.current?.project.id || (stillSelecting && !stillSelecting())) return;
          if (isWorkspaceUnauthorized(error)) return revokeWorkspaceView();
          if (source) setSwitchError(error instanceof Error ? error : failureMessage(error));
          else fail(error, true);
        };
        if (!(await handoff(id, stillSelecting, onReadError))) return;
        const pending = pendingAction.current;
        if (pending?.attachmentReadFailed && pending.command.projectId !== id) {
          pendingAction.current = null;
          recordAttachmentResult(pending.command.projectId, "saved");
        }
        setEditing(null);
        bodyBinding.current = null;
        setDeletedBody(null);
        setBodyCard(null);
        setMainView("board");
        setPlacing(false);
        texts.setPlacing(false);
        setShapePreset(null);
        if (!source && !pinned) setNav(false);
        history.replaceState(null, "", "?project=" + encodeURIComponent(id));
        setStatus(savedLocally);
        setError("");
        return true;
      } catch (e) {
        fail(e, true);
      } finally {
        setBusy(false);
      }
    } finally {
      projectSelectionLock.current = false;
      setSelectingProject(false);
      if (switchingProjects) setAttachmentProjectSwitches(count => count - 1);
    }
  };
  function fail(e: unknown, projectOperation = false) {
    setError(projectOperation && e instanceof Error ? e : failureMessage(e));
    setStatus({ key: 'failed' });
  }
  async function drainCompletedPrefix(
    cutoff: number,
  ): Promise<"drained" | "explicitConflict" | "unknown"> {
    if (await flush(cutoff, true)) return "drained";
    // A confirmed conflict preserves both bodies for an explicit later choice.
    // An unknown response still needs recovery with the original command ID.
    return conflictRef.current ? "explicitConflict" : "unknown";
  }
  function nextSaveDraft(excludedCard?: string) {
    return [unconfirmed.current, ...closedDrafts.current, ...Object.values(drafts.current)]
      .find(draft => draft && draft.cardId !== excludedCard) ?? undefined;
  }
  function hasActiveCardDraft() {
    const projectId = authority.current?.project.id, draft = nextSaveDraft();
    return !!projectId && !!draft && draft.projectId === projectId;
  }
  async function flush(
    limit = Infinity,
    completedPrefix = false,
    excludedCard?: string,
  ): Promise<boolean> {
    if (reviewingBackup.current) {
      deferredBackupSave.current = true;
      return false;
    }
    limit = Math.min(limit, layoutBarrier.current?.cutoff ?? Infinity);
    clearTimeout(timer.current);
    clearTimeout(maxTimer.current);
    maxTimer.current = undefined;
    if ((!completedPrefix && composition.current) || conflictRef.current)
      return false;
    if (saving.current) {
      const target = unconfirmed.current?.cardId;
      if (!(await saving.current) && target !== excludedCard) return false;
      return flush(limit, completedPrefix, excludedCard);
    }
    const current = nextSaveDraft(excludedCard);
    if (!current || current.generation > limit) return true;
    const key = draftKey(current.projectId, current.cardId, current.field);
    const card = authority.current?.cards.find((c) => c.id === current.cardId);
    if (!card || authority.current?.project.id !== current.projectId) {
      fail(new Error("草稿对应的卡片尚未加载，请保留输入"));
      return false;
    }
    // Only execute can decide a no-op against current.expected. The displayed
    // authority can predate the remote version explicitly chosen after a conflict.
    // Keep this exact command through a lost response; later typing is a new generation.
    const command: Command =
      current.command ??
      (current.field === "title"
        ? {
            commandId: crypto.randomUUID(),
            projectId: current.projectId,
            type: "thought.title",
            ...(current.editGroup ? { editGroup: current.editGroup } : {}),
            expected: current.expected,
            payload: { id: card.id, title: current.value },
          }
        : {
            commandId: crypto.randomUUID(),
            projectId: current.projectId,
            type: "body.edit",
            ...(current.editGroup ? { editGroup: current.editGroup } : {}),
            expected: current.expected,
            payload: {
              id: card.id,
              ...(current.blocks ? { blocks: current.blocks } : { text: current.value }),
              ...(draftAssetIds(current)
                ? { requiredAssetIds: draftAssetIds(current)! }
                : {}),
            },
          });
    const submitted: Draft = { ...current, command };
    current.command = command;
    for (const projection of [
      ...closedDrafts.current,
      ...Object.values(drafts.current),
    ])
      if (!projection.command && sameDraftInput(projection, submitted))
        projection.command = command;
    unconfirmed.current = current;
    persistDrafts();
    const savingOwner = {
      projectId: submitted.projectId, cardId: submitted.cardId, field: submitted.field, commandId: command.commandId,
    };
    setSavingDraft(savingOwner);
    setStatus({ key: 'saving' });
    saving.current = (async () => {
      try {
        const receipt = await api.execute(command);
        previewPoseAcks.record(command, receipt);
        cardDeletion.current?.acknowledge(command, receipt);
        selectionDeletion.current?.acknowledge(command, receipt);
        await refresh(current.projectId);
        for (const newer of [
          ...closedDrafts.current,
          ...Object.values(drafts.current),
        ]) {
          if (
            newer.projectId === submitted.projectId &&
            newer.cardId === current.cardId &&
            newer.field === current.field &&
            newer.generation !== current.generation &&
            // An existing original request retains its own expected version.
            !newer.command &&
            // A no-op confirms current.expected; a later readback may belong
            // to another writer and cannot rebase this unsaved generation.
            newer.expected === current.expected
          ) {
            // A no-op confirms current.expected; a later readback may belong
            // to another writer and cannot rebase this unsaved generation.
            newer.expected =
              (current.field === "title"
                ? receipt.versions?.thought
                : receipt.versions?.body) ?? current.expected;
          }
        }
        closedDrafts.current = closedDrafts.current.filter(
          (d) => !draftCoveredBy(d, submitted),
        );
        if (
          unconfirmed.current &&
          draftCoveredBy(unconfirmed.current, submitted)
        )
          unconfirmed.current = null;
        if (
          drafts.current[key] &&
          draftCoveredBy(drafts.current[key], submitted)
        )
          delete drafts.current[key];
        persistDrafts();
        setDraftView({ ...drafts.current });
        setDraftFailure(previous => previous && previous.owner.projectId === submitted.projectId &&
          previous.owner.cardId === submitted.cardId && previous.owner.field === submitted.field &&
          previous.generation <= submitted.generation ? null : previous);
        setStatus(
          Object.keys(drafts.current).length ? { key: 'pending' } : savedLocally,
        );
        setError("");
        return true;
      } catch (e) {
        // Queued-only input remains visible and recoverable on any failure.
        // An older failure must never replace later complete input.
        const latest = drafts.current[key];
        if (!latest || latest.generation <= current.generation)
          drafts.current[key] = current;
        const commandRejected = e instanceof MappingError &&
          ["INVALID_COMMAND", "TOO_LARGE", "MEDIA_NOT_PERSISTED"].includes(e.code);
        if (commandRejected) {
          // These replies explicitly reject before mutation. A corrected draft
          // may use a new request; transport failures must retain the old one.
          current.rejected = true;
          // A media refusal does not remove the draft's referenced resources.
          // Without an edit, retry the same request with its full requirements.
          if (e.code !== "MEDIA_NOT_PERSISTED") delete current.command;
          // A definite refusal retires this batch only after its input is
          // retained above or superseded by later complete input.
          unconfirmed.current = null;
          closedDrafts.current = closedDrafts.current.filter(
            (d) => !draftCoveredBy(d, submitted),
          );
        }
        persistDrafts();
        setDraftView({ ...drafts.current });
        if (e instanceof MappingError && e.code === "VERSION_CONFLICT") {
          try {
            const latest = await api.project(current.projectId);
            const remote = latest.cards.find((c) => c.id === current.cardId);
            if (remote) {
              conflictRef.current = { draft: current, remote };
              setConflict(conflictRef.current);
            }
          } catch {
            /* Keep the original draft/command available for retry. */
          }
        }
        if (submitted.field === "body") {
          // After rejection, retry the unsealed input if it is now this owner's queue head.
          const next = commandRejected ? nextSaveDraft() : undefined;
          const retryGeneration = next && !next.command && next.projectId === submitted.projectId &&
            next.cardId === submitted.cardId && next.field === submitted.field
            ? next.generation : submitted.generation;
          setDraftFailure({ message: failureMessage(e), owner: savingOwner, generation: retryGeneration, commandRejected });
          setStatus({ key: 'failed' });
        } else fail(e);
        return false;
      }
    })();
    const result = await saving.current;
    saving.current = null;
    setSavingDraft(null);
    // A completed command only confirms its own generation. Drain newer input
    // before allowing a project switch or any other editor handoff.
    return result ? flush(limit, completedPrefix, excludedCard) : false;
  }
  function scheduleSave() {
    clearTimeout(timer.current);
    if (composition.current) return;
    timer.current = setTimeout(() => void flush(), 400);
    if (!maxTimer.current)
      maxTimer.current = setTimeout(() => void flush(), 2000);
  }
  function compose(value: boolean) {
    editorEpoch.current++;
    if (value) {
      breakBodyGroup();
      compositionPrefixCutoff.current = generation.current;
    }
    composition.current = value;
    if (value) {
      clearTimeout(timer.current);
      clearTimeout(maxTimer.current);
      maxTimer.current = undefined;
    } else scheduleSave();
  }
  function change(
    field: Draft["field"],
    card: Card,
    value: string,
    input?: { inputType: string; start: number; end: number; blockId?: string },
    blocks?: Block[],
  ) {
    if (!state || historyLock.current || historyCommand.current) return;
    if (field === "body") {
      readingTrail.interrupt();
      const type = composition.current
        ? "composition"
        : input?.inputType || "insertText";
      const group = bodyGroup.current;
      if (
        !group ||
        group.cardId !== card.id ||
        (!composition.current &&
          (Date.now() - group.at > 1000 ||
            group.inputType !== type ||
            group.blockId !== input?.blockId ||
            type === "insertFromPaste"))
      ) {
        breakBodyGroup();
        bodyGroup.current = {
          id: crypto.randomUUID(),
          cardId: card.id,
          at: Date.now(),
          inputType: type,
          start: input?.start ?? 0,
          end: input?.end ?? 0,
          ...(input?.blockId ? { blockId: input.blockId } : {}),
        };
      } else
        Object.assign(group, {
          at: Date.now(),
          start: input?.start ?? 0,
          end: input?.end ?? 0,
        });
    }
    const previous =
      drafts.current[draftKey(state.project.id, card.id, field)] ??
      (unconfirmed.current?.projectId === state.project.id &&
      unconfirmed.current.cardId === card.id &&
      unconfirmed.current.field === field
        ? unconfirmed.current
        : undefined);
    const requiredAssetIds = previous ? draftAssetIds(previous) : undefined;
    const next: Draft = {
      projectId: state.project.id,
      cardId: card.id,
      field,
      value,
      ...(blocks ? { blocks } : {}),
      generation: ++generation.current,
      ...(requiredAssetIds ? { requiredAssetIds } : {}),
      ...(field === "title" && titleGroup.current?.cardId === card.id
        ? { editGroup: titleGroup.current.id }
        : field === "body" && bodyGroup.current
          ? { editGroup: bodyGroup.current.id }
          : {}),
      expected:
        drafts.current[draftKey(state.project.id, card.id, field)]?.expected ??
        (unconfirmed.current?.cardId === card.id &&
        unconfirmed.current.field === field
          ? unconfirmed.current.expected
          : field === "title"
            ? card.versionId
            : card.body.versionId),
    };
    drafts.current[draftKey(next.projectId, card.id, field)] = next;
    persistDrafts();
    setDraftView({ ...drafts.current });
    setStatus({ key: 'pending' });
    scheduleSave();
  }
  const resolving = useRef(false);
  async function resolveConflict(choice: "mine" | "remote" = "mine") {
    const current = conflictRef.current;
    if (!current || resolving.current || composition.current) return;
    resolving.current = true;
    try {
      const { draft, remote } = current;
      const key = draftKey(draft.projectId, draft.cardId, draft.field);
      const readback = await api.project(draft.projectId);
      const checked = readback.cards.find((c) => c.id === draft.cardId);
      if (!checked) {
        updateState(readback);
        throw new Error("这张卡片已删除，冲突草稿已保留");
      }
      const version = (card: Card) =>
        draft.field === "title" ? card.versionId : card.body.versionId;
      if (version(checked) !== version(remote)) {
        conflictRef.current = { draft, remote: checked };
        setConflict(conflictRef.current);
        throw new Error("已保存内容再次更新，请比较后重新选择");
      }
      const latest = drafts.current[key] ?? draft;
      const remoteValue =
        draft.field === "title" ? remote.title : bodyText(remote.body);
      recovery.current ??= new DraftRecovery();
      // A choice may discard many local groups. Preserve the complete alternative
      // before changing any draft or issuing a version-checked write.
      recovery.current.archive({
        projectId: draft.projectId,
        cardId: draft.cardId,
        field: draft.field,
        value: choice === "mine" ? remoteValue : latest.value,
        ...(draft.field === "body" ? (choice === "mine" ? { blocks: remote.body.blocks } : latest.blocks ? { blocks: latest.blocks } : {}) : {}),
        expected: version(remote),
        generation: ++generation.current,
        ...(choice === "remote" && draftAssetIds(latest)
          ? { requiredAssetIds: draftAssetIds(latest)! }
          : {}),
      });
      const next: Draft = {
        projectId: draft.projectId,
        cardId: draft.cardId,
        field: draft.field,
        value: choice === "mine" ? latest.value : remoteValue,
        ...(draft.field === "body" ? (choice === "remote" ? { blocks: remote.body.blocks } : latest.blocks ? { blocks: latest.blocks } : {}) : {}),
        generation: ++generation.current,
        expected: version(remote),
        ...(choice === "mine" && draftAssetIds(latest)
          ? { requiredAssetIds: draftAssetIds(latest)! }
          : {}),
      };
      closedDrafts.current = closedDrafts.current.filter(
        (d) => draftKey(d.projectId, d.cardId, d.field) !== key,
      );
      if (draft.field === "body" && bodyGroup.current?.cardId === draft.cardId)
        bodyGroup.current = null;
      drafts.current[key] = next;
      unconfirmed.current = null;
      conflictRef.current = null;
      setConflict(null);
      persistDrafts();
      scanRecovery();
      setDraftView({ ...drafts.current });
      if (await flush()) {
        if (layoutBarrier.current) void pose.flush();
      }
    } catch (e) {
      fail(e);
    } finally {
      resolving.current = false;
    }
  }
  function recordAttachmentResult(projectId: string, outcome: "saved" | "rejected", message = "") {
    setAttachmentResult({ projectId, outcome, message });
  }
  async function action(command: Command, onDone?: () => void, options: ActionOptions = {}) {
    // 同一 commandId 的页面内重试不是首次发送：权限类拒绝仍须按结果未知保留恢复记录（D467）。
    const retrying = !!pendingAction.current || !!options.sealed;
    const previousProject = () => belongsToPreviousProject(command);
    const previousAttachmentAdd = () => command.type === "card.attachment.add" && previousProject();
    const replayingSameCommand = pendingAction.current?.command === command;
    const rereadingAttachment = command.type === "card.attachment.add" && replayingSameCommand && !!pendingAction.current?.receipt;
    // A retained command or an attachment selected before switching owns its source, not the active draft.
    const previousProjectRetry = previousProject() && replayingSameCommand;
    const attemptStartEpoch = editorEpoch.current;
    let actionEpoch = attemptStartEpoch;
    if (connectorCreate.hasPending()) return false;
    if (!retrying && ['thought.create', 'shape.create', 'stroke.create', 'canvas.duplicate', 'canvas.paste'].includes(command.type) && !('placement' in command && command.placement) && authority.current?.project.id === command.projectId)
      Object.assign(command, { placement: { expected: captureSpatial(authority.current) } });
    const imageCommand = command.type.startsWith('image.');
    const backgroundImage = () => imageCommand && command.projectId !== authority.current?.project.id;
    const finishImage = async () => {
      if (options.beforeSubmit && !(await options.beforeSubmit(attemptStartEpoch, actionEpoch))) return false;
      try { await api.execute(command); }
      catch (failure) {
        if (failure instanceof MappingError && ['image.transform', 'image.rotate', 'image.delete', 'image.crop'].includes(command.type) &&
          ['VERSION_CONFLICT', 'NOT_FOUND', 'ATTACHMENT_NOT_MOVED'].includes(failure.code)) throw new ImageWriteRejected(failure.message);
        throw failure;
      }
      if (command.projectId === authority.current?.project.id) await refresh(command.projectId);
      else await api.project(command.projectId);
      onDone?.();
      return true;
    };
    if (backgroundImage()) return finishImage();
    if (historyLock.current || historyCommand.current) return;
    if (blocksNewAction(command.commandId)) return;
    const structural = command.type.startsWith('group.') || command.type.startsWith('frame.') || command.type === 'canvas.delete-selection' || command.type === 'text.delete';
    const resumingStructure = structural && !!pendingAction.current;
    if (!resumingStructure && !previousProjectRetry && !previousAttachmentAdd() && !rereadingAttachment) {
      preparingActions.current++;
      try {
        actionEpoch = ++editorEpoch.current;
        breakBodyGroup();
        if (
          !(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) ||
          !(await appearance.flush()) ||
          !(await cardLayout.flush()) ||
          !(await pose.flush()) ||
          !(await flush())
        )
          return;
        if (imageCommand) return finishImage();
        if (command.type === "stroke.create" && command.projectId !== authority.current?.project.id) {
          fail(new Error("笔迹所属项目已变化，请在原项目明确恢复")); return false;
        }
        if (options.beforeSubmit && !(await options.beforeSubmit(attemptStartEpoch, actionEpoch))) return false;
        if (!retrying) {
          previewPoseAcks.updatePlacement(command);
          if (command.type === 'frame.create' || command.type === 'frame.move')
            command.expected.poses = previewPoseAcks.versions(command.projectId, command.expected.poses);
          if (command.type === 'attachment.attach' || command.type === 'attachment.detach') {
            const target = command.expected.target;
            target.versionId = previewPoseAcks.version(command.projectId, target.itemId, target.versionId);
          }
          if (command.type === 'frame.move') {
            if (command.followers && command.expectedFollowers) {
              const expected = command.expectedFollowers;
              const { dx, dy } = command.payload;
              try {
                command.followers = await Promise.all(command.followers.map(async follower => {
                  const version = previewPoseAcks.version(command.projectId, follower.itemId, expected[follower.itemId]!);
                  if (version === expected[follower.itemId]) return follower;
                  const { pose } = await previewPoseAcks.read(command.projectId, follower.itemId, version);
                  return { ...follower, x: pose.x + dx, y: pose.y + dy };
                }));
              } catch (failure) { fail(failure); return false; }
              command.expectedFollowers = previewPoseAcks.versions(command.projectId, expected);
            }
          }
        }
      } finally {
        preparingActions.current--;
      }
    }
    // 落盘发生在发送之前：保存失败就中止，目标不产生任何写入，源内容仍可由源历史恢复。
    if (options?.persist && !pendingAction.current?.receipt) {
      try { options.persist(command); }
      catch (error) {
        fail(error instanceof Error ? error : new Error("无法保存粘贴恢复记录，未提交本次粘贴"));
        return false;
      }
    }
    const pending: NonNullable<typeof pendingAction.current> = pendingAction.current ?? { command, ...(onDone ? { onDone } : {}), ...(options.onSettled ? { onSettled: options.onSettled } : {}), options,
      ...(structural
        ? { selectionIntent: { projectId: command.projectId, generation: canvasSelection.generation() } } : {}) };
    pendingAction.current = pending;
    delete pending.attachmentReadFailed;
    const pendingCommand = pending.command;
    const savingOwner: CardSaveOwner | null = pendingCommand.type === "body.edit"
      ? { projectId: pendingCommand.projectId, cardId: pendingCommand.payload.id, field: "body", commandId: pendingCommand.commandId }
      : null;
    if (savingOwner) setSavingBodyAction(savingOwner);
    setBusy(true);
    if (!previousProject() && !rereadingAttachment) setStatus({ key: 'saving' });
    let accepted = pending.receipt;
    const settlePreviousSave = () => {
      pendingAction.current = null;
      setPreviousProjectFeedback(current => current?.commandId === command.commandId ? null : current);
      if (command.type === "card.attachment.add") {
        recordAttachmentResult(command.projectId, "saved");
        if (!previousProject()) {
          setStatus(savedLocally);
          setError("");
        }
      }
      return true;
    };
    try {
      if (pending.rejected) {
        await refresh(command.projectId);
        if (previousProject()) setPreviousProjectFeedback({ commandId: command.commandId, message: pending.rejected });
        else fail(new Error(pending.rejected));
        return false;
      }
      if (command.type === "stroke.create") { strokeJournal.write(command); scanStrokeRecoveries(); }
      if (!accepted) {
        accepted = await api.execute(command);
        // 服务端已受理：先清恢复记录；随后画面读取失败只需重读，不再重放请求。
        try { options?.onCommitted?.(); } catch { /* 清理失败时保留记录，下次按原 commandId 幂等重放 */ }
        if (structural || command.type === "card.attachment.add") pending.receipt = accepted;
      }
      if (command.projectId !== authority.current?.project.id) {
        if (previousProject()) return settlePreviousSave();
        if (!(await handoff(command.projectId))) return;
      } else {
        await refresh(command.projectId, pending.selectionIntent);
        if (previousAttachmentAdd()) return settlePreviousSave();
        if (!rereadingAttachment && !(await flush())) return;
      }
      if (command.type === "stroke.create") { strokeJournal.confirm(command); scanStrokeRecoveries(); }
      if (rereadingAttachment) {
        setStatus(current => current === ATTACHMENT_READ_FAILED ? savedLocally : current);
      } else {
        setStatus(savedLocally);
        setError("");
      }
      pendingAction.current = null;
      if (command.type === "card.attachment.add") {
        setAttachmentResult(current => current?.projectId === command.projectId ? null : current);
        setPreviousProjectFeedback(current => current?.commandId === command.commandId ? null : current);
      }
      if ((command.type === 'video.create' || command.type === 'video.retry') && accepted?.videoVersions &&
          authority.current?.project.id === command.projectId) {
        const version = accepted.videoVersions.video;
        linkRequests.start(command.projectId, authority.current.videos?.find(v => v.id === command.payload.id && v.versionId === version));
      }
      pending.onSettled?.();
      if (!pending.selectionIntent || authority.current?.project.id === pending.selectionIntent.projectId &&
        canvasSelection.generation() === pending.selectionIntent.generation) pending.onDone?.();
      return true;
    } catch (e) {
      // 只有“还没拿到回执”的拒绝才是提交侧结果；之后的读取失败已经不代表没提交。
      if (!accepted) options?.onRejected?.(e, retrying ? 'replay' : 'first');
      // 项目写入或随后的读回都可能最先收到工作台授权失效。
      if ((command.type === 'project.create' || (command.type === 'project.rename' && command.projectId === authority.current?.project.id)) &&
        isWorkspaceUnauthorized(e)) {
        revokeWorkspaceView();
      }
      const permissionDenied = e instanceof MappingError &&
        ["UNAUTHORIZED", "PROJECT_FORBIDDEN", "UNTRUSTED_PRINCIPAL"].includes(e.code);
      if (command.type === "card.attachment.add") {
        if (accepted) {
          if (previousAttachmentAdd()) return settlePreviousSave();
          pending.attachmentReadFailed = true;
          if (!rereadingAttachment) setStatus(ATTACHMENT_READ_FAILED);
          return false;
        }
        // 授权先于幂等回执读取。重放时的权限拒绝不能确认首次写入结果。
        const rejected = e instanceof MappingError &&
          (["VERSION_CONFLICT", "INVALID_ATTACHMENT", "NOT_FOUND"].includes(e.code) ||
            (permissionDenied && !replayingSameCommand));
        if (rejected) {
          if (!previousAttachmentAdd()) {
            try { await refresh(command.projectId); } catch { /* 读回失败不改变已明确的拒绝。 */ }
          }
          pendingAction.current = null;
          setPreviousProjectFeedback(current => current?.commandId === command.commandId ? null : current);
          recordAttachmentResult(command.projectId, "rejected", failureMessage(e));
        } else {
          setPreviousProjectFeedback({
            commandId: command.commandId,
            message: `上一项目附件保存结果待确认 · ${failureMessage(e)}`,
          });
        }
        if (!previousAttachmentAdd()) fail(e);
        return false;
      }
      // 权限检查先于幂等回执读取，重放被拒绝不代表首次创建未写入。
      const creationReplayDenied = (command.type === "video.create" || command.type === "thought.create") && retrying && permissionDenied;
      if (command.type === 'thought.create') pending.cardCreationFailure = failureMessage(e);
      if ((structural || CREATORS_WITH_PENDING_ACTION.has(command.type)) && !accepted && !pending.rejected &&
        !creationReplayDenied && e instanceof MappingError &&
        (permissionDenied || ['VERSION_CONFLICT', 'NOT_FOUND'].includes(e.code))) {
        pending.rejected = e.message;
        try { await refresh(command.projectId); } catch { /* Comparison retries retain the definite rejection and original request. */ }
        pending.onSettled?.();
      }
      if (!accepted && e instanceof MappingError &&
        ((STALE_READ_COMMANDS.has(command.type) && STALE_READ_CODES.has(e.code)) ||
          (command.type === 'connector.reconnect' && e.code === 'INVALID_ENDPOINT') ||
          (command.type === 'attachment.attach' && e.status === 400 && e.code === 'INVALID_COMMAND'))) {
        pendingAction.current = null;
        onDone?.();
        if (authority.current?.project.id === command.projectId) {
          try { await refresh(command.projectId); } catch { /* Retain the explicit rejection if the read also fails. */ }
        }
      }
      if ((command.type === "thought.delete" || command.type === "shape.delete" || command.type === "stroke.delete" || command.type.startsWith("tag.") || command.type === "card.tags" || command.type === "card.attachment.remove") && e instanceof MappingError && ["VERSION_CONFLICT", "INVALID_ATTACHMENT", "TAG_NAME_CONFLICT", "NOT_FOUND", "UNAUTHORIZED", "PROJECT_FORBIDDEN", "UNTRUSTED_PRINCIPAL"].includes(e.code)) {
        pendingAction.current = null;
        try { await refresh(command.projectId); } catch { /* Keep the unconfirmed view; authorization polling owns retraction. */ }
      }
      if (savingOwner) {
        pending.bodyFailure = { message: failureMessage(e), owner: savingOwner };
        setStatus({ key: 'failed' });
      } else if (previousProject()) {
        setPreviousProjectFeedback(current => pendingAction.current === pending
          ? { commandId: command.commandId, message: failureMessage(e) }
          : current?.commandId === command.commandId ? null : current);
      } else fail(e, command.type === 'project.create' || command.type === 'project.rename');
      return false;
    } finally {
      if (savingOwner) setSavingBodyAction(null);
      setBusy(false);
    }
  }
  async function abandonStructure(pending: NonNullable<typeof pendingAction.current>) {
    if (pendingAction.current !== pending || !pending.rejected || busy) return;
    setBusy(true);
    const previousProject = belongsToPreviousProject(pending.command);
    try {
      await refresh(pending.command.projectId);
      if (pendingAction.current !== pending) return;
      if (pending.command.type === 'stroke.create') { strokeJournal.confirm(pending.command); scanStrokeRecoveries(); }
      pendingAction.current = null;
      pending.onSettled?.();
      if (pending.command.type === 'stroke.create') pending.onDone?.();
      if (pending.command.type === 'thought.create') setPlacing(false);
      if (pending.command.type === 'shape.create') pending.onDone?.();
      if (pending.command.type === 'frame.edit' && authority.current?.project.id === pending.command.projectId) {
        frameEditorFocus.current = { projectId: pending.command.projectId, id: pending.command.payload.id };
        setFrameEditorEpoch(value => value + 1);
      }
      if (pending.command.type === 'group.scale' || pending.command.type === 'group.rotate90') groupGeometry.discard();
      if (previousProject) {
        setPreviousProjectFeedback(current => current?.commandId === pending.command.commandId ? null : current);
        return;
      }
      setError('');
      setStatus(CREATORS_WITH_PENDING_ACTION.has(pending.command.type)
        ? '已放弃本次创建，可重新放置' : pending.command.type === 'text.delete'
        ? '已保留当前保存状态，请重新明确删除' : pending.command.type.startsWith('frame.')
          ? '已保留当前保存状态，请重新明确分区操作' : '已保留当前保存状态，请重新明确组合操作');
    } catch (failure) {
      if (previousProject) setPreviousProjectFeedback({ commandId: pending.command.commandId, message: failureMessage(failure) });
      else fail(failure);
    }
    finally { setBusy(false); }
  }
  async function createProject(command: CreateProject) {
    if (workspaceRevoked.current || projectCreationBlocked) return "当前无法创建研究。";
    let retryMessage: Error | undefined;
    const result = await action(command, () => {
      bodyBinding.current = null;
      setDeletedBody(null);
      setBodyCard(null); setMainView("board");
      setEditing(null);
      history.replaceState(null, "", "?project=" + command.projectId);
    }, { beforeSubmit: () => !workspaceRevoked.current, onRejected: failure => {
      if (failure instanceof Error) retryMessage = failure;
      if (failure instanceof MappingError && ["PROJECT_DIRECTORY_REQUIRED", "INVALID_PROJECT_DIRECTORY",
        "PROJECT_DIRECTORY_CONFLICT", "PROJECT_DIRECTORY_UNAVAILABLE", "ID_CONFLICT"].includes(failure.code)) {
        pendingAction.current = null;
      }
    } });
    // A retry keeps the original pending.onDone but uses this attempt's navigation preference.
    if (result === true && (!pinned || window.matchMedia('(max-width: 520px)').matches)) setNav(false);
    return result === true ? true as const : retryMessage ?? "创建结果尚未确认，请重试同一次创建。";
  }
  const mediaQueue = useMediaQueue(state?.project.id, state?.cards ?? [], async (command) => {
    if (
      connectorPending.current() ||
      composition.current ||
      historyLock.current ||
      historyCommand.current ||
      busy ||
      pendingAction.current ||
      conflictRef.current
    )
      return "wait";
    if (!(await flush())) return "wait";
    if (
      connectorPending.current() ||
      composition.current ||
      historyLock.current ||
      historyCommand.current ||
      pendingAction.current ||
      Object.keys(drafts.current).length
    )
      return "wait";
    historyLock.current = true;
    setHistoryBusy(true);
    try {
      await api.execute(command);
      await refresh(command.projectId);
      const retained =
        !!unconfirmed.current ||
        closedDrafts.current.length > 0 ||
        Object.keys(drafts.current).length > 0;
      setStatus(retained ? { key: 'pending' } : savedLocally);
      setError("");
      return "done";
    } catch (error) {
      if (
        error instanceof MappingError &&
        ["MEDIA_TASK_STALE", "MEDIA_TICKET_CONFLICT", "NOT_FOUND"].includes(error.code)
      ) {
        try {
          await refresh(command.projectId);
        } catch {}
        return "done";
      }
      fail(new Error("媒体结果尚未确认，请使用图片重试；原请求与原内容已保留"));
      return "unknown";
    } finally {
      historyLock.current = false;
      setHistoryBusy(false);
    }
  });
  const mediaTasks = (state?.cards ?? []).flatMap((card) =>
    card.body.blocks.flatMap((block) => {
      const task = imageTask(block);
      return task ? [task] : [];
    }),
  );
  const imageFile = useRef<HTMLInputElement>(null);
  const imageInput = useCanvasImageInput(() => {
    const current = authority.current, element = document.querySelector('.canvas .react-flow');
    if (!current || !element) return null;
    const rect = element.getBoundingClientRect(), zoom = flow.getZoom();
    const point = flow.screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    return { projectId: current.project.id, spatial: captureSpatial(current), ...point, maxWidth: rect.width * 0.6 / zoom, maxHeight: rect.height * 0.6 / zoom };
  }, action, () => historyLock.current || !!historyCommand.current, refresh);
  const saveStatus = connectorLabel.status || (connectorLabel.recoveryError ? '部分连线文字恢复记录未确认'
    : connectorLabel.recoveries.some(record => record.value.session.projectId === state?.project.id && record.value.purpose !== 'preserved-remote') ? '连线文字草稿待处理'
    : imageGeometry.rejected ? '图片调整未保存' : imageGeometry.pending ? '图片布局尚未确认' : imageInput.pending ? (imageInput.error ? '图片保存失败 · 原输入保留' : '图片处理中 · 尚未保存') : imageInput.recoveryError ? '部分图片恢复记录未确认' : mediaQueue.hasUnconfirmed
    ? "媒体结果尚未确认 · 重试确认"
    : status === savedLocally && mediaTasks.length
      ? mediaTasks.some((task) => task.status === "failed")
        ? "媒体保存失败 · 重试或移除"
        : "媒体处理中 · 尚未保存"
      : status);
  useLayoutEffect(() => {
    setExportStatus(null);
    activePngExport.current = null;
    setExportVisual(null);
    setExportEndpoints(null);
  }, [state?.project.id]);
  useEffect(() => {
    if (topbarPopover === 'project') clearCompletedExport();
  }, [topbarPopover]);
  useEffect(clearCompletedExport, [state?.project.revision, saveStatus]);
  async function copyOriginalBody(cardId: string, before: Block[], after: Block[]) {
    const projectId=authority.current?.project.id;
    if (!projectId || !(await flush())) return;
    const current=authority.current;
    const card=current?.cards.find(card=>card.id===cardId);
    if (!card || current!.project.id!==projectId || JSON.stringify(card.body.blocks)!==JSON.stringify(before)) {
      fail(new Error('原正文已变化，复制操作已取消')); return;
    }
    await action({commandId:crypto.randomUUID(),projectId,type:'body.edit',expected:card.body.versionId,payload:{id:cardId,blocks:after,copyOriginals:true}});
  }
  async function removeCard(id: string) {
    if (composition.current || busy || historyBlocked || strokeSelected || cardDeletion.current || pendingAction.current) return;
    const snapshot = authority.current, visible = snapshot?.cards.find(card => card.id === id);
    if (!snapshot || !visible) return;
    const intent = captureCardDeletion(snapshot, id, previewPoseAcks);
    if (!intent) { fail(new Error('请等待完整连线投影后重试删除')); return; }
    cardDeletion.current = intent;
    cardLayout.acknowledgePending(intent.acknowledge);
    try {
      breakBodyGroup();
      if (!(await connectorLabel.finish()) || authority.current?.project.id !== intent.projectId ||
        !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      if (cardDeletion.current !== intent || authority.current?.project.id !== intent.projectId ||
        !authority.current.cards.some(card => card.id === id && card.item.id === intent.itemId)) return;
      await action(intent.command(), undefined, { beforeSubmit: () => {
        // 重试按钮直接重放同一个 pending；此时 cardDeletion 已在 finally 里清空，不能再拿它做前置。
        // 别的未完成请求由 action 开头的 commandId 比较拦截，这里只确认删除依据仍然成立。
        if (historyLock.current || historyCommand.current ||
          authority.current?.project.id !== intent.projectId ||
          !authority.current.cards.some(card => card.id === id && card.item.id === intent.itemId)) return false;
        if (intent.seal()) return true;
        fail(new Error('本次删除的自身保存依据未能确认，请重新明确删除'));
        return false;
      } });
    } finally {
      if (cardDeletion.current === intent) cardDeletion.current = null;
    }
  }
  async function chooseCanvasItem(itemId: string, extend: boolean) {
    if (busy || historyLock.current || historyCommand.current || composition.current || pendingAction.current) return;
    const projectId = authority.current?.project.id;
    if (!projectId) return;
    const epoch = ++editorEpoch.current;
    const generation = canvasSelection.generation();
    breakBodyGroup();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
    if (epoch !== editorEpoch.current || canvasSelection.generation() !== generation || authority.current?.project.id !== projectId ||
      ![...(authority.current.shapes ?? []), ...(authority.current.images ?? []), ...(authority.current.videos ?? [])].some(item => item.item.id === itemId)) return;
    clearConnectorSelection(extend);
    setEditing(null); titleGroup.current = null; awaitBodySelection.current = false;
    if (extend || authority.current.groups?.some(group => group.memberItemIds.includes(itemId))) canvasSelection.choose(itemId, extend);
    else setSelection(previous => previous.includes(itemId) && previous.length > 1 ? previous : [itemId]);
  }
  async function recoverStrokeCreate(key: string) {
    if (busy || historyBlocked || composition.current || pendingAction.current || strokeDraw.hasPending() || strokeRecoveryRunning.current) return;
    const projectId = authority.current?.project.id;
    if (!projectId) return;
    strokeRecoveryRunning.current = true;
    try {
      const record = strokeJournal.list().find(record => record.key === key);
      if (!record || record.command.projectId !== projectId) return;
      const command = strokeJournal.adopt(key);
      scanStrokeRecoveries();
      if (authority.current?.project.id !== projectId) return;
      await action(command, undefined, { sealed: true });
    } catch { setStrokeRecoveryError("无法接管未确认笔迹，原始记录仍保留，请重试"); }
    finally { strokeRecoveryRunning.current = false; }
  }
  async function chooseStrokeItem(itemId: string, extend: boolean, focus?: HTMLElement) {
    if (busy || historyBlocked || composition.current || pendingAction.current || strokeDraw.hasPending()) return;
    const projectId = authority.current?.project.id, epoch = ++editorEpoch.current;
    const generation = canvasSelection.generation();
    breakBodyGroup();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) ||
      !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
    if (!projectId || editorEpoch.current !== epoch || canvasSelection.generation() !== generation || authority.current?.project.id !== projectId ||
      !authority.current.strokes?.some(stroke => stroke.item.id === itemId)) return;
    clearConnectorSelection(extend);
    setEditing(null); titleGroup.current = null; awaitBodySelection.current = false;
    canvasSelection.choose(itemId, extend);
    focus?.focus({ preventScroll: true });
  }
  const strokeDeleteRunning = useRef(false);
  async function removeStroke(value: CanvasStroke) {
    if (busy || historyBlocked || composition.current || pendingAction.current || strokeDeleteRunning.current ||
      strokeDraw.hasPending() || !isDirectItem(value.item.id)) return;
    const projectId = authority.current?.project.id, captured = structuredClone(value), epoch = ++editorEpoch.current;
    if (!projectId) return;
    const facts = authority.current && captureMemberDeletion(authority.current, captured, projectId);
    if (!facts) return;
    strokeDeleteRunning.current = true;
    try {
      if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) ||
        !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      if (editorEpoch.current !== epoch || authority.current?.project.id !== projectId ||
        !authority.current.strokes?.some(stroke => stroke.id === captured.id && stroke.item.id === captured.item.id)) return;
      await action({ commandId: crypto.randomUUID(), projectId, type: "stroke.delete",
        expected: { stroke: captured.versionId, pose: previewPoseAcks.version(projectId, captured.item.id, captured.item.versionId), membership: facts.membership }, payload: { id: captured.id } });
    } finally { strokeDeleteRunning.current = false; }
  }
  const shapeDeleteRunning = useRef(false);
  async function removeShape(value: CanvasShape) {
    if (busy || historyBlocked || composition.current || pendingAction.current || shapeRecoveryRunning.current ||
      shapeDeleteRunning.current || !isDirectItem(value.item.id)) return;
    const snapshot = authority.current, visible = snapshot?.shapes?.find(shape => shape.id === value.id && shape.item.id === value.item.id);
    if (!snapshot || !visible || visible.versionId !== value.versionId || visible.item.versionId !== value.item.versionId) return;
    const projectId = snapshot.project.id, facts = captureMemberDeletion(snapshot, value);
    if (!facts) { fail(new Error('请等待完整对象和连线投影后重试删除')); return; }
    const captured = structuredClone(value), epoch = ++editorEpoch.current;
    const ownText = shapeText.currentSession()?.projectId === projectId && shapeText.currentSession()?.value.id === value.id;
    const ownGeometry = shapeMove.hasPending();
    shapeDeleteRunning.current = true;
    try {
      if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) ||
        !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      if (editorEpoch.current !== epoch || authority.current?.project.id !== projectId ||
        !authority.current.shapes?.some(shape => shape.id === captured.id && shape.item.id === captured.item.id)) return;
      const textAck = ownText ? shapeText.confirmed() : null, poseAck = ownGeometry ? shapeMove.confirmed() : null;
      if (ownText && (textAck?.projectId !== projectId || textAck.value.id !== captured.id || textAck.value.item.id !== captured.item.id)) return;
      if (ownGeometry && (poseAck?.projectId !== projectId || poseAck.value.id !== captured.id || poseAck.value.item.id !== captured.item.id)) return;
      // Waiting may reveal peer changes. Only this visible snapshot and our
      // own intervening ACKs authorize deletion; a fresh read never does.
      await action({ commandId: crypto.randomUUID(), projectId, type: "shape.delete",
        expected: { shape: textAck?.value.versionId ?? captured.versionId,
          pose: previewPoseAcks.version(projectId, captured.item.id, poseAck?.value.item.versionId ?? captured.item.versionId), ...facts },
        payload: { id: captured.id } });
    } finally { shapeDeleteRunning.current = false; }
  }
  async function beginShapeAppearance(id: string, trigger: HTMLButtonElement) {
    if (busy || historyBlocked || composition.current || pendingAction.current || shapeAppearanceOwner.current || shapeRecoveryRunning.current) return;
    const current = authority.current, visible = current?.shapes?.find(shape => shape.id === id);
    if (!current || !visible) return;
    const editingIdentity = editorEpoch.current;
    // Opening and recovery acquire the same transition before either can wait.
    shapeRecoveryRunning.current = true;
    try {
      const ownText = shapeText.session?.projectId === current.project.id && shapeText.session.value.id === id;
      if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      const live = authority.current;
      if (editorEpoch.current !== editingIdentity || shapeAppearanceOwner.current || live?.project.id !== current.project.id ||
        !live.shapes?.some(shape => shape.id === id && shape.item.id === visible.item.id)) return;
      const acknowledged = ownText ? shapeText.confirmed() : null;
      const value = acknowledged?.projectId === current.project.id && acknowledged.value.id === id ? acknowledged.value : visible;
      const binding = { projectId: current.project.id, value: structuredClone(value), trigger };
      shapeAppearanceOwner.current = binding; setShapeAppearance(binding);
    } finally { shapeRecoveryRunning.current = false; }
  }
  async function recoverShapeAppearance(key: string) {
    if (busy || historyBlocked || shapeAppearanceOwner.current || shapeRecoveryRunning.current) return;
    const projectId = authority.current?.project.id;
    if (!projectId) return;
    const editingIdentity = editorEpoch.current;
    shapeRecoveryRunning.current = true;
    try {
      const record = shapeJournal.list().find(value => value.key === key && value.value.projectId === projectId);
      if (!record || !(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      await api.project(projectId); // Recheck current authorization; never use this read as the draft's expected version.
      if (authority.current?.project.id !== projectId || editorEpoch.current !== editingIdentity || shapeAppearanceOwner.current) return;
      shapeJournal.write(record.value); // Adopt durably before retiring the selected old record.
      shapeJournal.remove(record.key);
      const binding = { projectId, value: record.value.original, journal: shapeJournal, record: record.value };
      shapeAppearanceOwner.current = binding; setShapeAppearance(binding);
    } catch { setShapeRecoveryError("无法接管形状外观恢复记录，原始草稿已保留"); }
    finally { shapeRecoveryRunning.current = false; }
  }
  function closeShapeAppearance() {
    const binding = shapeAppearanceOwner.current;
    shapeAppearanceOwner.current = null; setShapeAppearance(null);
    requestAnimationFrame(() => {
      if (binding?.trigger?.isConnected) binding.trigger.focus();
      else if (binding) document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(binding.value.item.id)}"] [role="img"]`)?.focus();
    });
  }
  async function beginShapeText(id: string) {
    if (busy || historyBlocked || composition.current || pendingAction.current || shapeRecoveryRunning.current) return;
    const projectId = authority.current?.project.id, epoch = ++editorEpoch.current;
    const generation = canvasSelection.generation();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
    const current = authority.current, value = current?.shapes?.find(shape => shape.id === id);
    if (!current || !value || current.project.id !== projectId || editorEpoch.current !== epoch || canvasSelection.generation() !== generation) return;
    setSelection([value.item.id]); setEditing(null); titleGroup.current = null;
    shapeText.begin(current.project.id, value);
  }
  async function recoverShapeText(key: string) {
    if (busy || historyBlocked || shapeAppearance || shapeRecoveryRunning.current) return;
    const projectId = authority.current?.project.id;
    if (!projectId) return;
    shapeRecoveryRunning.current = true;
    try {
      const record = shapeText.journal.list().find(value => value.key === key && value.value.session.projectId === projectId);
      if (!record || !(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || !(await texts.finish()) || !(await appearance.flush()) || !(await cardLayout.flush()) || !(await pose.flush()) || !(await flush())) return;
      const editingIdentity = editorEpoch.current;
      await api.project(projectId); // Authorization only; the journal retains its own expected versions.
      if (authority.current?.project.id !== projectId || editorEpoch.current !== editingIdentity || shapeText.currentSession()) return;
      if (!shapeText.restore(record)) return;
      setSelection([record.value.session.value.item.id]); setEditing(null); titleGroup.current = null;
      setShapeTextRecoveries(shapeText.journal.list()); setShapeTextRecoveryError("");
    } catch { setShapeTextRecoveryError("无法接管形状文字恢复记录，原始草稿已保留"); }
    finally { shapeRecoveryRunning.current = false; }
  }
  async function leaveShapeSelection(itemId: string | null, extend: boolean) {
    const projectId = authority.current?.project.id, epoch = ++editorEpoch.current;
    const generation = canvasSelection.generation();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish()) || authority.current?.project.id !== projectId ||
      editorEpoch.current !== epoch || canvasSelection.generation() !== generation) return;
    const current = authority.current;
    if (itemId && current && [...current.cards, ...(current.texts ?? []), ...(current.shapes ?? []), ...(current.images ?? []), ...(current.strokes ?? [])].some(value => value.item.id === itemId)) {
      if (current.groups?.some(group => group.memberItemIds.includes(itemId))) canvasSelection.choose(itemId, extend);
      else setSelection(previous => extend ? [...new Set([...previous, itemId])] : [itemId]);
    } else if (!extend) setSelection([]);
  }
  async function addVideo(share: VideoShare, intent: "explicit" | "paste" = "explicit"): Promise<boolean> {
    const current = authority.current;
    const canvas = document.querySelector(".canvas .react-flow");
    if (!current || !canvas || workspaceRevoked.current) return false;
    const projectId = current.project.id;
    const box = canvas.getBoundingClientRect();
    const dock = canvas.closest(".canvas")?.querySelector(".canvas-dock-stack")?.getBoundingClientRect();
    const topbar = canvas.closest(".workspace")?.querySelector(".topbar[data-floating]");
    const visibleTop = Math.max(box.top, topbar?.getBoundingClientRect().bottom ?? 0);
    const bottom = dock && dock.top > visibleTop + 16 ? Math.min(box.bottom, dock.top - 8) : box.bottom;
    const center = flow.screenToFlowPosition({ x: box.left + box.width / 2, y: (visibleTop + bottom) / 2 }, { snapToGrid: false });
    const edge = flow.screenToFlowPosition({ x: box.right - 8, y: bottom }, { snapToGrid: false });
    const top = flow.screenToFlowPosition({ x: box.left, y: visibleTop + 8 }, { snapToGrid: false }).y;
    const { width, height } = VIDEO_DEFAULT_SIZE, stepX = 28, stepY = 44;
    let x = center.x - width / 2, y = Math.max(top, center.y - height / 2);
    const occupied = new Set(current.videos?.map(({ item }) => `${item.pose.x}:${item.pose.y}`));
    // 用完屏幕内的偏移时，新的独立对象叠放在最后一个可见位置。
    while (occupied.has(`${x}:${y}`) && x + width + stepX <= edge.x && y + height + stepY <= edge.y) {
      x += stepX;
      y += stepY;
    }
    const command = {
      type: "video.create", commandId: crypto.randomUUID(), projectId, expected: null,
      payload: { id: crypto.randomUUID(), url: share.originalUrl, intent, ...(share.markerSeconds === undefined ? {} : { markerSeconds: share.markerSeconds }), pose: { x, y, width, height } },
    } as const;
    const saved = await action(command, undefined, {
      beforeSubmit: (_attemptStart, actionEpoch) => !workspaceRevoked.current &&
        authority.current?.project.id === projectId && editorEpoch.current === actionEpoch,
    });
    // On an unconfirmed write the existing retry controls own this same command.
    return saved === true || pendingAction.current?.command === command;
  }
  async function createShape(x: number, y: number) {
    const placement = shapePlacement.current;
    if (!state || !placement || stylesUnavailable || shapeCreating.current) return;
    shapeCreating.current = true;
    const projectId = state.project.id, id = crypto.randomUUID();
    const selectionGeneration = canvasSelection.generation();
    let submitted = false, epoch: number | undefined;
    try {
      await action({
        commandId: crypto.randomUUID(), projectId, type: "shape.create", expected: null,
        payload: { id, content: { shapeType: placement.preset, shortText: "", ...preferences?.recentShape },
          pose: { x, y, width: 180, height: 120 } },
      }, () => {
        const current = authority.current;
        if (workspaceRevoked.current || current?.project.id !== projectId || shapePlacement.current !== placement) return;
        if (!lockAtCompletion.current) setShapePreset(null);
        const shape = current.shapes?.find(value => value.id === id);
        if (!shape || editorEpoch.current !== epoch || canvasSelection.generation() !== selectionGeneration) return;
        awaitBodySelection.current = false;
        clearConnectorSelection();
        setFrameSelection(null);
        canvasSelection.set({ targets: [{ kind: "item", itemId: shape.item.id }], enteredGroupId: null });
      }, { beforeSubmit: (attemptStart, actionEpoch) => {
        if (submitted) {
          if (epoch === attemptStart) epoch = actionEpoch;
          return true; // Settle this command even if a newer UI intent owns the canvas.
        }
        if (workspaceRevoked.current || authority.current?.project.id !== projectId ||
          shapePlacement.current !== placement || editorEpoch.current !== actionEpoch) return false;
        submitted = true;
        epoch = actionEpoch;
        return true;
      } });
    } finally { shapeCreating.current = false; }
  }
  const [boardTitle, setBoardTitle] = useState<{ projectId: string; id: string; editing: boolean }>();
  const newBoardCard = boardTitle && boardTitle.projectId === state?.project.id && boardTitle.id === currentBody?.id
    ? boardTitle : undefined;
  const creatingBoardCard = useRef(false);
  function cardSubmission(prepare: () => boolean) {
    let epoch: number | undefined;
    return {
      ownsEditor: () => editorEpoch.current === epoch,
      beforeSubmit(start: number, next: number) {
        if (epoch === undefined) {
          if (editorEpoch.current !== next || !prepare()) return false;
          epoch = next;
        } else if (epoch === start) {
          // 原命令可以重试，只有期间未切换编辑目标时才延续编辑权。
          epoch = next;
        }
        return true;
      },
    };
  }
  function blankCardCommand(projectId: string, x: number, y: number) {
    const id = crypto.randomUUID(), editGroup = crypto.randomUUID();
    const command: Extract<Command, { type: 'thought.create' }> = {
      type: 'thought.create', projectId, commandId: crypto.randomUUID(), editGroup, expected: null,
      payload: { id, title: '', text: '', x, y },
    };
    return { id, editGroup, command };
  }
  async function createBoardCard() {
    if (!state || !currentBody || creatingBoardCard.current || composition.current) return;
    const projectId = state.project.id, sourceId = currentBody.id;
    const { id, editGroup, command } = blankCardCommand(projectId, 0, 0);
    const readingSource = () => authority.current?.project.id === projectId &&
      bodyBinding.current?.card.id === sourceId && !workspaceRevoked.current;
    const submission = cardSubmission(() => {
      const latest = authority.current;
      const source = latest?.cards.find(card => card.id === sourceId);
      if (!latest || !source || !readingSource()) return false;
      Object.assign(command.payload, boardCardPosition(latest, source.item.pose));
      command.placement = { expected: captureSpatial(latest) };
      return true;
    });
    creatingBoardCard.current = true;
    try {
      await action(command, async () => {
        if (!readingSource() || !submission.ownsEditor()) return;
        if (await editCard(id, 'body', { boardNavigation: true, valid: readingSource })) {
          titleGroup.current = { cardId: id, id: editGroup };
          setBoardTitle({ projectId, id, editing: true });
        }
      }, { beforeSubmit: submission.beforeSubmit });
    } finally { creatingBoardCard.current = false; }
  }
  const pendingCardPlacement = useRef<number | null>(null);
  async function createCard(x: number, y: number) {
    const placement = cardPlacement.current;
    if (!state || projectSelectionLock.current || composition.current || pendingCardPlacement.current === placement) return;
    const projectId = state.project.id;
    const { id, editGroup, command } = blankCardCommand(projectId, x, y);
    const deletingEmptyText = texts.closePhase() === 'deleting';
    const submission = cardSubmission(() => {
      const current = authority.current;
      if (workspaceRevoked.current || projectSelectionLock.current || current?.project.id !== projectId ||
        placement !== cardPlacement.current) return false;
      // 仅空文字删除成功后更新空间版本。普通文字保存沿用落点版本，以检出并发分区移动。
      if (deletingEmptyText) command.placement = { expected: captureSpatial(current) };
      return true;
    });
    pendingCardPlacement.current = placement;
    try {
      await action(command, () => {
        // 旧请求照常确认或重试，只有原放置仍有效时才接管选区与标题编辑。
        const current = authority.current;
        if (workspaceRevoked.current || current?.project.id !== projectId ||
          placement !== cardPlacement.current || !submission.ownsEditor()) return;
        setPlacing(false);
        const card = current.cards.find(c => c.id === id);
        if (card) { awaitBodySelection.current = false; setSelection([card.item.id]); }
        titleGroup.current = { cardId: id, id: editGroup, created: true };
        setEditing(id);
      }, { beforeSubmit: submission.beforeSubmit });
    } finally {
      if (pendingCardPlacement.current === placement) pendingCardPlacement.current = null;
    }
  }
  async function editCard(id: string, field: "title" | "body", {
    valid = () => true,
    followingSelection = false,
    boardNavigation = false,
    readingDirection,
    origin,
  }: { valid?: () => boolean; followingSelection?: boolean; boardNavigation?: boolean; readingDirection?: ReadingDirection | undefined; origin?: HTMLButtonElement | undefined } = {}) {
    if (historyLock.current || historyCommand.current) return;
    if (composition.current) return;
    const epoch = followingSelection ? editorEpoch.current : ++editorEpoch.current;
    const projectId = authority.current?.project.id;
    breakBodyGroup();
    if (boardNavigation || followingSelection) void flush();
    else await flush();
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish())) return;
    if (authority.current?.project.id !== projectId || epoch !== editorEpoch.current || !valid()) return;
    if (field === "title") {
      const card = authority.current?.cards.find(value => value.id === id);
      const { targets } = canvasSelection.current();
      const target = targets[0];
      if (!card || targets.length !== 1 || target?.kind !== "item" || target.itemId !== card.item.id ||
        (origin && document.activeElement !== origin)) return;
    }
    // A failed save belongs to the old card; switching the visible editor
    // never changes that draft's target or its pending command.
    if (!followingSelection) {
      titleGroup.current = field === "title" ? { cardId: id, id: crypto.randomUUID() } : null;
      setEditing(field === "title" ? id : null);
    }
    if (field === "body") {
      const card = authority.current?.cards.find((c) => c.id === id);
      if (!card || !authority.current) return;
      const previous = bodyBinding.current;
      readingTrail.open(previous?.projectId === projectId ? previous?.card.id : undefined, id, followingSelection, readingDirection);
      bodyBinding.current = { projectId: authority.current.project.id, card };
      // Explicit navigation owns the panel until the next canvas selection.
      awaitBodySelection.current = !followingSelection;
      setDeletedBody(null);
      setSearchSeed(null); setBodySearchReading(null);
      if (!followingSelection) {
        setRecentMain('board');
        setMainView(view => view === "split" ? "split" : "board");
      }
      setBodyCard(id);
      setBodyOpened(value => value + 1);
    }
    return true;
  }
  const [referenceHighlight,setReferenceHighlight] = useState<{projectId:string;itemId:string;kind:'card'|'image';key:string} | null>(null);
  // 减少动态时没有 animationend，定位提示仍需按时消失。
  useEffect(() => {
    if (!referenceHighlight) return;
    const timer = setTimeout(() => setReferenceHighlight(current =>
      current?.key === referenceHighlight.key ? null : current), 1400);
    return () => clearTimeout(timer);
  }, [referenceHighlight]);
  const highlightedReference = state?.project.id === referenceHighlight?.projectId && referenceHighlight
    ? (referenceHighlight.kind === 'image' ? state?.images : state?.cards)?.find(row=>row.item.id === referenceHighlight.itemId) : undefined;
  const [canvasLocation, setCanvasLocation] = useState<{
    projectId: string; target: {kind: 'card' | 'image' | 'text' | 'shape' | 'stroke' | 'video'; itemId:string; highlight?:boolean; fromSearch?:boolean} |
      {kind:'group'|'frame'|'connector';id:string}; epoch: number; generation: number;
  } | null>(null);
  function locateCardOnCanvas(projectId: string, card: Card, options: { highlight?: boolean; fromSearch?: boolean } = {}) {
    layout.revealMain();
    awaitBodySelection.current = true;
    clearConnectorSelection();
    setSelection([card.item.id]);
    setPlacing(false); setPanTool(false); setFrameTool(false);
    setCanvasLocation({ projectId, target:{kind:'card',itemId:card.item.id,...options}, epoch: editorEpoch.current, generation: canvasSelection.generation() });
  }
  async function navigateBoard(card: Card, locate: boolean, readingDirection?: ReadingDirection): Promise<boolean> {
    const projectId = state!.project.id;
    const epoch = ++editorEpoch.current;
    if (!locate && !readingDirection && card.id === bodyCard) return true;
    const generation = canvasSelection.generation();
    const valid = () => canvasSelection.generation() === generation && authority.current?.project.id === projectId &&
      authority.current.cards.some(row => row.id === card.id) && !workspaceRevoked.current;
    try {
      const identity = await api.cardIdentity(projectId, card.id);
      if (editorEpoch.current !== epoch || !valid()) return false;
      if (identity.availability !== 'available') {
        if (readingDirection) {
          const intent = { projectId, generation };
          await refresh(projectId, intent);
          if (editorEpoch.current !== epoch || canvasSelection.generation() !== intent.generation ||
            authority.current?.project.id !== projectId || workspaceRevoked.current) return false;
          const next = readingTrail.target(readingDirection, authority.current.cards);
          if (!next || next.id === card.id) return false;
          return navigateBoard(next, false, readingDirection);
        }
        setError(identity.availability === 'deleted' ? '这张卡片已删除' : '找不到卡片');
        return false;
      }
      const local = authority.current!.cards.find(row => row.id === card.id)!;
      if (identity.card.versionId !== local.versionId || identity.card.body.versionId !== local.body.versionId ||
        identity.card.item.versionId !== local.item.versionId) {
        await refresh(projectId);
        if (editorEpoch.current !== epoch || !valid()) return false;
      }
      if (!locate) return !!(await editCard(card.id, 'body', { valid, boardNavigation: true, readingDirection }));
      requireSavedFrameDraft();
      if (composition.current || historyLock.current || historyCommand.current) return false;
      revealCanvas();
      locateCardOnCanvas(projectId, card, { highlight: true });
      return true;
    } catch (error) {
      if (authority.current?.project.id === projectId && error instanceof MappingError &&
        ['UNAUTHORIZED', 'PROJECT_FORBIDDEN', 'UNTRUSTED_PRINCIPAL'].includes(error.code)) {
        revokeWorkspaceView();
      } else if (editorEpoch.current === epoch && valid()) fail(error);
      return false;
    }
  }
  const [chatSource,setChatSource] = useState<{origin:ChatOrigin;key:string}>();
  const [externalCandidateSource, setExternalCandidateSource] = useState<{ projectId: string; cardId: string; origin: ExternalCandidateOrigin }>();
  const candidateSourceRequest = useRef(0);
  async function openExternalCandidateSource(projectId: string, cardId: string) {
    const request = ++candidateSourceRequest.current, epoch = editorEpoch.current;
    const stillCurrent = () => request === candidateSourceRequest.current && epoch === editorEpoch.current &&
      !workspaceRevoked.current && authority.current?.project.id === projectId && authority.current.cards.some(card => card.id === cardId);
    try {
      const identity = await api.cardIdentity(projectId, cardId);
      if (!stillCurrent()) return;
      const origin = identity.availability === 'available' ? identity.card.aiOrigin : undefined;
      if (!origin || !('external' in origin)) throw new Error('找不到这张候选卡的外部来源');
      setExternalCandidateSource({ projectId, cardId, origin: origin.external });
    } catch (cause) {
      if (stillCurrent()) setError(cause instanceof Error ? cause.message : '暂时无法读取外部候选来源');
    }
  }
  const [answerVisit,setAnswerVisit] = useState<{origin:ChatAnswerReturn;projectId:string}>();
  const [returningAnswer,setReturningAnswer] = useState<ChatAnswerReturn>();
  const answerReturnRequest = useRef<ChatAnswerReturn | undefined>(undefined);
  function finishAnswerReturn() {
    answerReturnRequest.current = undefined;
    setReturningAnswer(undefined);
  }
  async function returnToChatAnswer(origin: ChatAnswerReturn) {
    if (answerReturnRequest.current === origin) return;
    answerReturnRequest.current = origin;
    setReturningAnswer(origin);
    const stillReturning = () => answerReturnRequest.current === origin;
    if (authority.current?.project.id !== origin.projectId && !(await select(origin.projectId, stillReturning))) {
      if (stillReturning()) finishAnswerReturn();
      return;
    }
    if (!stillReturning()) return;
    setAnswerVisit(undefined);
    layout.revealChat();
  }
  const [cardContextToolbar, setCardContextToolbar] = useState<HTMLDivElement | null>(null);
  // 选区对话按钮由 Portal 挂载，直接监听实际滚动容器内的焦点变化。
  useEffect(() => {
    if (!cardContextToolbar) return;
    const reveal = ({ target }: FocusEvent) => {
      if (target instanceof HTMLButtonElement && target.matches(':focus-visible') &&
        cardContextToolbar.scrollWidth > cardContextToolbar.clientWidth)
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    cardContextToolbar.addEventListener('focusin', reveal);
    return () => cardContextToolbar.removeEventListener('focusin', reveal);
  }, [cardContextToolbar]);
  const [chatCardMenu, setChatCardMenu] = useState<ChatCardMenu>();
  const chatCardsByItem = new Map(state && !selectedConnectors.length && !selectedFrameIds.length &&
    canvasSelection.value.targets.every(target => target.kind === 'item')
    ? state.cards.filter(card => selection.includes(card.item.id)).map(card => [card.item.id, card.id]) : []);
  const selectedChatCards = [...chatCardsByItem.values()];
  const orderedChatCards = chatCardsByItem.size > 1 && chatCardsByItem.size === selection.length
    ? selection.map(itemId => chatCardsByItem.get(itemId)!) : [];
  const target = canvasSelection.value.targets.length === 1 ? canvasSelection.value.targets[0] : undefined;
  const selectedChatObject = selectedFrameId ? {kind:'frame' as const,id:selectedFrameId}
    : selectedConnector && !selectedFrameIds.length && !canvasSelection.value.targets.length ? {kind:'connector' as const,id:selectedConnector}
    : target?.kind === 'group' && !selectedConnectors.length && !selectedFrameIds.length ? target : undefined;
  const imageIds = new Set(state?.images?.map(row=>row.item.id));
  const imageMarks = new Map(state?.attachments?.flatMap(row=>row.target && imageIds.has(row.target.itemId) ? [[row.id,row.target.itemId] as const] : []));
  const selectedChatImages = state && !selectedConnectors.length && !selectedFrameIds.length &&
    canvasSelection.value.targets.every(target => target.kind === 'item')
    ? canvasSelection.directItemIds.filter(id=>imageIds.has(id) || imageMarks.has(id)) : [];
  const selectedPdfCard = selectedChatCards.length === 1 ? state?.cards.find(card => card.id === selectedChatCards[0] && card.attachments?.items.length) : undefined;
  const selectedReferences: CanvasObjectRef[] = state ? [
    ...canvasSelection.value.targets.flatMap(target => {
      if (target.kind === 'group') return [target];
      const object = objectForCanvasItem(state, target.itemId);
      return object ? [object] : [];
    }),
    ...selectedFrameIds.map(id => ({ kind: 'frame' as const, id })),
    ...selectedConnectors.map(id => ({ kind: 'connector' as const, id })),
  ] : [];
  async function openCardReference(reference: string, valid: () => boolean, mode?: Parameters<OpenChatCard>[1], inline?: true) {
    requireSavedFrameDraft();
    const sourceProject = authority.current?.project.id, epoch = editorEpoch.current;
    const stillInSource = () => !frameDraft.current && valid() && authority.current?.project.id === sourceProject;
    const unchanged = () => stillInSource() && editorEpoch.current === epoch;
    const interrupted = "卡片引用打开已中断，请重试";
    if (composition.current || historyLock.current || historyCommand.current || pendingAction.current)
      throw new Error(interrupted);
    const target = await api.resolveCardReference(reference);
    if (!unchanged()) throw new Error(interrupted);
    if (target.availability === "deleted") throw new Error(inline ? "这张卡已删除" : "这张卡片已删除");
    if (target.availability === "not_found") throw new Error("找不到引用的卡片");
    if (target.projectId === sourceProject) {
      if (!(await flush()) || !unchanged()) throw new Error(interrupted);
      await refresh(sourceProject);
      if (!unchanged()) throw new Error(interrupted);
    } else if (!(await select(target.projectId, stillInSource))) {
      throw new Error(interrupted);
    }
    const currentTarget = () => {
      const current = authority.current;
      if (!frameDraft.current && valid() && current?.project.id === target.projectId) return current.cards.find(card => card.id === target.cardId);
    };
    if (!currentTarget()) throw new Error("找不到引用的卡片");
    if (mode !== "canvas" && !(await editCard(target.cardId, "body", { valid: () => !!currentTarget() }))) throw new Error(interrupted);
    requireSavedFrameDraft();
    const card = currentTarget();
    if (!card) throw new Error(interrupted);
    if (mode === "body") { layout.revealMain(); return; }
    if (mode === "canvas") revealCanvas();
    locateCardOnCanvas(target.projectId, card, { highlight: mode === 'canvas' });
  }
  function requireSavedFrameDraft() {
    if (frameDraft.current) throw new Error('请先保存分区修改，再打开画布对象引用');
  }
  function locateCanvasObject(live: ProjectState, target: CanvasObjectRef, retainSelection = false) {
    requireSavedFrameDraft();
    const projectId = live.project.id;
    const row = canvasObjectRows(live, target.kind).find(row => row.id === target.id);
    if (!row) throw new Error('这个画布对象已删除');
    awaitBodySelection.current = true;
    if (target.kind === 'group' || target.kind === 'frame' || target.kind === 'connector') {
      if (target.kind === 'frame') chooseFrame(target.id);
      else {
        setFrameSelection(null);
        clearConnectorSelection();
        canvasSelection.set({targets:target.kind === 'group' ? [{kind:'group',id:target.id}] : [],enteredGroupId:null});
        if (target.kind === 'connector') setSelectedConnector(target.id);
      }
      setCanvasLocation({projectId,target:{kind:target.kind,id:target.id},epoch:editorEpoch.current,generation:canvasSelection.generation()});
    } else if ('item' in row) {
      if (!retainSelection) {
        setFrameSelection(null);
        clearConnectorSelection();
        canvasSelection.set({ targets: [{ kind: 'item', itemId: row.item.id }], enteredGroupId: null });
      }
      setCanvasLocation({ projectId, target: { kind: target.kind, itemId: row.item.id, highlight: true },
        epoch: editorEpoch.current, generation: canvasSelection.generation() });
    }
    layout.revealMain();
    revealCanvas();
  }
  async function openChatObject(target: ContextTarget) {
    requireSavedFrameDraft();
    const projectId = authority.current?.project.id, epoch = editorEpoch.current;
    const interrupted = '暂时无法定位这个画布对象';
    if (!projectId || composition.current || historyLock.current || pendingAction.current || !(await flush())) throw new Error(interrupted);
    await refresh(projectId);
    const live = authority.current;
    if (live?.project.id !== projectId || editorEpoch.current !== epoch) throw new Error(interrupted);
    if (target.kind === 'image') {
      const itemId = live.images?.find(row => row.item.id === target.id)?.item.id ?? live.attachments?.find(row => row.id === target.id)?.target?.itemId;
      const image = live.images?.find(row => row.item.id === itemId);
      if (!image) throw new Error('这个画布对象已删除');
      locateCanvasObject(live, { kind: 'image', id: image.id }, true);
    } else locateCanvasObject(live, target);
  }
  async function openWorkspaceReference(reference: string, valid: () => boolean) {
    if (reference.startsWith('forkwise:card/')) return openCardReference(reference, valid);
    if (reference.startsWith('forkwise:pdf/')) {
      const { projectId, assetId } = parsePdfReference(reference);
      const opened = window.open('', '_blank');
      const outcome = await openCardAttachment({ projectId, assetId, origin: location.origin, opened,
        fetchImpl: async (input, options) => {
          const response = await fetch(input, options);
          if (valid()) return response;
          await response.body?.cancel();
          throw new Error('已取消打开引用');
        } });
      if (!outcome.ok) throw new Error(outcome.message);
      return;
    }
    const sourceProject = authority.current?.project.id, epoch = editorEpoch.current;
    const stillInSource = () => valid() && authority.current?.project.id === sourceProject;
    const unchanged = () => stillInSource() && editorEpoch.current === epoch;
    const interrupted = '画布对象引用打开已中断，请重试';
    requireSavedFrameDraft();
    if (composition.current || historyLock.current || historyCommand.current || pendingAction.current) throw new Error(interrupted);
    const target = await api.resolveObjectReference(reference);
    if (!unchanged()) throw new Error(interrupted);
    if (target.availability === 'deleted') throw new Error('这个画布对象已删除');
    if (target.availability === 'not_found') throw new Error('找不到引用的画布对象');
    if (target.projectId === sourceProject) {
      if (!(await flush()) || !unchanged()) throw new Error(interrupted);
      await refresh(sourceProject);
      if (!unchanged()) throw new Error(interrupted);
    } else if (!(await select(target.projectId, () => !frameDraft.current && stillInSource()))) {
      requireSavedFrameDraft();
      throw new Error(interrupted);
    }
    const live = authority.current;
    if (!valid() || live?.project.id !== target.projectId) throw new Error(interrupted);
    locateCanvasObject(live, target);
  }
  async function openSearch(reading: SearchReading, valid: () => boolean) {
    const projectId = authority.current?.project.id;
    if (!valid() || !projectId || composition.current || historyLock.current) return false;
    if (!(await shapeMove.flush()) || !(await connectorLabel.finish()) || !(await shapeText.finish())) return false;
    const identity = await api.cardIdentity(projectId, reading.result.cardId);
    if (!valid() || authority.current?.project.id !== projectId || identity.availability !== 'available' || identity.card.body.versionId !== reading.result.bodyVersion || identity.card.versionId !== reading.result.thoughtVersion) return false;
    const card = identity.card;
    if (bodyCard) { if (!(await editCard(card.id, 'body', { valid }))) return false; setSearchSeed(reading); setBodySearchReading(reading); }
    if (!valid() || authority.current?.project.id !== projectId) return false;
    revealCanvas();
    locateCardOnCanvas(projectId, card, { fromSearch: true });
    return true;
  }
  const following = useRef<{ projectId: string; generation: number; itemId: string } | null>(null);
  const keepBoard = useRef<number | null>(null);
  useEffect(() => {
    const selected = canvasSelection.current(), target = selected.targets[0], projectId = authority.current?.project.id;
    if (keepBoard.current === canvasSelection.generation() || !exclusiveItemId) return;
    if (!bodyCard || awaitBodySelection.current || canvasSelection.changeSource() === 'projection' ||
      selected.targets.length !== 1 || target?.kind !== 'item' || !projectId || composition.current || historyBlocked) return;
    const card = authority.current?.cards.find((c) => c.item.id === target.itemId);
    const generation = canvasSelection.generation(), epoch = editorEpoch.current;
    if (!card || card.id === bodyCard || (following.current?.projectId === projectId &&
      following.current.generation === generation && following.current.itemId === card.item.id)) return;
    const request = { projectId, generation, itemId: card.item.id };
    const valid = () => {
      const current = canvasSelection.current(), actual = current.targets[0];
      return authority.current?.project.id === request.projectId && canvasSelection.generation() === request.generation &&
        canvasSelection.changeSource() !== 'projection' && current.targets.length === 1 && actual?.kind === 'item' &&
        actual.itemId === request.itemId && !awaitBodySelection.current && !composition.current && !historyLock.current && !historyCommand.current;
    };
    const frame = requestAnimationFrame(() => {
      if (editorEpoch.current !== epoch || !valid()) return;
      following.current = request;
      void editCard(card.id, "body", { valid, followingSelection: true }).finally(() => {
        if (following.current === request) following.current = null;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [canvasSelection.value, bodyCard, historyBlocked, status]);
  useEffect(() => {
    let active = true;
    void authorizeLocalSession()
      .then(() => {
        if (active && !workspaceRevoked.current) setLocalSessionReady(true);
        return api.projects().catch((failure: unknown) => {
          const denied = failure instanceof MappingError && (failure.status === 401 || failure.status === 403);
          if (active && !workspaceRevoked.current && !denied) setWorkspaceAccess('project-list-unavailable');
          throw failure;
        });
      })
      .then(async (all) => {
        if (!active || workspaceRevoked.current) return;
        publishProjects(all);
        const id = new URLSearchParams(location.search).get("project");
        const first = all.find((p) => p.id === id) ?? all[0];
        if (first) {
          try {
            const value = await api.project(first.id);
            if (active && !workspaceRevoked.current) updateState(value);
          } catch (e) {
            if (active && !workspaceRevoked.current) setWorkspaceAccess('project-unavailable');
            throw e;
          }
        }
        if (active && !workspaceRevoked.current) {
          setWorkspaceAccess('ready');
          setStatus(scanRecovery() ? { key: 'recovery' } : savedLocally);
        }
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof MappingError && (e.status === 401 || e.status === 403)) revokeWorkspaceView();
        fail(e, true);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (
        Object.keys(drafts.current).length ||
        saving.current ||
        appearance.hasPending() ||
        cardLayout.hasPending() ||
        pose.hasPending()
        || texts.hasPending() || shapeText.hasPending() || shapeMove.hasPending() || strokeDraw.hasPending() || imageGeometry.hasPending() || imageInput.hasPending()
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      active = false;
      clearTimeout(timer.current);
      clearTimeout(maxTimer.current);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);
  const texts = useCanvasTexts(state, lockAtCompletion, selection, ids => { void shapeMove.flush().then(ok => ok && connectorLabel.finish()).then(ok => ok && shapeText.finish()).then(ok => { if (ok) { clearConnectorSelection(); setSelection(ids); } }); }, updateState, async () => await connectorLabel.finish() && await shapeText.finish() && await flush(),
    (command, receipt) => {
      if ((command.type === "text.transform" || command.type === "text.move") &&
        receipt.changedIds.length && receipt.projectId === authority.current?.project.id) {
        setTextUndo({ projectId: receipt.projectId, revision: receipt.revision });
      }
      cardDeletion.current?.acknowledge(command, receipt);
      selectionDeletion.current?.acknowledge(command, receipt);
    }, previewPoseAcks);
  function selectionRemoval(fromToolbar: boolean) {
    const snapshot = authority.current;
    if (!snapshot) return;
    const frame = snapshot.frames?.find(value => value.id === selectedFrameId);
    if (frame) return () => void action(deleteFrameCommand(snapshot, frame), () => setFrameSelection(null));
    if (selectedConnectors.length) {
      const line = snapshot.connectors?.find(value => value.id === selectedConnector);
      return line ? () => void afterConnectorLabel(line, connectorEdit.remove) : undefined;
    }
    const { targets } = canvasSelection.current();
    const target = targets[0];
    if (!target) return;
    if (targets.length === 1 && target.kind === 'item') {
      const card = snapshot.cards.find(value => value.item.id === target.itemId);
      if (card) return () => void removeCard(card.id);
      const text = snapshot.texts?.find(value => value.item.id === target.itemId);
      if (text) return () => void removeText(text.id);
      // 这三种对象的键盘事件仍由各自节点处理。
      if (fromToolbar) {
        const image = snapshot.images?.find(value => value.item.id === target.itemId);
        if (image) return imageGeometry.hasPending() ? undefined : () => imageGeometry.operate(image, 'delete');
        const shape = snapshot.shapes?.find(value => value.item.id === target.itemId);
        if (shape) return () => void removeShape(shape);
        const stroke = snapshot.strokes?.find(value => value.item.id === target.itemId);
        if (stroke) return () => void removeStroke(stroke);
      }
      if (!snapshot.videos?.some(value => value.item.id === target.itemId)) return;
    }
    return () => void deleteSelectedCanvas();
  }
  useEffect(() => {
    const remove = (event: KeyboardEvent) => {
      if (videoViewing?.display.full || event.key !== 'Delete' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || composition.current ||
        busy || historyBlocked || pendingAction.current || shapeText.session || connectorLabel.session ||
        texts.nodes.some(node => node.data.editing) || imageGeometry.cropping ||
        !(event.target instanceof Element) || !canvasVisible || !event.target.closest('.canvas, .canvas-video-layer') ||
        event.target.closest('input, textarea, [contenteditable=true], dialog, [role=dialog], [role=menu]')) return;
      // 多线没有批量删除入口，仍须拦住旧焦点上的 Delete。
      const run = selectionRemoval(false);
      if (!run && !selectedConnectors.length) return;
      event.preventDefault(); event.stopPropagation();
      run?.();
    };
    window.addEventListener('keydown', remove, true);
    return () => window.removeEventListener('keydown', remove, true);
  });
  const pastePointer = useRef<{ x: number; y: number } | null>(null);
  const pasteSequence = useRef<PasteSequence | null>(null);
  const pasteViewEpoch = useRef(0);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      pastePointer.current = { x: event.clientX, y: event.clientY };
    };
    const leave = () => { pastePointer.current = null; };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", move, true);
    document.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", move, true);
      document.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
    };
  }, []);
  const placementPress = useRef<{ pointerId: number; touch: boolean; x: number; y: number; placement: number } | null>(null);
  useEffect(() => canvasStore.subscribe((next, previous) => {
    if (next.transform.some((value, index) => value !== previous.transform[index])) {
      // 触屏轻点允许手指微移；一旦画布平移或缩放，即使回到原位也取消这次落点。
      if (placementPress.current?.touch) placementPress.current = null;
      pasteViewEpoch.current++;
      pasteSequence.current = null;
    }
  }), [canvasStore]);
  async function prepareSnapshot() {
    return await shapeMove.flush() && await connectorLabel.finish() && await shapeText.finish() && await texts.finish() &&
      await appearance.flush() && await cardLayout.flush() && await pose.flush() && await flush();
  }
  // Re-read after flushing. A layout barrier can leave later drafts queued even
  // when flush() completed the requested prefix successfully.
  const backupIssues = useRef(() => [] as string[]);
  useLayoutEffect(() => {
    backupIssues.current = () => {
      const issues = [];
      const id = authority.current?.project.id;
      if (saving.current || unconfirmed.current || conflictRef.current || composition.current ||
        closedDrafts.current.length || Object.keys(drafts.current).length || recoveries.length || recoveryError)
        issues.push('cards');
      if (mediaTasks.length || mediaQueue.hasUnconfirmed || imageInput.recoveries.length || imageInput.recoveryError ||
        pendingAction.current?.attachmentReadFailed || (id && (imageGeometry.hasPending(id) || imageInput.hasPending(id) ||
          imageGeometry.cropping?.projectId === id))) issues.push('media');
      if (pendingAction.current || preparingActions.current || historyCommand.current || historyLock.current ||
        pose.hasPending() || shapeMove.hasPending() || texts.hasPending() || texts.hasMove() || shapeText.hasPending() ||
        appearance.hasPending() || cardLayout.hasPending() || frameDrag.current || frameDraft.current ||
        canvasMove.hasPointerGesture() || videoResize.hasGesture() || frameMove.hasGesture() || groupGeometry.hasGesture() ||
        strokeDraw.hasPending() || connectorCreate.hasPending() || connectorEdit.hasPending() || connectorLabel.hasPending() ||
        labelPositionPreview.current.size || connectorCreate.hasWorkspaceRecovery || strokeRecoveries.length ||
        connectorLabel.recoveries.some(record => record.value.purpose !== 'preserved-remote') ||
        strokeRecoveryError || shapeRecoveryError || shapeTextRecoveryError || connectorLabel.recoveryError ||
        shapeRecoveries.length || shapeTextRecoveries.length || texts.hasWorkspaceRecovery) issues.push('canvas');
      return issues;
    };
  });
  async function prepareBackup() {
    const finished = await prepareSnapshot();
    const issues = backupIssues.current();
    return !finished && !issues.length ? ['canvas'] : issues;
  }
  function selectCopies(projectId: string, objectCopyIds: CopyRef[], connectorCopyIds: string[]) {
    const latest = authority.current;
    if (!latest || latest.project.id !== projectId) return;
    canvasSelection.set(copiedSelection(latest, objectCopyIds));
    const frames = objectCopyIds.filter(v => v.kind === "frame").map(v => v.copyId);
    setFrameSelection(frames.length ? { projectId, ids: frames, generation: canvasSelection.generation() } : null);
    keepBoard.current = canvasSelection.generation();
    setSelectedConnectors(connectorCopyIds);
  }
  async function copySelection() {
    if (!(await prepareSnapshot())) return;
    const current = authority.current;
    if (!current) return;
    const captured = captureClipboard(current, canvasSelection.current(), selectedConnectors, selectedFrameIds);
    if (!captured) return;
    let document = captured.document;
    try {
      const assets = await Promise.all(clipboardAssetIds(document).map(id => api.asset(current.project.id, id)));
      const library = clipboardLibrary(current, document, assets);
      if (library) document = { ...document, library };
    } catch (error) {
      fail(error instanceof Error ? error : new Error("无法读取复制所需的标签或媒体，原对象未改变"));
      return;
    }
    try {
      await writeCanvasClipboard(captured.text, { ...document, sourceProjectId: current.project.id });
    } catch {
      fail(new Error("无法写入剪贴板，原对象未改变"));
    }
  }
  // 先写系统剪贴板，成功后才提交剪切；提交失败时把剪贴板降级为普通副本，避免留下无法判定的剪切信封。
  async function writeCanvasClipboard(text: string, document: unknown) {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": new Blob([text], { type: "text/plain" }),
      [CANVAS_CLIPBOARD_TYPE]: new Blob([JSON.stringify(document)], { type: CANVAS_CLIPBOARD_TYPE }),
    })]);
  }
  async function cutSelection() {
    // 剪贴板一旦写入就代表用户意图；历史或保存未收口时不抢写，避免留下没有服务端记录的剪切信封。
    if (busy || historyBlocked || composition.current || !!pendingAction.current) return;
    if (!(await prepareSnapshot())) return;
    const current = authority.current;
    if (!current) return;
    const captured = captureClipboard(current, canvasSelection.current(), selectedConnectors, selectedFrameIds);
    if (!captured || captured.document.objects.some(value => value.kind === 'video')) return;
    let document = captured.document;
    try {
      const assets = await Promise.all(clipboardAssetIds(document).map(id => api.asset(current.project.id, id)));
      const library = clipboardLibrary(current, document, assets);
      if (library) document = { ...document, library };
    } catch (error) {
      fail(error instanceof Error ? error : new Error("无法读取剪切所需的标签或媒体，原对象未改变"));
      return;
    }
    const cutId = crypto.randomUUID();
    let command: Command;
    try {
      command = captureCutCommand(current, { commandId: crypto.randomUUID(), projectId: current.project.id, cutId,
        itemIds: captured.scope.items, groupIds: captured.scope.groups, frameIds: captured.scope.frames });
    } catch (error) {
      fail(error instanceof Error ? error : new Error("无法确定剪切范围，原对象未改变"));
      return;
    }
    const envelope = { ...document, cut: { cutId, sourceProjectId: current.project.id } };
    try {
      await writeCanvasClipboard(captured.text, envelope);
    } catch {
      fail(new Error("无法写入剪贴板，原对象未改变"));
      return;
    }
    cutJournal.write({ projectId: current.project.id, cutId, phase: 'clipboard-written', command });
    const done = await action(command);
    if (done) { cutJournal.clear(); return; }
    // action 可能在失败时重新挂起同一请求；用惰性读取避开上面的空值收窄。
    const stillPending = () => pendingAction.current?.command.commandId === command.commandId;
    if (!stillPending()) {
      // 明确拒绝：原件未动，剪贴板退回普通副本，避免下次粘贴读到不存在的剪切记录。
      cutJournal.clear();
      try { await writeCanvasClipboard(captured.text, { ...document, sourceProjectId: current.project.id }); } catch { /* 原剪贴板保留，粘贴时会明确拒绝 */ }
    }
  }
  async function duplicateSelection() {
    if (!(await prepareSnapshot())) return;
    const current = authority.current;
    if (!current) return;
    const plan = duplicatePlan(current, canvasSelection.current(), selectedConnectors, selectedFrameIds);
    if (!plan) return;
    await action(plan.command, () => selectCopies(current.project.id, plan.objectCopyIds, plan.connectorCopyIds));
  }
  function pasteDrop(atCursor: boolean) {
    const box = canvasStore.getState().domNode?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    // 侧栏、平移与缩放都可能在指针静止时改变指针对应的画布位置。
    const client = pasteClientPoint(box, atCursor ? pastePointer.current : null);
    const drop = flow.screenToFlowPosition(client, { snapToGrid: false });
    const viewport = flow.getViewport();
    return { drop, dropKey: `${drop.x}:${drop.y}`, viewportKey: `${viewport.x}:${viewport.y}:${viewport.zoom}:${box.x}:${box.y}:${box.width}:${box.height}` };
  }
  async function pasteSnapshot(raw: string, projectId: string) {
    if (authority.current?.project.id !== projectId || !(await prepareSnapshot())) return;
    const current = authority.current;
    if (!current || current.project.id !== projectId) return;
    let document: ReturnType<typeof parseClipboard>;
    try { document = parseClipboard(raw); }
    catch (error) { fail(error instanceof Error ? error : new Error("无法读取这份画布剪贴板，原内容未改变")); return; }
    const cut = document.cut;
    // D467 的恢复口径只覆盖跨项目剪切的目标粘贴；普通副本与回源项目的粘贴不写恢复记录。
    const crossProjectCut = !!cut && cut.sourceProjectId !== current.project.id;
    // 按请求类别阻断：未确认的跨项目粘贴不能生成第二个请求，普通粘贴不受影响。
    if (crossProjectCut && pasteJournal.read(current.project.id)) {
      fail(new Error("上一次跨项目粘贴尚未确认，请刷新页面确认后再粘贴"));
      return;
    }
    const sameProject = (cut?.sourceProjectId ?? document.sourceProjectId) === current.project.id;
    const target = pasteDrop(!sameProject || preferences?.pasteAtCursor !== false);
    if (!target) return;
    const step = nextPaste(pasteSequence.current, { projectId: current.project.id, clipboard: raw, drop: target.dropKey, viewport: target.viewportKey });
    const viewEpoch = pasteViewEpoch.current;
    const pasted = (objects: CopyRef[], connectors: string[]) => {
      // 粘贴回执抵达前可能已平移或缩放，即使视图又回到原处也要重新起算。
      if (pasteViewEpoch.current === viewEpoch) pasteSequence.current = step.sequence;
      selectCopies(current.project.id, objects, connectors);
    };
    if (cut && cut.sourceProjectId === current.project.id) {
      // 同项目按 D466 读取本项目的剪切资格；仍可首次搬动时恢复原对象身份与有效外线。
      const stillCurrent = () => authority.current?.project.id === projectId && !projectSelectionLock.current && !workspaceRevoked.current;
      let view: { state: string; revision: number };
      try { view = await api.cutState(current.project.id, cut.cutId); }
      catch (error) {
        if (!stillCurrent()) return;
        fail(error instanceof MappingError && error.code === 'CUT_NOT_FOUND'
          ? new Error("剪切记录已不可用，未粘贴任何内容")
          : error instanceof MappingError && ['PROJECT_FORBIDDEN', 'UNAUTHORIZED', 'UNTRUSTED_PRINCIPAL'].includes(error.code)
            ? new Error("无法确认剪切资格，未粘贴任何内容")
            : error instanceof Error ? error : new Error("无法确认剪切资格"));
        return;
      }
      if (!stillCurrent()) return;
      if (view.state === 'eligible') {
        const translation = pasteTranslation(clipboardCenter(document, 'move'), target.drop, step.index);
        const command = { commandId: crypto.randomUUID(), projectId: current.project.id, type: "canvas.paste-cut",
          expected: { cut: cut.cutId, cutRevision: view.revision },
          payload: { cutId: cut.cutId, translation } } as Command;
        await action(command, () => pasted(restoredCopyRefs(document), []));
        return;
      }
    }
    // 异项目粘贴只读冻结快照，不查询源项目状态：AC1／AC3 要求目标动作与源项目各自独立。
    // 源记录缺失或无权访问都不阻止目标写入；权限由目标项目的 execute 承担。
    const translation = pasteTranslation(clipboardCenter(document, sameProject ? 'copy' : 'legacy'), target.drop, step.index);
    const plan = pastePlan(current.project.id, document, translation);
    await action(plan.command, () => pasted(plan.objectCopyIds, plan.connectorCopyIds),
      crossProjectCut ? {
        persist: (value: Command) => pasteJournal.write(current.project.id, value),
        onCommitted: () => pasteJournal.clear(current.project.id, plan.command.commandId),
        onRejected: (error: unknown, attempt: PasteAttempt) => {
          if (pasteNotCommitted(error, attempt)) pasteJournal.clear(current.project.id, plan.command.commandId);
        },
      } : undefined);
  }
  async function pastePlainText(text: string) {
    const current = authority.current;
    if (!current || !text) return;
    const share = extractVideoShare(text);
    if (share) {
      await addVideo(share, "paste");
      return;
    }
    const canvas = document.querySelector(".canvas .react-flow");
    const box = canvas instanceof HTMLElement ? canvas.getBoundingClientRect() : null;
    const point = box ? flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: 0, y: 0 };
    await action({ commandId: crypto.randomUUID(), projectId: current.project.id, type: "thought.create", expected: null,
      payload: { id: crypto.randomUUID(), title: "", text, x: point.x - 140, y: point.y - 80 } });
  }
  async function pasteSelection() {
    const projectId = authority.current?.project.id;
    if (!projectId) return;
    try {
      const items = await navigator.clipboard.read();
      const item = items.find(value => value.types.includes(CANVAS_CLIPBOARD_TYPE));
      if (!item) { fail(new Error("剪贴板里没有画布副本")); return; }
      await pasteSnapshot(await (await item.getType(CANVAS_CLIPBOARD_TYPE)).text(), projectId);
    } catch (error) {
      fail(error instanceof Error ? error : new Error("无法读取这份画布剪贴板，原内容未改变"));
    }
  }
  useEffect(() => {
    const editing = (target: EventTarget | null) => target instanceof Element &&
      !!target.closest(".agent-chat, [data-chat-layout-control], .body-editor, input, textarea, [contenteditable=true], dialog, [role=dialog], [role=menu]");
    const keydown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.repeat || event.isComposing || event.keyCode === 229) return;
      const key = event.key.toLowerCase();
      if (key !== "c" && key !== "d" && key !== "x") return;
      if (!canvasVisible || workspaceModalOpen() || editing(event.target) || busy || historyBlocked || composition.current || pendingAction.current) return;
      const current = authority.current;
      if (!current) return;
      const canAct = key === "x"
        ? canCutSelection(current, canvasSelection.current(), selectedConnectors, selectedFrameIds)
        : canCopySelection(current, canvasSelection.current(), selectedConnectors, selectedFrameIds);
      if (!canAct) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "x") void cutSelection(); else if (key === "c") void copySelection(); else void duplicateSelection();
    };
    const paste = (event: ClipboardEvent) => {
      if (!canvasVisible || workspaceModalOpen() || !canvasPasteAllowed(event) || busy || historyBlocked || composition.current || pendingAction.current) return;
      const projectId = authority.current?.project.id;
      if (!projectId) return;
      const data = event.clipboardData;
      const raw = data?.getData(CANVAS_CLIPBOARD_TYPE);
      if (raw) { event.preventDefault(); event.stopPropagation(); void pasteSnapshot(raw, projectId); return; }
      if (!data || data.files.length || data.types.includes("text/html")) return;
      const text = data.getData("text/plain");
      if (!text) return;
      event.preventDefault();
      event.stopPropagation();
      void (async () => {
        try {
          const items = await navigator.clipboard.read();
          const item = items.find(value => value.types.includes(CANVAS_CLIPBOARD_TYPE));
          if (item && await navigator.clipboard.readText() === text) {
            const snapshot = await (await item.getType(CANVAS_CLIPBOARD_TYPE)).text();
            if (authority.current?.project.id === projectId) await pasteSnapshot(snapshot, projectId);
            return;
          }
        } catch { /* Route the original event text if the async clipboard read is unavailable. */ }
        if (authority.current?.project.id === projectId) await pastePlainText(text);
      })();
    };
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("paste", paste, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("paste", paste, true);
    };
  });
  // 未确认的剪切在下次加载时用原 commandId 与 expected 重试；粘贴路径不补做剪切。
  const cutRecovery = useRef<string | null>(null);
  useEffect(() => {
    const id = state?.project.id;
    if (!id) return;
    const pending = cutJournal.read();
    if (!pending || pending.projectId !== id || cutRecovery.current === pending.cutId || pendingAction.current) return;
    cutRecovery.current = pending.cutId;
    void (async () => {
      const done = await action(pending.command, undefined, { sealed: true });
      if (done || pendingAction.current?.command.commandId !== pending.command.commandId) cutJournal.clear();
    })();
  }, [state?.project.id]);
  // 目标粘贴的结果未知时，刷新后按原 commandId 与原载荷重放；只有交易内的拒绝才结束尝试。
  const pasteRecovery = useRef<string | null>(null);
  useEffect(() => {
    const id = state?.project.id;
    if (!id) return;
    const pending = pasteJournal.read(id);
    if (!pending || pasteRecovery.current === pending.command.commandId || pendingAction.current) return;
    pasteRecovery.current = pending.command.commandId;
    void (async () => {
      setBusy(true);
      setStatus("正在确认未完成的粘贴…");
      try {
        await api.execute(pending.command);
        // 已确认提交：先清记录；后面只是重新读取画面。
        pasteJournal.clear(id, pending.command.commandId);
        try { await refresh(id); setStatus(savedLocally); setError(""); }
        catch (error) { fail(error); }
      } catch (error) {
        if (pasteNotCommitted(error, 'replay')) {
          pasteJournal.clear(id, pending.command.commandId);
          try { await refresh(id); } catch { /* 拒绝已明确，画面读取失败不改变结论 */ }
        }
        fail(error);
      } finally {
        setBusy(false);
      }
    })();
  }, [state?.project.id]);
  const canvasMove = useCanvasMove(state, canvasSelection.value, (prepare, done, intent, discard) => texts.enqueueGeometry(async () => {
    if (!(await shapeMove.flush())) throw new Error("请先确认形状布局保存，整组移动意图仍保留");
    return prepare();
  }, done, intent, discard), previewPoseAcks);
  const videoResize = useVideoResize(state?.project.id, () => flow.getZoom(), (projectId, video, resized) =>
    new Promise<void>(settle => {
      const command: Extract<Command, { type: 'video.resize' }> = {
        type: 'video.resize', commandId: crypto.randomUUID(), projectId, expected: video.item.versionId,
        payload: { id: video.id, pose: resized },
      };
      texts.enqueueGeometry(async () => command, settle, { targets: [{
        kind: 'video', id: video.id, itemId: video.item.id, poseVersionId: video.item.versionId,
        pose: video.item.pose, x: resized.x, y: resized.y,
      }] }, settle);
    }));
  const frameMove = useFrameMove({ state, trackEdge: edgeScroll.track, blocked: busy || historyBlocked || composition.current || !!pendingAction.current,
    point: client => flow.screenToFlowPosition(client, { snapToGrid: false }),
    execute: async (command, done, snapshot) => {
      const confirmed = await action(command, undefined, { onSettled: done, ...(command.type === 'frame.resize' ? {
        beforeSubmit: async () => {
          try {
            const projected = await previewPoseAcks.project(snapshot, new Set(spatialItems(snapshot).map(value => value.item.id)));
            if (authority.current?.project.id !== command.projectId) return false;
            if (projected !== snapshot && !sameFrameResizeMembership(snapshot, projected, command.payload.id, command.payload.pose)) {
              fail(new Error('卡片布局已更新，请重新预览分区范围'));
              return false;
            }
            return true;
          } catch (failure) { fail(failure); return false; }
        },
      } : {}) });
      if (!confirmed && pendingAction.current?.command.commandId !== command.commandId) done();
    } });
  const groupGeometry = useGroupGeometry({ state, selection: canvasSelection.value, current: () => authority.current,
    generation: canvasSelection.generation, zoom: () => flow.getZoom(), lock: setGroupGeometryLocked, fail,
    blocked: busy || historyBlocked || composition.current || !!pendingAction.current || canvasMove.dragging || pose.dragging ||
      shapeMove.dragging || imageGeometry.dragging || imageGeometry.hasPending(state?.project.id) || texts.hasMove() || !!shapeText.session || !!connectorLabel.session,
    flush: async () => await shapeMove.flush() && await connectorLabel.finish() && await shapeText.finish() && await texts.finish() &&
      await appearance.flush() && await cardLayout.flush() && await pose.flush() && await flush(),
    execute: (command, done, guard) => action(command, done, { beforeSubmit: guard }) });
  function canvasDragPoint(event: MouseEvent | TouchEvent) {
    const pointer = 'touches' in event ? event.touches[0] ?? event.changedTouches[0] : event;
    return pointer ? flow.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY }, { snapToGrid: false }) : undefined;
  }
  function beginCanvasNodeDrag(event: MouseEvent | TouchEvent, node: { id: string; position: Position; type?: string | undefined }) {
    canvasSelection.beginDrag(node.id);
    const point = canvasMove.point(node.id, node.position, canvasDragPoint(event), 'touches' in event);
    if (canvasMove.start(node.id, true)) { canvasMove.drag(point); return; }
    if (canvasSelection.hasDirectStroke()) return;
    if (node.type === 'canvasShape') { shapeMove.start(node.id); shapeMove.preview(node.id, point); return; }
    if (texts.startMove(node.id)) { texts.previewMove(node.id, point); return; }
    const card = authority.current?.cards.find(value => value.item.id === node.id);
    if (card && startMove(authority.current!.project.id, card)) previewMove(point, 'altKey' in event && event.altKey);
  }
  const memberAddition = state ? groupMemberAddition(state,canvasSelection.value) : null;
  async function createSelectedGroup(addToExisting = false) {
    const snapshot = authority.current;
    if (!snapshot || busy || historyBlocked || composition.current || pendingAction.current) return;
    const selected = canvasSelection.current();
    const itemIds = selectedItemIds(snapshot, selected);
    if (snapshot.videos?.some(video => itemIds.includes(video.item.id))) return;
    const addition = addToExisting ? groupMemberAddition(snapshot, selected) : null;
    if (addToExisting && !addition) return;
    const intent = addition ? {...addition,commandId:crypto.randomUUID()} : createGroupCommand(snapshot, selected);
    const generation = canvasSelection.generation();
    await action(intent, () => {
      canvasSelection.set({ targets: [{ kind: 'group', id: intent.payload.id }], enteredGroupId: null });
      clearConnectorSelection();
    }, { beforeSubmit: () => authority.current?.project.id === intent.projectId && canvasSelection.generation() === generation });
  }
  async function ungroupSelectedGroups() {
    const snapshot = authority.current;
    if (!snapshot || busy || historyBlocked || composition.current || pendingAction.current) return;
    const selected = canvasSelection.current(), members = selectedItemIds(snapshot, selected);
    const command = ungroupSelectionCommand(snapshot, selected), generation = canvasSelection.generation();
    if (!command) return;
    await action(command, () => canvasSelection.set({ targets: members.map(itemId => ({ kind: 'item', itemId })), enteredGroupId: null }),
      { beforeSubmit: () => authority.current?.project.id === command.projectId && canvasSelection.generation() === generation });
  }
  async function createSelectedFrame() {
    const snapshot = authority.current;
    if (!snapshot || busy || historyBlocked || composition.current || pendingAction.current) return;
    const command = createFrameSelectionCommand(snapshot, canvasSelection.current());
    if (!command) return;
    const generation = canvasSelection.generation();
    await action(command, () => { chooseFrame(command.payload.id); setFrameTool(false); },
      { beforeSubmit: async () => {
        const itemIds = new Set(Object.keys(command.expected.poses));
        try {
          const projected = await previewPoseAcks.project(snapshot, itemIds);
          if (authority.current?.project.id !== command.projectId || canvasSelection.generation() !== generation) return false;
          const pose = frameSelectionRect(projected, itemIds);
          if (!pose) return false;
          command.payload.pose = pose;
          return true;
        } catch (failure) { fail(failure); return false; }
      } });
  }
  async function deleteSelectedCanvas(groupId?: string) {
    const snapshot = authority.current;
    if (!snapshot || busy || historyBlocked || composition.current || pendingAction.current || selectionDeletion.current) return;
    const selected = canvasSelection.current(), target = selected.targets[0];
    if (groupId && (selected.targets.length !== 1 || target?.kind !== 'group' || target.id !== groupId)) return;
    const intent = captureSelectionDeletion(snapshot, selected, previewPoseAcks), generation = canvasSelection.generation();
    if (!intent) { fail(new Error('请等待完整对象与归属投影，再明确删除选区')); return; }
    selectionDeletion.current = intent;
    cardLayout.acknowledgePending(intent.acknowledge);
    const command: Command = groupId ? { commandId: intent.command.commandId, projectId: intent.command.projectId, type: 'group.delete', payload: { id: groupId },
      expected: { group: intent.command.expected.groups[groupId]!, parentContainment: intent.command.expected.containment[snapshot.groups!.find(group => group.id === groupId)!.itemId],
        containment: Object.fromEntries(Object.entries(intent.command.expected.containment).filter(([id]) => snapshot.groups!.find(group => group.id === groupId)!.memberItemIds.includes(id)).map(([id, version]) => [id, version!])),
        endpoints: intent.command.expected.endpoints, items: intent.command.expected.items, connectors: intent.command.expected.connectors } } : intent.command;
    try {
      await action(command, undefined, { beforeSubmit: () => {
        if (selectionDeletion.current !== intent || authority.current?.project.id !== intent.command.projectId || canvasSelection.generation() !== generation) return false;
        if (!intent.seal()) { fail(new Error('删除依据缺少确切保存确认，请重新明确删除选区')); return false; }
        return true;
      } });
    } finally { if (selectionDeletion.current === intent) selectionDeletion.current = null; }
  }
  async function applyLayer(operation: LayerOperation) {
    const snapshot = authority.current;
    if (!snapshot || busy || historyBlocked || composition.current || pendingAction.current || selectionDeletion.current ||
      shapeText.session || connectorLabel.session || texts.hasPending() || imageGeometry.cropping) return;
    const ids = layerItemIds(snapshot, selectedItemIds(snapshot, canvasSelection.current()));
    if (!ids.length) return;
    const items = layerItems(snapshot);
    if (ids.some(id => !items.some(value => value.itemId === id))) return;
    const command: Extract<Command, { type: 'canvas.layer' }> = {
      commandId: crypto.randomUUID(),
      projectId: snapshot.project.id,
      type: 'canvas.layer',
      expected: Object.fromEntries(items.map(value => [value.itemId, value.item.versionId])),
      payload: { itemIds: ids, operation },
    };
    const generation = canvasSelection.generation(), hold = { projectId: command.projectId, generation };
    // 属性容器：闭包写入须在 await 之后仍按声明类型读取。
    const before = { ids: undefined as string[] | undefined };
    setLayerHold(hold);
    const applied = await action(command, undefined, { beforeSubmit: () => {
      const current = authority.current;
      if (!current || current.project.id !== command.projectId || canvasSelection.generation() !== generation) return false;
      const fresh = layerItems(current),
        freshIds = layerItemIds(current, selectedItemIds(current, canvasSelection.current()));
      if (freshIds.length !== ids.length || freshIds.some((id, index) => id !== ids[index])) return false;
      command.expected = Object.fromEntries(fresh.map(value => [value.itemId, value.item.versionId]));
      before.ids = fresh.map(value => value.itemId);
      return true;
    } });
    const current = authority.current,
      after = applied && current ? layerItems(current).map(value => value.itemId) : null,
      beforeIds = before.ids;
    const reordered = !!beforeIds && !!after &&
      (after.length !== beforeIds.length || after.some((id, index) => id !== beforeIds[index]));
    if (!reordered) setLayerHold(value => value === hold ? null : value);
  }
  function isDirectItem(itemId: string) {
    const selected = canvasSelection.current(), target = selected.targets[0];
    return selected.targets.length === 1 && target?.kind === 'item' && target.itemId === itemId;
  }
  async function removeText(id: string) {
    const snapshot = authority.current, text = snapshot?.texts?.find(value => value.id === id);
    if (!snapshot || !text || !isDirectItem(text.item.id) || busy || historyBlocked || composition.current || pendingAction.current || selectionDeletion.current) return;
    const facts = captureMemberDeletion(snapshot, text), intent = captureSelectionDeletion(snapshot, { targets: [{ kind: 'item', itemId: text.item.id }], enteredGroupId: null }, previewPoseAcks);
    if (!facts || !intent) return;
    const generation = canvasSelection.generation();
    const command: Extract<Command, { type: 'text.delete' }> = { commandId: intent.command.commandId, projectId: snapshot.project.id, type: 'text.delete',
      expected: { text: text.versionId, pose: text.item.versionId, ...facts }, payload: { id } };
    selectionDeletion.current = intent;
    try {
      await action(command, undefined, { beforeSubmit: () => {
        if (selectionDeletion.current !== intent || authority.current?.project.id !== command.projectId || canvasSelection.generation() !== generation || !intent.seal()) return false;
        const expected = intent.command.expected.items[text.item.id]!;
        if (expected.kind !== 'text') return false;
        command.expected.text = expected.text; command.expected.pose = expected.pose; return true;
      } });
    } finally { if (selectionDeletion.current === intent) selectionDeletion.current = null; }
  }
  function memberAction(itemId: string) {
    return singleItemId === itemId && state?.containment?.some(value => value.id === itemId && value.parent?.kind === 'group')
      ? () => { void releaseSelectedMember(itemId); } : undefined;
  }
  async function releaseSelectedMember(itemId: string) {
    const snapshot = authority.current, selected = canvasSelection.current(), target = selected.targets[0];
    if (!snapshot || selected.targets.length !== 1 || target?.kind !== 'item' || target.itemId !== itemId) return;
    const command = removeMemberCommand(snapshot, itemId), generation = canvasSelection.generation();
    if (command) await action(command, undefined, { beforeSubmit: () => authority.current?.project.id === command.projectId && canvasSelection.generation() === generation });
  }
  async function ungroupSelected(id: string) {
    const snapshot = authority.current, selected = canvasSelection.current(), target = selected.targets[0];
    if (!snapshot || selected.targets.length !== 1 || target?.kind !== 'group' || target.id !== id) return;
    const command = ungroupCommand(snapshot, id), members = snapshot.groups!.find(group => group.id === id)!.memberItemIds;
    const generation = canvasSelection.generation();
    if (command) await action(command, () => canvasSelection.set({ targets: members.map(itemId => ({ kind: 'item', itemId })), enteredGroupId: null }),
      { beforeSubmit: () => authority.current?.project.id === command.projectId && canvasSelection.generation() === generation });
  }
  useEffect(() => {
    const groupShortcut = (event: KeyboardEvent) => {
      if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'g' ||
        event.defaultPrevented || event.isComposing || event.keyCode === 229 || composition.current ||
        busy || historyBlocked || pendingAction.current || texts.hasPending() || shapeText.session || connectorLabel.session ||
        texts.nodes.some(node => node.data.editing) || imageGeometry.cropping ||
        !(event.target instanceof Element) || !canvasVisible || !event.target.closest('.canvas, .canvas-video-layer') ||
        event.target.closest('input, textarea, [contenteditable=true], dialog, [role=dialog], [role=menu]')) return;
      if (!authority.current) return;
      const selected = canvasSelection.current(), target = selected.targets[0];
      if (event.shiftKey) {
        if (selected.targets.length !== 1 || target?.kind !== 'group') return;
        event.preventDefault(); event.stopPropagation(); void ungroupSelected(target.id);
      } else {
        if (selected.targets.length < 2) return;
        event.preventDefault(); event.stopPropagation(); void createSelectedGroup();
      }
    };
    window.addEventListener('keydown', groupShortcut, true);
    return () => window.removeEventListener('keydown', groupShortcut, true);
  });
  const layerSelection = useMemo(() => state ? layerItemIds(state, flowSelection) : [], [state, flowSelection]);
  const pureCardSelection = canvasSelection.value.targets.length > 0 && canvasSelection.value.targets.every(target =>
    target.kind === 'item' && !!state?.cards.some(card => card.item.id === target.itemId));
  const raiseSelectedCards = !exportVisual && pureCardSelection && !layerHoldActive;
  const ranks = useMemo(() => state ? canvasRanks(state, selection, { temporaryRaise: raiseSelectedCards }) : new Map<string, number>(),
    [state, selection, raiseSelectedCards]);
  const runLayer = useRef(applyLayer);
  useLayoutEffect(() => { runLayer.current = applyLayer; });
  const layerBlocked = busy || historyBlocked || !!pendingAction.current || composition.current || !!shapeText.session ||
    !!connectorLabel.session || !!imageGeometry.cropping || texts.hasPending();
  const availability = useMemo(() => state && layerSelection.length ? layerAvailability(state, layerSelection) : undefined,
    [state, layerSelection]);
  const layerProps: LayerMenuProps | undefined = useMemo(() => availability && ({
    availability, blocked: layerBlocked, apply: operation => { void runLayer.current(operation); },
  }), [availability, layerBlocked]);
  function annotationTargetAvailable() {
    return authority.current?.project.id === attachmentPick?.projectId && !busy && !historyBlocked &&
      !historyLock.current && !historyCommand.current && !composition.current && !pendingAction.current &&
      !connectorCreate.hasPending();
  }
  function annotationAction(itemId: string) {
    if (!state || exclusiveItemId !== itemId) return;
    const row = state.attachments?.find(value => value.id === itemId);
    const blocked = busy || historyBlocked || composition.current || !!pendingAction.current;
    if (row?.target) {
      const target = [...state.cards, ...(state.images ?? [])].find(value => value.item.id === row.target?.itemId);
      if (!target) return;
      return <button disabled={blocked} title={tooltips ? ui('附着到：{0}', "title" in target ? target.title || ui("未命名卡片") : ui("图片")) : undefined} onClick={() => {
        void action({ commandId: crypto.randomUUID(), projectId: state.project.id, type: "attachment.detach",
          expected: { attachment: row.versionId, target: { itemId: target.item.id, versionId: target.item.versionId } },
          payload: { itemId } });
      }}>{ui("解除附着")}</button>;
    }
    return <button disabled={blocked} aria-pressed={attachmentPick?.itemId === itemId} onClick={event => {
      if (attachmentPick) { setAnnotationPick(null); return; }
      if (state.containment?.find(value => value.id === itemId)?.parent) {
        setError("该批注在框架或组合内，需先移出");
        return;
      }
      if (!chooseSelectionTool()) return;
      setError("");
      setAnnotationPick({ projectId: state.project.id, itemId, trigger: event.currentTarget });
    }}>{state.images?.some(image => image.item.id !== itemId) ? ui("附着到卡片或图片") : ui("附着到卡片")}</button>;
  }
  const attachmentPreview = state ? attachmentPreviewPositions(state, { pose: pose.positions, canvas: canvasMove.positions, frame: frameMove.positions, geometry: {...imageGeometry.poses,...groupGeometry.poses} }) : {};
  const textNodes = texts.nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      singleSelection: node.data.singleSelection && singleItemId === node.id,
      annotation: annotationAction(node.id),
      removeFromGroup: memberAction(node.id),
      remove: singleItemId === node.id ? () => { void removeText(node.data.value.id); } : undefined,
      layer: layerProps,
      edit: () => {
        const projectId = authority.current?.project.id, epoch = ++editorEpoch.current;
        const stillCurrent = () => authority.current?.project.id === projectId && editorEpoch.current === epoch;
        void shapeMove.flush().then(ok => ok && stillCurrent() && connectorLabel.finish())
          .then(ok => ok && stillCurrent() && shapeText.finish()).then(ok => { if (ok && stillCurrent()) node.data.edit(); });
      },
      moveDisabled: strokeSelected || node.data.moveDisabled || busy || historyBlocked || pose.pending || shapeMove.pending || shapeMove.dragging || !!shapeText.session,
      move: (dx: number, dy: number) => {
        if (strokeSelected || busy || historyBlocked || pose.pending || node.data.moveDisabled) return;
        if (canvasMove.start(node.id)) {
          canvasMove.finish({ x: node.data.value.item.pose.x + dx, y: node.data.value.item.pose.y + dy });
        } else node.data.move(dx, dy);
      },
    },
  }));
  function closeWritingBoard() {
    if (composition.current) return;
    editorEpoch.current++;
    breakBodyGroup(); persistDrafts(); void flush();
    bodyBinding.current = null; setDeletedBody(null); setBodyCard(null); setMainView("board"); setSearchSeed(null); setBodySearchReading(null);
  }
  const attachmentWriteBlocked = busy || historyBlocked || !!pendingAction.current || attachmentProjectSwitches > 0;
  function addAttachment(projectId: string, targetId: string, assetId: string, name: string, uploadTarget?: Card) {
    const current = authority.current;
    const target = current?.project.id === projectId ? current.cards.find(value => value.id === targetId) : uploadTarget;
    if (!target) return;
    return action({ commandId: crypto.randomUUID(), projectId, type: 'card.attachment.add',
      expected: { attachments: target.attachments?.versionId ?? null },
      payload: { id: target.id, assetId, name } });
  }
  const actionBinding: CardActionBinding = {
    projectId: state?.project.id,
    actions: {
      onChatSource: (_card, source) =>{
        if (source.projectId !== authority.current?.project.id) {setError('来源对话属于其他项目。');return;}
        setChatSource({origin:source,key:crypto.randomUUID()});
        if (!layout.value.visible) layout.toggle(); else if (!layout.chatVisible) layout.switchPane();
      },
      onExternalCandidateSource: (card) => void openExternalCandidateSource(state!.project.id, card.id),
      onTitle: (card, value) => change("title", card, value),
      onFinish: (card) => {
        if (!composition.current) {
          editorEpoch.current++;
          setEditing(null);
          if (titleGroup.current?.created && titleGroup.current.cardId === card.id && toolLock) setPlacing(true);
          titleGroup.current = null;
          void flush();
        }
      },
      onEdit: (card, origin) => void editCard(card.id, "title", { origin }),
      onBody: (card) => void editCard(card.id, "body"),
      onCopyReference: async card => {
        const projectId = state!.project.id;
        if (authority.current?.project.id !== projectId) return;
        try {
          await navigator.clipboard.writeText(`forkwise:card/${encodeURIComponent(projectId)}/${encodeURIComponent(card.id)}`);
          if (authority.current?.project.id === projectId) setStatus("已复制卡片引用");
        } catch {
          if (authority.current?.project.id === projectId) setStatus("复制卡片引用失败，请重试");
        }
      },
      onAI: (card, verification) => {
        const current = authority.current;
        const source = current?.cards.find(item => item.id === card.id);
        if (!current || !source || composition.current || busy || historyBlocked) return;
        void (async () => {
          if (!(await flush())) return;
          const saved = authority.current?.cards.find(item => item.id === source.id);
          if (saved && authority.current?.project.id === current.project.id) {
            setOrganizing({ projectId: current.project.id, source: saved, ...(verification ? { verification } : {}) });
          }
        })();
      },
      onOpenAttachment: (card, assetId) => {
        const projectId = authority.current?.project.id;
        if (!projectId) return;
        // 空白标签必须在这次点击里打开。等预检返回再 window.open，无头浏览器会丢掉句柄，却仍然弹出一个空页。
        const opened = window.open('', '_blank');
        void openCardAttachment({ origin: location.origin, projectId, assetId, opened }).then(result => {
          if (!result.ok) setStatus(result.message);
        });
      },
      onRemoveAttachment: (card, attachmentId) => {
        const current = authority.current;
        const target = current?.cards.find(value => value.id === card.id);
        if (!current || current.project.id !== state?.project.id || !target?.attachments || attachmentWriteBlocked) return;
        void action({ commandId: crypto.randomUUID(), projectId: current.project.id, type: 'card.attachment.remove',
          expected: { attachments: target.attachments.versionId },
          payload: { id: target.id, attachmentId } });
      },
      onCopyAttachment: (card, targetId, item) => {
        if (!attachmentWriteBlocked) void addAttachment(state!.project.id, targetId, item.assetId, item.name);
      },
      onAddAttachment: (card, file) => {
        const current = authority.current;
        const target = current?.cards.find(value => value.id === card.id);
        if (!current || current.project.id !== state?.project.id || !target || attachmentWriteBlocked) return;
        const projectId = current.project.id, uploadId = crypto.randomUUID();
        void (async () => {
          try {
            const payload = await fileAssetPayload(file);
            const assetId = crypto.randomUUID();
            await api.execute({ commandId: uploadId, projectId, type: 'asset.save', expected: null, payload: { id: assetId, ...payload, kind: 'file' } });
            if (workspaceRevoked.current) return;
            if (authority.current?.project.id !== projectId &&
              (preparingActions.current || pendingAction.current || historyLock.current || historyCommand.current || connectorCreate.hasPending())) {
              recordAttachmentResult(projectId, "rejected", "请先完成当前项目的保存，再回原卡重新添加附件");
              return;
            }
            await addAttachment(projectId, target.id, assetId, payload.name, target);
          } catch (error) {
            if (workspaceRevoked.current) return;
            recordAttachmentResult(projectId, "rejected", failureMessage(error));
            if (authority.current?.project.id === projectId) fail(error);
          }
        })();
      },
      onCanvasChoice: (card) => { editorEpoch.current++; },
      onChatContextMenu: (card, anchor, x, y, keyboard) => {
        if (!layout.loaded || !state || authority.current?.project.id !== state.project.id) return;
        if (!keyboard && !document.activeElement?.closest(".canvas")) anchor.focus({ preventScroll: true });
        setChatCardMenu({ key: crypto.randomUUID(), project: state.project, cardId: card.id, anchor, x, y, keyboard });
      },
      onDelete: (card) => void removeCard(card.id),
      onMeasure: (_card, measured, height) => cardLayout.measure(measured, height),
      onAppearance: (card, value) => {
        const current = authority.current;
        const target = current?.cards.find((c) => c.id === card.id);
        if (!current || !target || current.project.id !== state?.project.id)
          return;
        appearance.change(current.project.id, target.id, value);
      },
      onComposition: (_card, value) => compose(value),
      onResize: (card, event, direction) => resize.start(event, card, direction),
      onResizeKey: (card, event, direction) => resize.key(event, card, direction),
      onMove: (card, dx, dy) => {
        if (canvasMove.start(card.item.id)) { canvasMove.finish({ x: card.item.pose.x + dx, y: card.item.pose.y + dy }); return; }
        if (startMove(state!.project.id, card)) {
          pose.finish({ x: card.item.pose.x + dx, y: card.item.pose.y + dy });
          moving.current = null;
        }
      },
      onRemoveFromGroup: (card) => { void releaseSelectedMember(card.item.id); },
    },
  };
  const latestActions = useRef(actionBinding);
  useLayoutEffect(() => { latestActions.current = actionBinding; });
  const cardMeasurable = !groupGeometry.active && !busy && !historyBlocked && !pose.pending && !pose.dragging && !shapeMove.hasPending();
  const cardMoveBlocked = strokeSelected || busy || historyBlocked || pose.pending || shapeMove.pending || shapeMove.dragging || texts.geometryBlocked || !!shapeText.session;
  const cardDraggable = !busy && !historyBlocked && !pose.pending && !placing && !panTool;
  const singleTargetSelected = !!singleTarget;
  const appearanceFor = appearance.value;
  const nodes = useMemo(() => (state?.cards ?? []).map((card): Node<CardData> => {
    const handlers = bindCardActions(card, latestActions, state!.project.id);
    return {
      id: card.item.id,
      zIndex: ranks.get(card.item.id) ?? 0,
      selected: selection.includes(card.item.id),
      style: {
        width: card.item.pose.width,
        height: card.item.pose.height,
      },
      type: "thought",
      // Flow uses these before its first node measurement; keep that fallback
      // on the same Pose/gesture projection as the rendered dimensions.
      initialWidth: card.item.pose.width,
      initialHeight: card.item.pose.height,
      ...(dimensions[card.item.id]
        ? { measured: dimensions[card.item.id]! }
        : {}),
      position: {
        x: card.item.pose.x,
        y: card.item.pose.y,
      },
      draggable: cardDraggable,
      data: {
        ...handlers,
        showMenu: exclusiveItemId === card.item.id,
        verificationAvailable: singleTargetSelected,
        layer: layerProps,
        ...(card.externalCandidate ? { externalCandidate: true as const } : {}),
        card,
        previewBody: (() => {
          const draft = draftView[draftKey(state!.project.id, card.id, "body")];
          return draft ? { ...card.body, blocks: draft.blocks ?? [{ ...card.body.blocks[0]!, text: draft.value }] } : card.body;
        })(),
        tags: state!.tags ?? [],
        editing: editing === card.id,
        title:
          draftView[draftKey(state!.project.id, card.id, "title")]?.value ??
          card.title,
        attachmentTargets: state!.cards,
        attachmentWriteBlocked,
        onRemoveFromGroup: singleItemId === card.item.id && state?.containment?.some(value => value.id === card.item.id && value.parent?.kind === "group")
          ? handlers.onRemoveFromGroup : undefined,
        measurable: cardMeasurable,
        appearanceValue: appearanceFor(state!.project.id, card.id) ?? {
          titleColor:
            card.appearance?.titleColor ?? DEFAULT_APPEARANCE.titleColor,
          showPreview:
            card.appearance?.showPreview ?? DEFAULT_APPEARANCE.showPreview,
        },
        strokeSelected,
        movingDisabled: cardMoveBlocked,
        historyBlocked,
        resizable: exclusiveItemId === card.item.id,
      },
    };
  }), [state, selection, ranks, dimensions, singleItemId, exclusiveItemId, singleTargetSelected, layerProps, draftView, editing,
    attachmentWriteBlocked, cardMeasurable, cardMoveBlocked, cardDraggable, historyBlocked, strokeSelected, appearanceFor]);
  const mediaActions = { chooseCanvasItem, chooseStrokeItem, removeStroke, canvasMove, imageGeometry };
  const currentMedia = useRef(mediaActions);
  useLayoutEffect(() => { currentMedia.current = mediaActions; });
  const imageControls = useMemo<ImageNodeGeometry>(() => ({
    poses: imageGeometry.poses, cropping: imageGeometry.cropping, pending: imageGeometry.pending,
    start: value => currentMedia.current.imageGeometry.start(value),
    preview: pose => currentMedia.current.imageGeometry.preview(pose),
    finish: pose => currentMedia.current.imageGeometry.finish(pose),
    adjust: (...args) => currentMedia.current.imageGeometry.adjust(...args),
    operate: (...args) => currentMedia.current.imageGeometry.operate(...args),
    beginCrop: value => currentMedia.current.imageGeometry.beginCrop(value),
    finishCrop: value => currentMedia.current.imageGeometry.finishCrop(value),
    cancel: () => currentMedia.current.imageGeometry.cancel(),
  }), [imageGeometry.poses, imageGeometry.cropping, imageGeometry.pending]);
  const imageBlocked = busy || historyBlocked || composition.current || !!pendingAction.current || placing || !!shapePreset ||
    texts.placing || panTool || !!strokeDraw.mode || !!shapeText.session || texts.geometryBlocked;
  const strokeBlocked = busy || historyBlocked || !!pendingAction.current || placing || !!shapePreset || texts.placing || panTool || !!strokeDraw.mode;
  const exportingImages = !!exportVisual;
  const canvasImages = useMemo(() => state ? imageNodes(state.images ?? [], state.project.id, selection,
    (id, extend) => void currentMedia.current.chooseCanvasItem(id, extend), imageBlocked, imageControls, (value, dx, dy) => {
      const move = currentMedia.current.canvasMove;
      if (move.start(value.item.id)) move.finish({ x: value.item.pose.x + dx, y: value.item.pose.y + dy });
    }, singleItemId, () => undefined, () => undefined, layerProps, exportingImages).map(node => ({
      ...node, zIndex: ranks.get(node.id) ?? 0,
      data: exportingImages && exportEndpoints ? { ...node.data, onExportUnauthorized: () => {
        if (activePngExport.current === exportEndpoints && authority.current?.project.id === state.project.id &&
          exportCaptureIntact(exportEndpoints.snapshot)) revokeWorkspaceView();
      } } : node.data,
    })) : [],
    [state, selection, imageBlocked, imageControls, singleItemId, layerProps, exportingImages, exportEndpoints, ranks]);
  const canvasStrokes = useMemo(() => state ? strokeNodes(state.strokes ?? [], selection,
    (id, extend) => void currentMedia.current.chooseStrokeItem(id, extend), value => void currentMedia.current.removeStroke(value),
    strokeBlocked, singleItemId, () => undefined, () => undefined,
    id => !!state.groups?.some(group => group.memberItemIds.includes(id)) || (flowSelection.length > 1 && flowSelection.includes(id))).map(node => ({ ...node, zIndex: ranks.get(node.id) ?? 0 })) : [],
    [state, selection, strokeBlocked, singleItemId, flowSelection, ranks]);
  const currentBodyData = nodes.find(node => node.data.card.id === bodyCard)?.data;
  const boardVisible = layout.mainVisible && !!panelCard && visibleMainView !== "canvas";
  const recentBoards = useRef(new Map<string, string[]>());
  const readingId = boardVisible ? currentBody?.id : undefined;
  const readingProject = state?.project.id;
  useEffect(() => {
    if (!readingId || !readingProject) return;
    const recent = recentBoards.current.get(readingProject) ?? [];
    recentBoards.current.set(readingProject, [readingId, ...recent.filter(id => id !== readingId)]);
  }, [readingId, readingProject]);
  useEffect(() => { setPickerProject(undefined); }, [readingProject]);
  // A reference can open a document while the canvas is hidden. Center once
  // its real viewport is visible, provided the user still has that selection.
  useEffect(() => {
    if (!canvasLocation || !canvasVisible) return;
    const { projectId, target, epoch, generation } = canvasLocation;
    const current = () => authority.current?.project.id === projectId && editorEpoch.current === epoch &&
      canvasSelection.generation() === generation;
    const frame = requestAnimationFrame(() => {
      setCanvasLocation(null);
      const view = document.querySelector<HTMLElement>(".canvas .react-flow");
      if (!view || !current()) return;
      let pose:FrameRect | undefined;
      let element:HTMLElement | SVGElement | null | undefined;
      if ('itemId' in target) {
        const live = authority.current;
        pose = (live && canvasObjectRows(live, target.kind).find(row => row.item.id === target.itemId)?.item.pose) ?? undefined;
        const node = view.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(target.itemId)}"]`);
        element = node?.querySelector<HTMLElement>(target.kind === 'image' ? '.canvas-image-object' : target.kind === 'card' ? 'article' : '[tabindex]') ?? node;
        if (pose && (target.kind === 'image' || target.kind === 'card' && target.highlight))
          setReferenceHighlight({projectId,itemId:target.itemId,kind:target.kind,key:crypto.randomUUID()});
      } else {
        element = view.querySelector<HTMLElement | SVGElement>(`[data-${target.kind}-id="${CSS.escape(target.id)}"]`);
        if (!element) return;
        const pg = element.getBoundingClientRect();
        const point = flow.screenToFlowPosition({x:pg.left+pg.width/2,y:pg.top+pg.height/2},{snapToGrid:false});
        pose = {...point,width:0,height:0};
      }
      const zoom = flow.getZoom();
      if (!pose) return;
      const viewport = centeredViewport(view, pose, zoom);
      if (target.kind === 'card') {
        const pane = view.getBoundingClientRect();
        const left = pane.left + (pane.width - pose.width * zoom) / 2;
        const right = left + pose.width * zoom;
        let top = pane.top;
        for (const island of document.querySelectorAll('.topbar[data-floating] :is(.workspace-projects, .workspace-search, .workspace-controls, .main-views, .workspace-actions, .project-menu, .chat-entry, .topbar-context)')) {
          const box = island.getBoundingClientRect();
          // 紧凑顶栏第二行的空白可拖动画布，定位卡片时仍让标题避开整行。
          if ((box.left < right && box.right > left) || island.matches('[data-compact-topbar] .workspace-actions')) {
            top = Math.max(top, box.bottom);
          }
        }
        let bottom = pane.bottom;
        for (const tool of view.closest('.canvas')!.querySelectorAll('.canvas-quick-tools, .canvas-tool-dock, .canvas-zoom-tools')) {
          const box = tool.getBoundingClientRect();
          if (box.left < right && box.right > left) bottom = Math.min(bottom, box.top);
        }
        // 仅当原居中位置被顶部浮岛或底栏挡住时，改用剩余可见高度。
        const centeredTop = pane.top + (pane.height - pose.height * zoom) / 2;
        if (centeredTop < top || centeredTop + pose.height * zoom > bottom) {
          const available = bottom - top;
          // 放不下整卡时保留标题上沿，仍可自行平移查看正文。
          viewport.y = top - pane.top + Math.max(0, (available - pose.height * zoom) / 2) - pose.y * zoom;
        }
        if (target.fromSearch) {
          const canvas = view.closest('.canvas')!;
          const bar = canvasTools?.querySelector('.card-actions')?.getBoundingClientRect();
          // 与选区浮栏保持相同的连线入口间隙和左右边距。左右能放下时保留居中。
          const gap = canvas.querySelector('.connector-entry[data-direct-entry="true"]') ? 20 : 12;
          if (bar && Math.max(left - pane.left, pane.right - right) < bar.width + gap + 8) {
            const chat = canvas.querySelector('.chat-context-tools')?.getBoundingClientRect();
            if (chat && chat.left < right && chat.right > left && chat.top < bottom) top = Math.max(top, chat.bottom);
            const cardTop = pane.top + pose.y * zoom + viewport.y;
            const above = cardTop - top, below = bottom - cardTop - pose.height * zoom;
            const needed = Math.ceil(bar.height + gap) + 1; // 避免缩放后的亚像素误差造成相交。
            // 上下都放不下时，向最近能同时容纳整卡和浮栏的位置平移。
            if (Math.max(above, below) < needed && above + below >= needed) {
              viewport.y += above >= below ? needed - above : below - needed;
            }
          }
        }
      }
      void flow.setViewport(viewport, {
        duration: document.documentElement.hasAttribute("data-reduced-motion") ? 0 : 180,
        interpolate: "linear",
      });
      element?.focus({preventScroll:true});
    });
    return () => cancelAnimationFrame(frame);
  }, [canvasLocation, canvasVisible]);
  const currentBodyDraft = state && currentBody && draftView[draftKey(state.project.id, currentBody.id, "body")];
  const ownsCurrentBody = (owner: CardSaveOwner | null | undefined) =>
    owner?.field === "body" && owner.projectId === state?.project.id && owner.cardId === currentBody?.id;
  const currentBodySaving = ownsCurrentBody(savingDraft) || ownsCurrentBody(savingBodyAction);
  const failedDraft = draftFailure && draftFailure.owner.projectId === state?.project.id &&
    matchesFailedDraft(nextSaveDraft(), draftFailure) ? draftFailure : null;
  const pending = pendingAction.current;
  const previousProjectPending = pending && belongsToPreviousProject(pending.command) ? pending : null;
  const currentProjectPending = previousProjectPending ? null : pending;
  const attachmentReadPending = currentProjectPending?.attachmentReadFailed ? currentProjectPending : null;
  const pendingBodyFailure = currentProjectPending?.bodyFailure;
  const retryFailure = pendingBodyFailure
    ? pendingBodyFailure.owner.projectId === state?.project.id ? pendingBodyFailure : null
    : failedDraft;
  const currentBodyFailed = !currentBodySaving &&
    (ownsCurrentBody(failedDraft?.owner) || ownsCurrentBody(pendingBodyFailure?.owner));
  const previousProjectSave = previousProjectFeedback && previousProjectFeedback.commandId === previousProjectPending?.command.commandId
    ? previousProjectPending : null;
  const bodyRetryAvailable = !pose.error && !conflict && !historyCommand.current;
  const blockingBodyDraft = bodyRetryAvailable && failedDraft?.owner.field === "body" &&
    pendingBodyFailure?.owner.projectId === failedDraft.owner.projectId ? failedDraft : null;
  const boardDraftFailure = currentBodyFailed && ownsCurrentBody(blockingBodyDraft?.owner);
  const boardSaveFailure = currentBodyFailed && bodyRetryAvailable && !boardDraftFailure && ownsCurrentBody(retryFailure?.owner) &&
    (!currentProjectPending || retryFailure === pendingBodyFailure);
  const boardStatus = !currentBody ? "已删除 · 内容保留"
    : currentBodyFailed ? "保存未完成"
    : currentBodySaving ? "正在保存…"
    : currentBodyDraft ? "等待保存…"
    : mediaQueue.unconfirmedCardIds.has(currentBody.id) ? "媒体结果尚未确认 · 重试确认"
    : currentBody.body.blocks.some(block => imageTask(block)?.status === "failed") ? "媒体保存失败 · 重试或移除"
    : currentBody.body.blocks.some(block => imageTask(block)) ? "媒体处理中 · 尚未保存"
    : bodyPreviewText(currentBody.body).trim() ? "正文已保存" : "已保存到本机";
  const retryOwner = retryFailure?.owner;
  const retryingFailure = retryOwner &&
    (savingDraft?.commandId === retryOwner.commandId || savingBodyAction?.commandId === retryOwner.commandId);
  const displayedError = (error instanceof Error ? workspaceError(error, language) : error) ||
    (!busy && currentProjectPending?.cardCreationFailure) || '';
  const visibleError = conflict && displayedError ? displayedError
    : retryingFailure ? "" : retryFailure?.message ?? (pendingBodyFailure ? "" : displayedError);
  const projectCreationUnavailable = workspaceAccess === 'revoked' || guideAccess === 'denied';
  const projectChangeBlocked = busy || historyBlocked || selectingProject;
  const projectCreationBlocked = projectChangeBlocked || projectCreationUnavailable;
  const switchMessage = switchError && workspaceAccess !== 'revoked'
    ? t.switchFailed + (language === 'en' ? ' ' : '') + workspaceError(switchError, language) : '';
  const startupMessage = workspaceAccess === 'project-list-unavailable' ? t.listFailed
    : workspaceAccess === 'project-unavailable' ? t.projectFailed
    : workspaceAccess === 'loading' || workspaceAccess === 'revoked' ? t.startupFailed : undefined;
  const retryingCreation = !historyCommand.current && !pose.error && pendingAction.current?.command.type === 'project.create';
  const renameRevoked = workspaceAccess === 'revoked' && pendingAction.current?.command.type === 'project.rename';
  const visibleMessage = visibleError === displayedError && error instanceof Error
    ? visibleError : feedback(visibleError);
  const saveFailure = (visibleError || pose.error) ? (
    <>
      <span role="alert">
        {[language === 'en' && visibleMessage && startupMessage ? startupMessage + ' ' + visibleMessage : visibleMessage,
          pose.error && feedback(pose.error)].filter(Boolean).join(language === 'en' ? '. ' : '；')}
      </span>
      {blockingBodyDraft && <span>{ui("请先处理未完成的正文保存，再重试本次操作")}</span>}
      {(!previousProjectPending || historyCommand.current || pose.error || hasActiveCardDraft()) && <button
        disabled={busy || renameRevoked || !!pose.conflict || (!!conflict && !pose.error) || !!blockingBodyDraft || (retryingCreation && projectCreationBlocked)}
        onClick={() => {
          if (historyCommand.current) {
            void travel("retry");
            return;
          }
          if (pose.error) {
            void pose.flush();
            return;
          }
          const pending = pendingAction.current;
          if (pending?.command.type === 'project.create') void createProject(pending.command);
          else if (pending && !pending.attachmentReadFailed && !belongsToPreviousProject(pending.command)) void action(pending.command, pending.onDone, pending.options);
          else if (hasActiveCardDraft() || !pending && Object.keys(drafts.current).length) void flush();
          else if (!pending) location.reload();
        }}
      >
        {historyCommand.current
          ? historyCommand.current.type === "history.undo"
            ? ui("重试撤销")
            : ui("重试重做")
          : startupMessage && language === 'en' ? t.retry : t.retrySave}
      </button>}
    </>
  ) : null;
  const draftSaveFailure = blockingBodyDraft ? (
    <>
      <span role="alert">{feedback(blockingBodyDraft.message)}</span>
      <button disabled={busy || historyBlocked || !!pose.conflict || !!savingDraft}
        onClick={() => {
          if (!saving.current && !historyLock.current && matchesFailedDraft(nextSaveDraft(), blockingBodyDraft)) void flush();
        }}>{ui("重试正文保存")}</button>
    </>
  ) : null;
  const boardFailure = boardDraftFailure ? draftSaveFailure : boardSaveFailure ? saveFailure : undefined;
  // 按钮禁用与捕获中止是两套条件。并集会让框选、草稿等额外禁用导出，这里保持分开。
  // 内联编辑会话要在捕获侧单独把关：导出已开始后再双击进入编辑时，会话刚建立还没有未保存内容，
  // 只查 hasPending() 会把编辑框（textarea 与所选样式）连同白底烘进图像。
  // 这里必须用 currentSession() 读当场状态：session 是渲染快照，闭包里会停在导出开始那一刻。
  function exportCaptureIntact(snapshotId: string) {
    const current = authority.current;
    if (!current || current.snapshot !== snapshotId) return false;
    if (pendingAction.current || saving.current || unconfirmed.current || closedDrafts.current.length || Object.keys(drafts.current).length || composition.current || frameDrag.current) return false;
    if (pose.hasPending() || shapeMove.hasPending() || texts.hasPending() || texts.hasMove() || shapeText.hasPending() || !!shapeText.currentSession()) return false;
    if (appearance.hasPending() || cardLayout.hasPending() || canvasMove.hasPointerGesture() || videoResize.hasGesture() || frameMove.hasGesture() || groupGeometry.hasGesture() || marqueeSelection.hasGesture()) return false;
    if (strokeDraw.hasPending() || connectorCreate.hasPending() || connectorEdit.hasPending() || connectorLabel.hasPending() || !!connectorLabel.currentSession() || frameDraft.current || labelPositionPreview.current.size > 0) return false;
    return !imageGeometry.hasPending(current.project.id) && !imageInput.hasPending(current.project.id) && imageGeometry.cropping?.projectId !== current.project.id;
  }
  const exportBlocked = !state || busy || historyBlocked || saveStatus !== savedLocally || !!pendingAction.current ||
    shapeMove.pending || shapeMove.dragging || !!shapeText.session || texts.hasPending() || pose.pending || pose.dragging ||
    appearance.pending || cardLayout.pending || canvasMove.dragging || !!videoResize.preview || frameMove.hasGesture() || frameDrafting || strokeDraw.hasPending() ||
    connectorCreate.hasPending() || connectorEdit.hasPending() || imageGeometry.hasPending(state.project.id) ||
    imageInput.hasPending(state.project.id) || imageGeometry.cropping?.projectId === state.project.id || mediaQueue.hasUnconfirmed;
  const hasRecovery = recoveries.some(
    (r) => r.value.projectId === state?.project.id,
  );
  const recoveryAlert = (recoveryNotice || recoveryError) && (
    <div
      className="recovery-error"
      role="alert"
      style={hasRecovery ? { position: "static" } : undefined}
    >
      {recoveryNotice && <p style={{ margin: 0 }}>{ui(recoveryNotice)}</p>}
      {recoveryError && <p style={{ margin: 0 }}>{feedback(recoveryError)}</p>}
    </div>
  );
  const pendingOrganizeCancellations = organizing
    ? [...organizeCancellations.pending.values()].filter(({ projectId, request }) =>
      projectId === organizing.projectId && !!request.verification === !!organizing.verification &&
      (!organizing.source || request.cardId === organizing.source.id)).map(({ request }) => request)
    : [];
  const canOpenGuide = workspaceAccess === 'ready' && (guideAccess === 'allowed' || guideAccess === 'retry');
  const chatScope = attachmentProjectSwitches > 0 ? 'loading' : workspaceAccess === 'project-unavailable' ? 'unavailable'
    : workspaceAccess === 'ready' || workspaceAccess === 'project-list-unavailable' ? 'ready' : 'loading';
  const showNoProjects = workspaceAccess === 'ready' && !state && !projects.length && guideAccess !== 'denied';
  const viewingVideoId = videoViewing && state?.project.id === videoViewing.projectId ? videoViewing.id : undefined;
  const canvasVideos = videoNodes(state?.videos ?? [], {
    projectId: state?.project.id ?? '', exporting: !!exportVisual, metadata: videoMetadata,
    viewingId: viewingVideoId,
    display: videoViewing?.display ?? { base: 'inline', full: false },
    changeDisplay: mode => setVideoViewing(current => current && {
      ...current, display: mode === 'full' || mode === 'exit-full'
        ? { ...current.display, full: mode === 'full' } : { base: mode, full: false },
    }),
    miniPosition,
    boardCoversCanvas: boardVisible && !canvasVisible,
    locateVideo: anchor => {
      if (boardVisible && !canvasVisible) flushSync(() => narrowBoard ? revealCanvas() : setMainView("split"));
      const pane = canvasStore.getState().domNode;
      if (!pane) return;
      void flow.setViewport(centeredViewport(pane, anchor, flow.getZoom()));
    },
    watch: (id, trigger) => { if (state) setVideoViewing({ projectId: state.project.id, id, trigger, display: { base: 'inline', full: false } }); },
    closeViewer: closeVideoViewer,
    requestStatus: linkRequests.status,
    retry: video => {
      if (!state) return;
      const projectId = state.project.id;
      void action({ type: 'video.retry', commandId: crypto.randomUUID(), projectId,
        expected: video.versionId, payload: { id: video.id } });
    },
    choose: (id, extend) => void chooseCanvasItem(id, extend),
    remove: id => { if (isDirectItem(id)) void deleteSelectedCanvas(); },
    singleItemId,
    layer: layerProps,
    resize: videoResize,
    blocked: busy || historyBlocked || composition.current || !!pendingAction.current || panTool || !!strokeDraw.mode ||
      placing || !!shapePreset || texts.placing || frameTool || !!shapeText.session || !!connectorLabel.session || texts.geometryBlocked,
  });
  const showEmptyCanvas = state && !spatialItems(state).length && !state.videos?.length && !state.frames?.length &&
    !state.groups?.length && !state.connectors?.length && !textNodes.length;
  const showingPlacement = placing || texts.placing || frameTool || shapePreset || strokeDraw.mode || connectorCreate.mode;
  const stylingNewObject = !!shapePreset || !!strokeDraw.mode || connectorCreate.mode;
  const selectedItemCanConnect = !stylesUnavailable && !showingPlacement && !panTool && !editing && !attachmentPick && !connectorLabel.session &&
    !imageGeometry.cropping && !connectorCreationBlocked() && !historyBlocked &&
    (state?.cards.some(card => card.item.id === exclusiveItemId) || state?.videos?.some(video => video.item.id === exclusiveItemId && video.id !== viewingVideoId));
  const connectorEntries = exportVisual || connectorEdit.keyboardMoving ? [] :
    connectorCreate.mode || connectorCreate.keyboardActive || connectorEdit.keyboardEndpoint ? connectorTargets.values :
    selectedItemCanConnect ? connectorTargets.values.filter(value => !value.targetKind && value.itemId === exclusiveItemId) : [];
  const connectorDraft = connectorCreate.draft?.projectId === state?.project.id ? connectorCreate.draft : null;
  const draftEnd = connectorDraft?.endEndpoint;
  const draftStart = connectorDraft?.startEndpoint;
  const connectorSnap = draftEnd?.kind === 'bound' && (draftStart?.kind !== 'bound' || endpointKey(draftStart) !== endpointKey(draftEnd))
    ? connectorTargets.findBound(draftEnd)
    : undefined;
  // Opening a modal shifts focus, which would end these editing rounds.
  const editingOnCanvas = !!editing || texts.nodes.some(node => node.data.editing);
  const guideEditInProgress = editingOnCanvas || !!connectorLabel.session || frameMove.hasKeyboardResize() ||
    !!(state && currentBody && draftView[draftKey(state.project.id, currentBody.id, 'body')]);
  const switchBlocked = () => !!(workspaceAccess !== 'ready' || guideEditInProgress || busy || historyBlocked || backupIssues.current().length ||
    guideActivationBlocked.current || guideAccess !== 'allowed' || workspaceAppearance.issue || layout.issue || !layout.loaded || chatActivationBlocked.current());
  useSwitchGuard(switchBlocked);
  // 标题 blur 和独立文字的 document pointerdown 都可能在 click 前结束编辑。
  // 记住按下前的卡内焦点，避免把本次按下产生的移动按钮焦点误判为卡内操作。
  const editingAtPress = useRef<"editing" | "closingText" | null>(null);
  // 撤销提示会在同一捕获阶段关闭。保持监听注册，避免重渲染丢掉本次按下。
  const press = useEffectEvent((event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    placementPress.current = placing && event.isPrimary && event.button === 0 && target && isCardPlacementTarget(target)
      ? { pointerId: event.pointerId, touch: event.pointerType === 'touch', x: event.clientX, y: event.clientY, placement: cardPlacement.current }
      : null;
    const cardPress = editing || target?.matches('.card-heading:focus-within > .move-handle') ||
      (target?.closest('.thought-card:focus-within') && compactCardFocus());
    // document 的本次按下也会请求结束文字编辑。只复用按下前已在保存的同一轮退出。
    const phase = texts.closePhase();
    const closingText = !cardPress &&
      ((shapePreset && (phase === 'saving' || phase === 'deleting')) || (editingOnCanvas && canPlaceCardAfterText(phase))) &&
      !document.activeElement?.closest('.canvas-text-input, .text-actions');
    editingAtPress.current = closingText ? "closingText" : cardPress || editingOnCanvas ? "editing" : null;
  });
  useLayoutEffect(() => {
    // 空白处拖动没有对象移动会话。即使回到起点才松手，也不能把合成 click 当作新落点。
    const trackPlacement = (event: PointerEvent) => {
      const start = placementPress.current;
      if (start?.pointerId !== event.pointerId) return;
      if (event.type === 'pointercancel' ||
        (!start.touch && Math.hypot(event.clientX - start.x, event.clientY - start.y) > canvasClickDistance))
        placementPress.current = null;
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointermove', trackPlacement, true);
    window.addEventListener('pointerup', trackPlacement, true);
    window.addEventListener('pointercancel', trackPlacement, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', trackPlacement, true);
      window.removeEventListener('pointerup', trackPlacement, true);
      window.removeEventListener('pointercancel', trackPlacement, true);
    };
  }, []);
  useEffect(() => {
    const toggleLock = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'q' || event.repeat || event.defaultPrevented || event.isComposing ||
        event.keyCode === 229 || composition.current || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        !canvasVisible || !state || !preferences || workspaceAppearance.issue === 'denied' || workspaceModalOpen() || topbarPopover ||
        editingOnCanvas || shapeText.session || connectorLabel.session || videoViewing?.display.full ||
        !(event.target instanceof Element) || !canvasPasteAllowed(event) ||
        (event.target !== document.body && event.target !== focusExit.current &&
          !event.target.closest('.canvas, [data-workspace-tools="canvas"]')) ||
        event.target.closest('select, [aria-expanded=true], .card-actions') ||
        document.querySelector('dialog[open], .canvas-preset-menu:not([inert]), .card-popup')) return;
      event.preventDefault();
      workspaceAppearance.save({ toolLock: !toolLock });
    };
    window.addEventListener('keydown', toggleLock);
    return () => window.removeEventListener('keydown', toggleLock);
  });
  function handleGuideAccess(result: GuideAccessResult) {
    if (workspaceRevoked.current) return;
    if (result === 401) revokeWorkspaceView();
    else if (result === 403) hideGuide();
    else setGuideAccess(current => current === 'denied' ? current : result);
  }
  function openGuide(source?: HTMLButtonElement) {
    if (!canOpenGuide || guideEditInProgress || composition.current) return;
    // Only the editable card body (including table cells) and the attachment trigger
    // keep focus. Other fields may consume the next Escape or even save a draft.
    const active = document.activeElement;
    const inBody = active instanceof HTMLElement && active.isContentEditable && !!active.closest('.paragraph-editor');
    if (source && !inBody && active !== attachmentPick?.trigger) {
      source.focus({ preventScroll: true });
    }
    guideDialog.current?.showModal();
  }
  const contextActions: TopbarContextAction[] = [
    ...(layout.loaded && layout.narrow && layout.value.visible && layout.chatVisible ? [{
      id: 'main', label: t.switchMain, shortLabel: t.main, run: () => { finishAnswerReturn(); layout.switchPane(); },
    }] : []),
    ...(answerVisit && state?.project.id === answerVisit.projectId && layout.mainVisible ? [{
      id: 'answer', label: t.answer, run: () => returnToChatAnswer(answerVisit.origin),
    }] : []),
    ...(panelCard && visibleMainView === 'canvas' && layout.mainVisible ? [{
      id: 'board', label: t.board, shortLabel: t.boardShort, run: () => switchPrimary('board'),
    }] : []),
    ...(layout.loaded && layout.narrow && layout.value.visible && !layout.chatVisible ? [{
      id: 'chat', label: t.switchChat, shortLabel: t.chatShort, run: () => { finishAnswerReturn(); layout.switchPane(); },
    }] : []),
  ];
  const copyReferenceReason = selectedReferences.length !== 1 ? t.oneObject :
    selectedReferences[0]!.kind === 'card' ? t.useCardMenu : busy || historyBlocked ? t.afterSave : undefined;
  const nodeDragEnabled = !groupGeometry.active && !strokeDraw.mode && !busy && !historyBlocked &&
    !panTool && !placing && !shapePreset && !texts.placing && !texts.geometryBlocked &&
    !shapeText.session && !connectorLabel.session && !shapeMove.pending;

  const projectFlowNode = useCallback((node: Node, position = node.position, cardPose?: Card["item"]["pose"]): Node => {
    const selected = !exportVisual && flowSelection.includes(node.id);
    const draggable = node.draggable !== false && nodeDragEnabled;
    if ((node.type === "thought" || node.type === "canvasImage" || node.type === "canvasStroke") &&
        !cardPose && position === node.position && selected === node.selected && draggable === node.draggable) {
      return node;
    }
    return { ...node, position, selected, draggable, zIndex: ranks.get(node.id) ?? 0,
      ...(cardPose && { initialWidth: cardPose.width, initialHeight: cardPose.height, style: { ...node.style, width: cardPose.width, height: cardPose.height } }),
      // Connector hit testing still sees foreground shapes during capture.
      ...(node.type === 'canvasShape' && connectorCreate.pointerActive && { style: { ...node.style, pointerEvents: 'auto' } }),
    };
  }, [exportVisual, flowSelection, nodeDragEnabled, ranks, connectorCreate.pointerActive]);

  function projectCanvasNode(node: Node) {
    // Only the single selection can display attachment/group actions.
    if (node.id === singleItemId && (node.type === "canvasImage" || node.type === "canvasStroke")) {
      node = { ...node, data: { ...node.data, annotation: annotationAction(node.id), removeFromGroup: memberAction(node.id) } };
    }
    const cardPose = node.type === "thought" ? pose.positions[node.id] : undefined;
    const position = frameMove.positions[node.id] ?? canvasMove.positions[node.id] ?? shapeMove.positions[node.id] ??
      attachmentPreview[node.id] ?? cardPose ?? node.position;
    return groupGeometry.project(projectFlowNode(node, position, cardPose));
  }

  const cardMove = moving.current;
  const dragCard = cardMove && cardMove.projectId === state?.project.id && cardMove.cards.length === 1 ? cardMove.anchor : null;
  const dragCardId = dragCard?.item.id;
  const dragPose = dragCardId ? pose.positions[dragCardId] : undefined;
  // The shared base has no gesture previews. Keep the full projection whenever
  // another object or a separate geometry operation can affect what is drawn.
  const canReuseDragBase = !!state && !!dragPose && canvasVisible && !exportVisual && nodeDragEnabled &&
    pose.dragging && !pose.pending && singleItemId === dragCardId && flowSelection[0] === dragCardId && flowSelection.length === 1 &&
    !state.groups?.length && !state.frames?.length && !state.containment?.length && !state.attachments?.length &&
    !state.shapes?.length && !textNodes.length && !canvasVideos.length && !canvasMove.dragging && !imageGeometry.dragging &&
    !imageGeometry.cropping && !imageGeometry.pending && !Object.keys(imageGeometry.poses).length &&
    !Object.keys(groupGeometry.poses).length && !Object.keys(frameMove.positions).length &&
    !Object.keys(canvasMove.positions).length && !Object.keys(shapeMove.positions).length &&
    !Object.keys(attachmentPreview).length && Object.keys(pose.positions).every(id => id === dragCardId);
  const dragBase = useMemo(() => {
    if (!canReuseDragBase) return null;
    const index = nodes.findIndex(node => node.id === dragCardId);
    const node = nodes[index];
    if (!node || node.data.card.item.versionId !== dragCard?.item.versionId) return null;
    const rows = [...nodes, ...canvasImages, ...canvasStrokes].map(node => projectFlowNode(node));
    return { index, rows, node };
  }, [canReuseDragBase, dragCardId, dragCard, nodes, canvasImages, canvasStrokes, projectFlowNode]);
  const singleCardDragNodes = useMemo(() => {
    if (!dragBase || !dragPose) return null;
    const { index, rows, node } = dragBase;
    if (dragPose.width !== node.initialWidth || dragPose.height !== node.initialHeight) return null;
    const next = rows.slice();
    next[index] = projectFlowNode(node, dragPose, dragPose);
    return next;
  }, [dragBase, dragPose, projectFlowNode]);

  const toolsBlocked = !state || !layout.mainVisible || workspaceAccess !== 'ready' || projectChangeBlocked ||
    !!pendingAction.current || composition.current || strokeDraw.hasPending() || connectorCreate.hasPending() || connectorEdit.hasPending() ||
    imageGeometry.hasPending(state.project.id) || imageInput.hasPending(state.project.id) || imageGeometry.cropping?.projectId === state.project.id;
  const historyUnavailable = toolsBlocked || !!conflict || !!failedDraft || !!pose.error || !!pose.conflict ||
    shapeText.hasPending() || connectorLabel.hasPending() || shapeMove.pending || cardLayout.pending || appearance.pending;
  const appearanceError = !settingsSource && workspaceAccess === 'ready' && (workspaceAppearance.issue === 'read'
    ? <div className="appearance-save-error" role="alert" data-project-navigation>
        {t.readFailed} <button type="button" onClick={workspaceAppearance.retry}>{t.retry}</button>
      </div>
    : <AppearanceSaveError appearance={workspaceAppearance} />);
  const historyTools = <div className="canvas-history-tools" data-project-action role="group" aria-label={ui("项目历史")}>
    {(['undo', 'redo'] as const).map(direction => {
      const available = currentStack?.[direction] ?? (direction === 'undo' && textUndo &&
        textUndo.projectId === state?.project.id && textUndo.revision === state.project.revision);
      // 撤销可等普通正文或移动回执，travel 会在读历史前排空保存。重做仍须先确认当前编辑。
      const waitForSave = direction === 'redo' || savingDraft?.field !== 'body' || savingDraft.projectId !== state?.project.id;
      const disabled = historyUnavailable || !available || (hasActiveCardDraft() && waitForSave) ||
        (direction === 'undo' ? texts.blocksUndo() : texts.hasPending() || pose.pending);
      return <CanvasToolButton key={direction} label={direction === 'undo' ? "撤销" : "重做"}
        aria-disabled={disabled} onMouseDown={event => event.preventDefault()}
        onClick={() => { if (!disabled) void travel(direction); }} />;
    })}
  </div>;
  const removeSelection = !editing && !shapeText.session && !connectorLabel.session && !texts.nodes.some(node => node.data.editing)
    ? selectionRemoval(true) : undefined;
  const snapshotActions = {
    canCopy: !!state && canCopySelection(state, canvasSelection.value, selectedConnectors, selectedFrameIds),
    canCut: !!state && canCutSelection(state, canvasSelection.value, selectedConnectors, selectedFrameIds),
    blocked: toolsBlocked,
    cut: () => void cutSelection(), copy: () => void copySelection(), paste: () => void pasteSelection(), duplicate: () => void duplicateSelection(),
  };

  const projectRecoveries = imageInput.recoveries.filter(record => record.input.placement.projectId === state?.project.id);
  const hasImageFeedback = imageInput.active || imageInput.error || imageInput.recoveryError || projectRecoveries.length > 0;
  // 图片错误和操作可单独滚动，放置说明始终留在工具栏附近。
  const placementFeedback = state && <>
    {shapePreset && <span>{ui("点击画布放置")}{shapePreset === "roundedRectangle" ? ui("圆角矩形") : shapePreset === "rectangle" ? ui("矩形") : shapePreset === "ellipse" ? ui("椭圆") : shapePreset === "diamond" ? ui("菱形") : ui("三角形")}</span>}
    {texts.placing && <span>{ui("点击画布开始输入")}</span>}
    {strokeDraw.mode && <span>{strokeDraw.mode === "pen" ? ui("拖动绘制普通笔迹") : ui("拖动绘制荧光笔迹")}</span>}
    {frameTool && <span>{ui("拖动画出分区")}</span>}
    {attachmentPick && <span aria-live="polite">{state.images?.some(image => image.item.id !== attachmentPick.itemId) ? ui("点击要附着的卡片或图片") : ui("点击要附着的卡片")}</span>}
    {placing && <span>{ui("点击画布放置卡片")}</span>}
  </>;

  return (
    <WorkspaceLanguage value={language}>
    <DialogAppearance value={workspaceAppearance}>
    <Tooltips value={tooltips}>
    <div
      className="workspace"
      style={{ "--agent-chat-width": (layout.sidebar ? layout.width : 0) + "px" } as CSSProperties}
      data-focus-mode={focusMode || undefined}
      data-agent-chat-open={layout.chatVisible || undefined}
      data-chat-only={!layout.mainVisible || undefined}
      data-narrow-layout={layout.narrow || undefined}
      data-compact-topbar={layout.viewport <= 850 || undefined}
      data-compact-main={mainWidth <= 850 || undefined}
      data-compact-navigation={(layout.sidebar ? layout.viewport - layout.width < 700 : layout.viewport < 650) || undefined}
      onPointerDownCapture={event => interact(event.target)}
      onKeyDownCapture={event => interact(event.target)}
      onInput={event => {
        const target = event.target;
        // Let the controlled editor accept its first input before changing the recent pane.
        queueMicrotask(() => interact(target));
      }}
      onWheelCapture={event => interact(event.target)}
      data-snapshot={state?.snapshot}
      data-revision={state?.project.revision}
      onClickCapture={event => {
        const target = event.target as Element;
        // 矮窗收起导航会挪动历史工具，等点击成立再收起，避免在按下与抬起之间移走目标。
        if (nav && !pinned && !mobileNavigation && layout.viewport <= 850 &&
          !target.closest('#project-navigation, [aria-controls="project-navigation"], dialog[open]')) setNav(false);
        if (target.closest('[data-project-navigation], [data-workspace-guide], [data-workspace-backup], .project-menu-trigger, [data-workspace-external-access], [data-chat-layout-control], .agent-chat')) return;
        if (connectorLabel.currentSession() && !connectorLabelHistoryBusy && !target.closest('.connector-label-session') &&
          (!target.closest('.connector-tools') || target.closest('.connector-label-position input')) &&
          (target.closest('.react-flow__controls') || !target.closest('.react-flow__node, .react-flow__pane, .canvas-connector, .connector-label'))) {
          void connectorLabel.finish();
        }
      }}
    >
      {workspaceAccess === 'ready' && <ActivationNotice open={setSettingsSource} />}
      {workspaceAccess === 'ready' && Object.keys(workspaceApprovalHeaders()).length > 0 &&
        <iframe src={EXPORT_RENDERER_PATH} title="选区图像渲染" aria-hidden="true" tabIndex={-1}
          style={{ position: 'fixed', inset: '0 auto auto 0', width: 960, height: 720, opacity: 0, border: 0, pointerEvents: 'none' }} />}
      <WorkspaceGuide activationBlocked={guideActivationBlocked} ready={workspaceAccess === 'ready'} showInvitation={layout.mainVisible && canOpenGuide && showNoProjects && !nav}
        editInProgress={guideEditInProgress} open={openGuide} dialog={guideDialog} navigation={navigation}
        onAccess={handleGuideAccess} />
      {workspaceAccess === 'ready' && settingsSource && <WorkspaceSettings dialog={settingsDialog}
        initialPage={settingsSource.hasAttribute('data-board-settings') ? 'writingBoard'
          : settingsSource.hasAttribute('data-workspace-backup') ? 'backup' : 'privacy'}
        backup={{ blocked: switchBlocked, protection: settingsSource.dataset.protection,
          prepareBackup, onRetrieved: publishProjects, onUnauthorized: revokeWorkspaceView, reviewing: active => {
          reviewingBackup.current = active;
          if (!active && deferredBackupSave.current) {
            deferredBackupSave.current = false;
            maxTimer.current = undefined;
            if (nextSaveDraft() && !conflictRef.current && !draftFailure) scheduleSave();
          }
        } }}
        quick={settingsSource.hasAttribute('data-quick-preferences')} appearance={workspaceAppearance} narrow={layout.viewport <= 700}
        close={() => {
          setSettingsSource(null);
          const focus = settingsSource.disabled
            ? settingsSource.closest('.body-editor')?.querySelector<HTMLElement>('.board-scroll')
            : settingsSource.isConnected ? settingsSource : null;
          (focus ?? navigation.current)?.focus({ preventScroll: true });
        }} />}
      {syncNotice && (
        <div className="recovery-error" aria-live="polite">
          {t[syncNotice]}
        </div>
      )}
      {workspaceAccess === 'ready' && state && externalAccessProjectId === state.project.id &&
        <WorkspaceExternalAccess key={state.project.id} dialog={externalAccessDialog}
          project={state.project} cards={state.cards} selection={selection} close={() => setExternalAccessProjectId(undefined)}
          locate={async (reference, valid) => {
            if (reference.startsWith('forkwise:card/')) await openCardReference(reference, valid, 'canvas');
            else await openWorkspaceReference(reference, valid);
            if (valid()) setTopbarPopover(null);
          }}
          committed={async () => { await refresh(state.project.id); }} />}
      {organizing && organizing.projectId === state?.project.id &&
        <OrganizeDialog projectId={organizing.projectId} {...(organizing.source ? { source: organizing.source } : {})}
          verification={!!organizing.verification}
          cards={state.cards}
          pendingCancellations={pendingOrganizeCancellations}
          isCancellationSaved={id => organizeCancellations.saved?.has(id) ?? false}
          onPendingCancellationChange={(request, status) => {
            const written = organizeCancellationJournal.update(organizing.projectId, request, status);
            setOrganizeCancellations(organizeCancellationJournal.snapshot);
            return written;
          }}
          close={() => setOrganizing(null)}
          onAdded={async candidateId => {
            const projectId = organizing.projectId;
            const fresh = await refresh(projectId);
            const candidate = fresh.cards.find(card => card.id === candidateId);
            if (candidate && authority.current?.project.id === projectId) {
              setNav(false);
              if (document.querySelector('.workspace[data-board-full="true"]')) closeWritingBoard();
              setAddedCandidate({ projectId, itemId: candidate.item.id });
            }
          }} />}
      {focusMode && <button type="button" className="canvas-focus-exit" data-project-navigation ref={focusExit}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          setFocusProject(undefined);
          if (pinned && layout.viewport > 520) setNav(true);
          else closeNavigation(true);
        }}>{t.exitFocusMode}</button>}
      <header className="topbar" data-floating={canvasVisible || undefined} onPointerDownCapture={event => {
        if (!(event.target as Element).closest('[data-popover-root]')) setTopbarPopover(null);
      }} onKeyDownCapture={event => {
        if ((event.key === 'Enter' || event.key === ' ') && !(event.target as Element).closest('[data-popover-root]')) setTopbarPopover(null);
      }}>
        {/* 顶栏入口、新建对话框和导航浮层共享编辑保护。确认创建或切换时再由 action / select 收尾。 */}
        <div className="workspace-projects" data-project-navigation onKeyDown={event => {
          // 非模态导航打开时，焦点可能仍在页签上。此次 Esc 只收起导航，不清画布选区。
          if (!nav || mobileNavigation || event.key !== 'Escape' || event.defaultPrevented ||
            event.nativeEvent.isComposing || event.keyCode === 229 || (event.target as Element).closest('dialog')) return;
          event.preventDefault();
          event.stopPropagation();
          closeNavigation(true);
        }}>
          <button
            ref={navigation}
            className="workspace-brand"
            aria-label={t.navigation}
            aria-description={t.brand}
            aria-expanded={nav}
            aria-controls={nav ? 'project-navigation' : undefined}
            title={tooltips ? t.navigation : undefined}
            data-workspace-guide
            onMouseDown={event => event.preventDefault()}
            onClick={() => { setTopbarPopover(null); setNav(!nav); }}
          >
            <img src={brandMark} width="32" height="32" alt="" />
            <span className="workspace-wordmark">{t.brand}</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {state && layout.mainVisible && <div className="main-views" role="group" aria-label={language === 'en' ? 'Main view' : '主视图'}>
            <button type="button" aria-label={language === 'en' ? 'Switch to canvas' : '切换到画布'}
              aria-pressed={canvasVisible} onClick={() => switchPrimary('canvas')}>{language === 'en' ? 'Canvas' : '画布'}</button>
            <button type="button" aria-label={language === 'en' ? 'Switch to board' : '切换到写字板'}
              aria-pressed={boardVisible} onClick={() => {
                if (panelCard) return switchPrimary('board');
                const selected = state.cards.find(card => card.item.id === exclusiveItemId);
                if (selected) void editCard(selected.id, 'body');
                else setPickerProject(state.project.id);
              }}>{t.boardShort}</button>
          </div>}
          {state && pickerProject === state.project.id && <BoardEntry key={pickerProject}
            projectId={pickerProject} cards={state.cards} english={language === 'en'}
            recent={recentBoards.current.get(pickerProject) ?? []} close={() => setPickerProject(undefined)}
            choose={id => { setPickerProject(undefined); void editCard(id, 'body'); }} />}
          <ProjectTabs projects={navigationProjects} activeProjectId={activeProjectId} disabled={projectChangeBlocked}
            compact={layout.viewport <= 850} containerRef={projectTabs}
            onSelect={async id => {
              finishAnswerReturn();
              setSwitchError(undefined);
              if (await select(id, undefined, 'tab')) setCompletedNavigationSource('tab');
            }}
            onMore={() => { setTopbarPopover(null); setNav(true); }} />
          <NewProject dialog={newProjectDialog} source={newProjectSource} onOpen={setNewProjectSource} onUnauthorized={revokeWorkspaceView}
            onClose={() => {
              const source = newProjectSource;
              // After a resize the open navigation may cover a still-rendered topbar button.
              const rect = source?.getBoundingClientRect();
              const reachable = source && !projectCreationUnavailable && !source.disabled && rect?.width && rect.height &&
                source.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
              const fallback = mobileNavigation ? document.querySelector<HTMLButtonElement>('#project-navigation .nav-heading button') : navigation.current;
              // 浏览器先还焦，稍后才派发 close。用户可能已移到下一个可用控件。
              const focused = document.activeElement;
              if (!reachable || !focused || focused === document.body || focused.matches(':disabled, [aria-disabled="true"]')) {
                (reachable ? source : fallback)?.focus({ preventScroll: true });
              }
              setNewProjectSource(null);
            }}
            disabled={projectChangeBlocked} unavailable={projectCreationUnavailable} create={createProject}
            retry={pendingAction.current?.command.type === "project.create" ? pendingAction.current.command : undefined} />
        </div>
        <div className="workspace-search">
          {state && <ProjectSearch key={`search:${state.project.id}`} projectId={state.project.id} revision={state.project.revision} tags={state.tags ?? []} cards={state.cards} onOpen={openSearch} onLaunch={() => { setTopbarPopover(null); if (!pinned) setNav(false); }} disabled={busy || historyBlocked} />}
        </div>
        <div className="workspace-controls">
          <div className="workspace-actions" onFocus={event => {
            const { currentTarget, target } = event;
            if (currentTarget.scrollWidth <= currentTarget.clientWidth ||
              !target.matches('button:focus-visible') || target.closest('dialog, [role="menu"], [role="alert"]')) return;
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }}>
            <CardReference onOpen={openWorkspaceReference} disabled={!layout.loaded || projectChangeBlocked} />
            {state && workspaceAccess === 'ready' && <WorkspaceSelectionShare key={state.project.id} project={state.project}
              targets={selectedReferences} disabled={busy || historyBlocked || !!attachmentPick || guideEditInProgress} dialog={selectionShareDialog} />}
            {state && <button type="button" className="topbar-copy-reference" data-project-action aria-label={t.copyObject} disabled={!!copyReferenceReason}
              aria-description={copyReferenceReason ?? undefined}
              title={tooltips ? copyReferenceReason ?? t.copyObject : undefined} onMouseDown={event => event.preventDefault()}
              onClick={() => {
                if (copyReferenceReason) return;
                void navigator.clipboard.writeText(formatCanvasReference(state.project.id, selectedReferences[0]!))
                  .then(() => setStatus({ key: 'objectCopied' }), () => setStatus({ key: 'copyFailed' }));
              }}><span className="topbar-full-label">{t.copyObject}</span><span className="topbar-short-label">{t.copy}</span><svg className="topbar-copy-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg></button>}
            <ProjectDirectoryControl projectId={state?.project.id} disabled={busy || historyBlocked} onUnauthorized={revokeWorkspaceView}>
              {directory => {
                const issue = directoryIssue(directory, language === 'en');
                return <>
                  {state && issue && <button type="button" className="project-directory-chip" data-project-action data-kind={issue.kind} aria-label={issue.label} title={tooltips ? issue.label : undefined}
                    onClick={() => setTopbarPopover('project')}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 3.7 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z" /></svg><span>{issue.short}</span></button>}
                  <ProjectMenu project={state?.project} disabled={busy || historyBlocked} exportDisabled={exportBlocked} report={setExportStatus}
                    open={topbarPopover === 'project'} onOpenChange={open => setTopbarPopover(open ? 'project' : null)}
                    onRecords={setOrganizing} editInProgress={guideEditInProgress} externalAccess={workspaceAccess === 'ready'
                      ? { disabled: !!attachmentPick || guideEditInProgress, open: setExternalAccessProjectId } : undefined}
                    trigger={renameTrigger} onRename={() => {
                      if (!state || busy || historyBlocked) return;
                      setRenaming(state.project.id);
                      setName(state.project.name);
                    }} importDisabled={projectChangeBlocked} revoked={workspaceAccess === 'revoked'}
                    onUnauthorized={revokeWorkspaceView} onImported={async (id, notice) => {
                      try {
                        if (await select(id) && notice) setStatus({ imported: notice });
                      } finally {
                        const captured = authority.current;
                        if (!workspaceRevoked.current) void api.projects().then(all => {
                          if (authority.current === captured) publishProjects(all);
                        }).catch(error => {
                          if (!workspaceRevoked.current && authority.current === captured && isWorkspaceUnauthorized(error)) revokeWorkspaceView();
                        });
                      }
                    }} directory={state ? directory : undefined} directoryDisabled={busy || historyBlocked}
                    image={async light => {
                      if (!state) throw new Error('当前没有可导出的项目');
                      const snapshot = state;
                      const root = document.querySelector<HTMLElement>('.canvas .react-flow');
                      if (!root) throw new Error('画布尚未完成绘制，无法导出');
                      const endpoints = { snapshot: snapshot.snapshot, resolve: connectorTargets.measureForExport() };
                      // 切回同一快照也属于另一次导出。普通编辑会取消下载，原任务仍须清理自己的视图。
                      activePngExport.current = endpoints;
                      const ownsCapture = () => activePngExport.current === endpoints;
                      // Include measured connector labels and free ends in the bounds,
                      // including when the writing board or chat covers the canvas.
                      flushSync(() => setExportEndpoints(endpoints));
                      try {
                        return await renderCanvasPng(root, visual => {
                          if (ownsCapture()) setExportVisual(visual);
                        }, () => ownsCapture() && exportCaptureIntact(snapshot.snapshot), { light });
                      } finally {
                        if (ownsCapture()) {
                          activePngExport.current = null;
                          setExportEndpoints(null);
                        }
                      }
                    }} />
                  {state && (directory.error || directory.readError) && <div className="project-directory-alert" role="alert">
                    {directory.error || directory.readError}
                  </div>}
                </>;
              }}
            </ProjectDirectoryControl>
          </div>
          <div className="chat-layout-actions" data-chat-layout-control data-workspace-required>
            <TopbarContext actions={contextActions} open={topbarPopover === 'context'} onOpenChange={open => setTopbarPopover(open ? 'context' : null)} />
            <button ref={chatEntry} type="button" className="chat-entry" disabled={!layout.loaded} aria-label={t.chat}
              aria-expanded={layout.loaded && layout.value.visible} aria-controls="agent-chat"
              aria-describedby={!layout.value.visible ? 'chat-entry-approval-description' : undefined} onClick={() => {
              if (layout.value.visible) closeChat();
              else {
                layout.toggle();
                setChatOpened(opened => opened + 1);
              }
            }}>
              Codex
              <span ref={setChatEntryApproval} className="chat-entry-approval" />
            </button>
          </div>
        </div>
      </header>
      {!nav && appearanceError}
      {layout.issue && <div className="chat-layout-error" role="alert">
        {layout.issue === "read" ? t.chatRead : t.chatWrite}
        <button type="button" onClick={layout.retry}>{t.retry}</button>
      </div>}
      {layout.loaded && <AgentChat activationBlocked={chatActivationBlocked} open={layout.chatVisible} enabled={layout.value.visible} project={state?.project} entryApproval={chatEntryApproval}
        layoutControl={{ full: layout.full, toggleFull: layout.toggleMode, close: closeChat, opened: chatOpened,
          closedApprovalsReady: layout.visibilityKnown && !layout.value.visible,
          setSidebarWidth: layout.sidebar ? layout.rememberWidth : undefined, scope: chatScope }}
        canvasContext={{ projects,selectProject:select, toolbar: cardContextToolbar, revision: state?.project.revision,
        cardMenu: chatCardMenu, closeCardMenu: () => setChatCardMenu(undefined),
        readCard: origin => {
          const current = authority.current;
          const card = current?.project.id === origin.project.id && current.cards.find(row => row.id === origin.cardId);
          if (card) return { cardId: card.id, title: card.title, reference: formatCardReference(origin.project.id, card.id) };
        },
        readMentionCards: projectId => {
          const current = authority.current;
          if (current?.project.id !== projectId) return [];
          // 聊天临时占满窗口时保留阅读对象，主动返回画布后不再标为正在读。
          const reading = visibleMainView !== 'canvas' ? currentBody?.id : undefined;
          return current.cards.map(card => ({
            reading: card.id === reading, selected: card.item.id === exclusiveItemId,
            cardId: card.id, title: card.title, body: bodyPreviewText(card.body).replace(/\s+/g, " ").trim(),
          }));
        },
        materialVersion: (projectId,kind,id) => {
          const current = authority.current;
          if (current?.project.id === projectId) return projectDisclosureMaterial(current, kind, id);
        },
        openObject:openChatObject,
        pdfCard: selectedPdfCard?.attachments && {id:selectedPdfCard.id,version:selectedPdfCard.attachments.versionId},
        captureImages: targets => {
          if (!state || !targets.some(target=>target.kind === 'image' || target.kind === 'group')) return;
          const ids = new Set(targets.flatMap(target=>target.kind === 'image' ? [target.id] :
            target.kind === 'group' ? state.groups?.find(group=>group.id === target.id)?.memberItemIds ?? [] : []));
          if (![...ids].some(id=>imageIds.has(id) || imageMarks.has(id))) return;
          if (exportBlocked || !exportCaptureIntact(state.snapshot)) throw new Error('画布有尚未保存的更改，请在保存或取消后发送图片。');
          return chatImageLayout(state.project.revision,new Set([...imageMarks].filter(([id,parent])=>ids.has(id) || ids.has(parent) && !imageMarks.has(parent)).map(([id])=>id)));
        },
        raisedCards:raiseSelectedCards ? selection : [], images:selectedChatImages, object:selectedChatObject, selected: selectedChatCards, orderedCards: orderedChatCards,
        reveal: () => { if (!layout.value.visible) layout.toggle(); else if (!layout.chatVisible) layout.switchPane(); },
        rememberAnswer: origin => {
          const projectId = authority.current?.project.id;
          if (projectId) setAnswerVisit({origin,projectId});
        },
        returningAnswer,finishAnswerReturn,
        sourceJump:chatSource?.origin.projectId === state?.project.id ? chatSource : undefined,
        finishJump:()=>setChatSource(undefined),
        candidatePoint: () => {
          const rect = document.querySelector('.canvas .react-flow')?.getBoundingClientRect();
          const p = rect?.width && rect.height ? flow.screenToFlowPosition({x:rect.left+rect.width/2,y:rect.top+rect.height/2}) : {x:140,y:80};
          return {x:p.x-140,y:p.y-80};
        },
        refreshCandidate:refresh,
        openImage: async (source, stillCurrent) => {
          const epoch = editorEpoch.current;
          if (source.projectId !== authority.current?.project.id || composition.current || historyLock.current || pendingAction.current ||
            !(await flush())) throw new Error('暂时无法定位引用的图片');
          await refresh(source.projectId);
          if (!stillCurrent()) return false;
          if (authority.current?.project.id !== source.projectId || editorEpoch.current !== epoch ||
            !authority.current.images?.some(row=>row.item.id === source.itemId)) throw new Error('这张图片已删除或不在当前项目');
          layout.revealMain();
          revealCanvas();
          setCanvasLocation({projectId:source.projectId,target:{kind:'image',itemId:source.itemId},epoch,generation:canvasSelection.generation()});
        },
        openCard: (reference, mode, inline, stillCurrent) => {
          const projectId = state?.project.id;
          const source = parseCardReference(reference).projectId;
          return openCardReference(reference, () => {
            if (!projectId) return false;
            const activeProject = authority.current?.project.id;
            return activeProject === projectId ? !stillCurrent || stillCurrent() : activeProject === source;
          }, mode, inline);
        } }} />}
      {layout.sidebar && <ChatDivider width={layout.width} maximum={layout.maximum} preview={layout.setPreviewWidth} commit={layout.rememberWidth} />}
      {externalCandidateSource && externalCandidateSource.projectId === state?.project.id &&
        <ExternalCandidateSourceDialog projectId={externalCandidateSource.projectId} cardId={externalCandidateSource.cardId} source={externalCandidateSource.origin}
          availableCardIds={new Set(state.cards.map(card => card.id))}
          close={() => setExternalCandidateSource(undefined)} locate={(reference, valid) => openCardReference(reference, valid, 'canvas')} />}
      {nav && <ProjectNavigation appearance={workspaceAppearance} projects={navigationProjects} activeProjectId={activeProjectId} switchMessage={switchMessage}
        appearanceError={appearanceError}
        mobile={mobileNavigation} pinned={pinned} onPin={() => setPinned(!pinned)}
        onMobileActive={() => { setTopbarPopover(null); setChatCardMenu(undefined); }}
        preserveFocus={guideEditInProgress || !!attachmentPick || !!document.activeElement?.closest('.paragraph-editor') ||
          (selectingProject && !!projectTabs.current?.contains(document.activeElement))}
        enterFocus={focusAvailable ? () => {
          setTopbarPopover(null);
          closeNavigation(false);
          setFocusProject(focusAvailable);
        } : undefined}
        onClose={closeNavigation}
        onSelect={async (id, row) => {
          finishAnswerReturn();
          setSwitchError(undefined);
          if (await select(id, undefined, 'navigation')) setCompletedNavigationSource(row);
        }}
        disabled={projectChangeBlocked} creationUnavailable={projectCreationUnavailable}
        empty={showNoProjects} onCreate={setNewProjectSource}
        settings={workspaceAccess === 'ready' ? { disabled: !!attachmentPick || guideEditInProgress,
          open: source => { if (!composition.current) setSettingsSource(source); } } : undefined}
        guide={canOpenGuide ? { disabled: guideEditInProgress, open: openGuide } : undefined}
        backup={workspaceAccess === 'ready' ? { disabled: !!attachmentPick || guideEditInProgress, open: source => { if (!composition.current) setSettingsSource(source); } } : undefined} />}
      {!nav && switchMessage && <div className="project-switch-error" role="alert" tabIndex={0}>{switchMessage}</div>}
      <div ref={setCanvasTools} data-workspace-tools="canvas" hidden={!canvasVisible} inert={mobileNavigation || !canvasVisible} />
      <div ref={setBoardTools} data-workspace-tools="board" hidden={!boardVisible} inert={mobileNavigation || !boardVisible} />
      <WorkspacePortal.Provider value={canvasTools}>
      <div className="workspace-main" inert={mobileNavigation || !layout.mainVisible}>
      {state && !canvasVisible && historyTools}
      <main
        id="project-canvas"
        aria-label={language === 'en' ? (state ? `${state.project.name} canvas` : 'Canvas') : state ? `${state.project.name}画布` : '画布'}
        className={panelCard && visibleMainView !== "canvas" ? "canvas with-editor" : "canvas"}
        inert={!canvasVisible}
        data-exporting={exportVisual ? 'true' : undefined}
        data-no-projects={showNoProjects || undefined}
        data-hide-dots={!canvasDots || undefined}
        data-attachment-pick={attachmentPick ? true : undefined}
        data-drawing-tool={texts.placing ? "text" : shapePreset ? "shape" : strokeDraw.mode || undefined}
        tabIndex={videoViewing?.display.full ? -1 : 0}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
        }}
        onDrop={event => {
          const files = Array.from(event.dataTransfer.files);
          if (!files.length) return;
          event.preventDefault();
          if (!(event.target as Element).closest('.react-flow__pane') || busy || historyBlocked || !state) return;
          const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
          const plan = droppedFilePlan(files, point);
          const projectId = state.project.id;
          void (async () => {
            let failures: DropFailure[] = [];
            setBusy(true);
            try {
              failures = await runDroppedFiles(plan, {
                claimDraft: flush,
                saveFile: async (file) => {
                  const payload = await fileAssetPayload(file);
                  const assetId = crypto.randomUUID();
                  await api.execute({ commandId: crypto.randomUUID(), projectId, type: 'asset.save', expected: null, payload: { id: assetId, ...payload, kind: 'file' } });
                  return { assetId, name: payload.name };
                },
                createCard: async ({ title, x, y, assetId, name }) => {
                  const cardId = crypto.randomUUID();
                  await api.execute({ commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null, payload: { id: cardId, title, text: '', x, y, attachment: { assetId, name } } });
                },
                importImage: async (file) => { await imageInput.begin(file); },
              });
              try { await refresh(projectId); } catch (error) { failures.push({ reason: error instanceof Error ? error.message : '拖入后未能重新读取' }); }
            } finally {
              setBusy(false);
            }
            setStatus(failures.length ? { drop: failures } : savedLocally);
            setError('');
          })();
        }}
        onPaste={event => {
          if (!canvasVisible || workspaceModalOpen() || busy || historyBlocked || composition.current || pendingAction.current || !state) return;
          if (imageInput.paste(event)) return;
          const text = canvasPlainText(event);
          if (text === null) return;
          event.preventDefault();
          void pastePlainText(text);
        }}
        onClickCapture={(event) => {
          if ((event.target as Element).closest('.canvas-video-layer')) return;
          if (attachmentPick && state?.project.id === attachmentPick.projectId && annotationTargetAvailable()) {
            const item = (event.target as Element).closest<HTMLElement>(".react-flow__node-thought, .react-flow__node-canvasImage");
            const target = [...state.cards, ...(state.images ?? [])].find(value => value.item.id === item?.dataset.id);
            if (target && target.item.id !== attachmentPick.itemId) {
              event.preventDefault();
              event.stopPropagation();
              const { itemId, projectId } = attachmentPick;
              let submitted = false;
              void action({ commandId: crypto.randomUUID(), projectId: state.project.id, type: "attachment.attach",
                expected: { attachment: state.attachments?.find(row => row.id === itemId)?.versionId ?? null,
                  target: { itemId: target.item.id, versionId: target.item.versionId },
                  containment: state.containment?.find(row => row.id === itemId)?.versionId ?? null },
                payload: { itemId, targetItemId: target.item.id } }, undefined, { beforeSubmit: (_, actionEpoch) => {
                if (submitted) return true;
                if (annotationPickIntent.current !== attachmentPick || authority.current?.project.id !== projectId ||
                  editorEpoch.current !== actionEpoch) return false;
                setAnnotationPick(null);
                submitted = true;
                return true;
              } });
              return;
            }
          }
          const disabledMove = disabledMovePointer.current;
          // A release on the preview can retarget Chrome's click to the whole card.
          if (event.detail > 0 && disabledMove && (event.target as Element).closest(".thought-card") === disabledMove.card &&
            (!(event.nativeEvent instanceof PointerEvent) || event.nativeEvent.pointerId === disabledMove.pointerId)) {
            disabledMovePointer.current = null;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if ((event.target as Element).closest('.react-flow__node, .react-flow__pane') && canvasMove.consumeCancelledClick()) {
            event.preventDefault(); event.stopPropagation(); return;
          }
          if (connectorCreate.consumeClick({ x: event.clientX, y: event.clientY })) { event.preventDefault(); event.stopPropagation(); return; }
          if (connectorLabel.session && !(event.target as Element).closest('.connector-label-session, .connector-tools, .react-flow__controls') &&
            (event.target as Element).closest('.react-flow__node, .react-flow__pane, .canvas-connector, .connector-label')) {
            event.preventDefault(); event.stopPropagation();
            const target = event.target as Element, itemId = target.closest<HTMLElement>('.react-flow__node')?.dataset.id ?? null;
            const lineId = target.closest<HTMLElement | SVGElement>('[data-connector-id]')?.dataset.connectorId ?? null;
            void leaveConnectorLabel(itemId, lineId, event.shiftKey); return;
          }
          if (imageGeometry.cropping?.projectId === state?.project.id && state && !(event.target as Element).closest('.image-crop')) {
            event.preventDefault(); event.stopPropagation(); return;
          }
          if (strokeDraw.mode && (event.target as Element).closest('.react-flow__node, .react-flow__pane')) {
            event.preventDefault(); event.stopPropagation(); return;
          }
          if (shapeText.session && (event.target as Element).closest('.react-flow__node, .react-flow__pane') && !(event.target as Element).closest('.shape-text-session, .shape-text-actions')) {
            event.preventDefault(); event.stopPropagation();
            const itemId = (event.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id ?? null;
            void leaveShapeSelection(itemId, event.shiftKey); return;
          }
          // 标题输入、卡内快捷操作和键盘激活不放置对象。指针点普通标题仍沿用原规则。
          const target = event.target as Element;
          const cardControl = target.matches('.card-heading > :is(.card-title, .body-button)') ||
            (event.detail === 0 && target.matches('.card-heading > :is(.title-button, .move-handle)'));
          // 按住期间退出保存可能已失败，松开不能替用户重试并沿用这个落点。
          const shareTextSave = editingAtPress.current === "closingText" && !editing &&
            (shapePreset || canPlaceCardAfterText());
          const editBlocksPlacement = (editingAtPress.current || editingOnCanvas) && !shareTextSave;
          const canPlace = !cardControl && !target.closest('.canvas-text-input, .text-actions') &&
            !editBlocksPlacement && !busy && !historyBlocked;
          if (shapePreset && canPlace && (event.target as Element).closest('.react-flow__node, .react-flow__pane') && !(event.target as Element).closest('.card-actions, .text-actions, .react-flow__controls')) {
            event.preventDefault(); event.stopPropagation();
            const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
            void createShape(point.x, point.y); return;
          }
          if (texts.placing && canPlace && (event.target as Element).closest('.react-flow__node, .react-flow__pane') && !(event.target as Element).closest('.text-actions, .react-flow__controls')) {
            event.preventDefault(); event.stopPropagation(); const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }); void texts.create(point.x, point.y); return;
          }
          if (placing && canPlace && isCardPlacementTarget(target)) {
            event.preventDefault();
            event.stopPropagation();
            const start = placementPress.current;
            placementPress.current = null;
            if (event.detail > 0 && (start?.placement !== cardPlacement.current ||
              (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerId !== start.pointerId))) return;
            const point = flow.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            });
            void createCard(point.x, point.y);
            return;
          }
          const itemId = (event.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id;
          if (itemId && !(event.target as Element).closest('.nodrag, input, textarea, [contenteditable=true]') && canvasSelection.consumeClick(itemId, event.shiftKey, (id, extend) => {
            if (state?.strokes?.some(stroke => stroke.item.id === id)) void chooseStrokeItem(id, extend, (event.target as Element).closest<HTMLElement>('[tabindex]') ?? undefined);
            else { awaitBodySelection.current = false; clearConnectorSelection(true); canvasSelection.choose(id, extend); }
          })) { event.preventDefault(); event.stopPropagation(); }
        }}
        onPointerMoveCapture={event => {
          if (connectorEdit.input(event) || connectorCreate.input(event)) return;
          if (marqueeSelection.hasGesture()) {
            const { clientX, clientY } = event;
            edgeScroll.track({ x: clientX, y: clientY }, marqueeSelection.active, () => marqueeSelection.refresh({ clientX, clientY }));
          }
          strokeDraw.move(event);
        }}
        onPointerUpCapture={event => { if (!connectorEdit.input(event) && !connectorCreate.input(event)) strokeDraw.finish(event); }}
        onPointerCancelCapture={event => {
          if (disabledMovePointer.current?.pointerId === event.pointerId) disabledMovePointer.current = null;
        }}
        onMouseDownCapture={event => {
          // 保持空白落点直到 click，避免焦点离卡后复现的工具或署名接走 mouseup。
          if (placing && event.button === 0 && (event.target as Element).classList.contains('react-flow__pane') &&
            compactCardFocus()) event.preventDefault();
          const hit = (event.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id;
          if (hit && event.button === 0 && !(event.target as Element).closest('.nodrag, input, textarea, [contenteditable=true]'))
            canvasMove.mouseOrigin(hit, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }),
              { x: event.clientX, y: event.clientY });
        }}
        onTouchStartCapture={event => {
          // 画分区和空白起线已由 pointerdown 接管，避免同一次单指拖动也平移画布。
          if (event.touches.length === 1 && (frameDrag.current || connectorCreate.hasBlankTouch())) {
            event.stopPropagation();
            return;
          }
          const hit = (event.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id, touch = event.touches[0];
          if (hit && touch && !(event.target as Element).closest('.nodrag, input, textarea, [contenteditable=true]'))
            canvasMove.touchOrigin(hit, flow.screenToFlowPosition({ x: touch.clientX, y: touch.clientY }, { snapToGrid: false }),
              { x: touch.clientX, y: touch.clientY });
        }}
        onPointerDownCapture={(event) => {
          if ((event.target as Element).closest('.canvas-video-layer')) return;
          if (attachmentPick && annotationTargetAvailable() && event.button === 0 && (event.target as Element).closest(".react-flow__node-thought, .react-flow__node-canvasImage")) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const disabledCard = event.isPrimary && event.button === 0
            ? (event.target as Element).closest('.move-handle[aria-disabled="true"]')?.closest(".thought-card")
            : null;
          disabledMovePointer.current = disabledCard ? { card: disabledCard, pointerId: event.pointerId } : null;
          if (frameTool && event.button === 0 && (event.target as Element).classList.contains('react-flow__pane') && state) {
            event.preventDefault(); event.stopPropagation();
            frameDrag.current = { projectId: state.project.id, state,
              start: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }) };
            setFramePreview({ ...frameDrag.current.start, width: 0, height: 0 });
            return;
          }
          if (imageGeometry.cropping?.projectId === state?.project.id && state && event.button === 0 && !(event.target as Element).closest('.image-crop')) {
            event.preventDefault(); event.stopPropagation(); return;
          }
          if (connectorCreate.input(event, connectorEntries)) return;
          if (strokeDraw.start(event)) return;
          if (shapeText.session && (event.target as Element).closest('.react-flow__node, .react-flow__pane') && !(event.target as Element).closest('.shape-text-session, .shape-text-actions')) {
            event.preventDefault(); event.stopPropagation(); return;
          }
          canvasSelection.retirePointer();
          canvasMove.retirePointer();
          // 在已聚焦的标题内滑动时不创建拖卡会话，否则取消拖动会吞掉下一次 Enter。
          if (event.pointerType === 'touch' && event.isPrimary && scrollingCardTitle(event.target)) return;
          const hit = (event.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id;
          if (hit && event.button === 0 && !(event.target as Element).closest('.nodrag, input, textarea, [contenteditable=true]')) {
            const captured = canvasSelection.capture(hit, event.shiftKey);
            if (captured) {
              const member = captured.state.containment?.find(v => v.id === hit)?.parent?.kind === 'group';
              const movingItems = selectedItemIds(captured.state, captured.selection);
              const canDropInFrame = movingItems.some(id => !captured.state.videos?.some(video => video.item.id === id));
              frameDropSnapshot.current = canDropInFrame && (!member || captured.selection.targets.some(v => v.kind === 'group')) ? captured.state : null;
              canvasMove.arm(hit, captured.state, captured.selection,
              flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }),
              { x: event.clientX, y: event.clientY });
            }
          }
          if (
            event.button === 0 &&
            (event.target as HTMLElement).classList.contains(
              "react-flow__pane",
            ) &&
            !(event.target as HTMLElement).classList.contains("draggable") &&
            !placing &&
            !shapePreset &&
            !strokeDraw.mode &&
            !texts.placing &&
            !panTool
          ) {
            editorEpoch.current++;
            awaitBodySelection.current = false;
            marqueeSelection.begin(event.shiftKey);
          }
        }}
      >
        {state ? (
          <ReactFlow
            ref={canvasWheel}
            style={{ '--connector-controls-layer': connectorTargets.controlsLayer, '--export-viewport-transform': exportVisual?.transform, '--export-preview-height': exportVisual && `${exportVisual.height}px` } as CSSProperties}
            nodes={singleCardDragNodes ?? [...nodes, ...textNodes, ...canvasVideos, ...canvasImages, ...shapeNodes(state.shapes ?? [], selection, (id, extend) => void chooseCanvasItem(id, extend), busy || historyBlocked || placing || !!shapePreset || texts.placing || panTool, id => void beginShapeText(id), !!shapeText.session, (id, trigger) => void beginShapeAppearance(id, trigger), value => void removeShape(value), shapeMove.positions, shapeMove, composition.current || !!pendingAction.current || pose.pending || pose.dragging || canvasMove.dragging || texts.hasPending() || appearance.pending || cardLayout.pending, singleItemId, memberAction, annotationAction, layerProps), ...canvasStrokes].map(projectCanvasNode)}
            onNodeClick={(event, node) => {
              awaitBodySelection.current = false;
              clearConnectorSelection(event.shiftKey);
              canvasSelection.choose(node.id, event.shiftKey);
            }}
            autoPanOnNodeDrag={false}
            autoPanOnSelection={false}
            autoPanOnConnect={false}
            nodeDragThreshold={0}
            nodeClickDistance={canvasClickDistance}
            selectionOnDrag={!placing && !shapePreset && !strokeDraw.mode && !connectorCreate.mode && !panTool && !texts.placing && !shapeText.session && !connectorLabel.session}
            selectionKeyCode={null}
            multiSelectionKeyCode="Shift"
            selectionMode={SelectionMode.Full}
            panOnDrag={panTool ? [0, 1, 2] : [1, 2]}
            zoomOnDoubleClick={false}
            onSelectionEnd={event => marqueeSelection.finish(event)}
            onNodeDragStart={(event, node) => {
              if (canvasMove.pointerEnded(node.id)) return;
              if (canvasMove.pointerGate(node.id, event) === 'armed') return;
              beginCanvasNodeDrag(event, node);
            }}
            onNodeDrag={(event, node) => {
              if (canvasMove.pointerEnded(node.id)) return;
              const gate = canvasMove.pointerGate(node.id, event);
              if (gate === 'armed') return;
              const touch = 'touches' in event;
              const pointer = touch ? event.touches[0] ?? event.changedTouches[0] : event;
              if (!pointer) return;
              const client = { x: pointer.clientX, y: pointer.clientY };
              const preview = (afterPan: boolean) => {
                const world = flow.screenToFlowPosition(client, { snapToGrid: false });
                if (frameDropSnapshot.current) setFrameDropCandidate(frameCandidate(frameDropSnapshot.current, world)?.id ?? null);
                const point = canvasMove.point(node.id, node.position, world, touch);
                if (canvasMove.drag(point)) return;
                if (node.type === "canvasShape") { shapeMove.preview(node.id, point); return; }
                if (!texts.previewMove(node.id, point)) previewMove(point, bypass.current, afterPan);
              };
              bypass.current = event.altKey;
              if (gate === 'activate') beginCanvasNodeDrag(event, node);
              else preview(false);
              edgeScroll.track(client, () => canvasMove.hasMove() || !!moving.current || shapeMove.hasMove() || texts.hasMove(), () => {
                if (canvasMove.hasMove()) flushSync(() => preview(true));
                else preview(true);
              });
            }}
            onNodeDragStop={(event, node) => {
              edgeScroll.stop();
              frameDropSnapshot.current = null; setFrameDropCandidate(null);
              if (canvasMove.pointerEnded(node.id)) return;
              if (canvasMove.pointerArmed(node.id)) { canvasMove.endPointer(); return; }
              const point = canvasMove.point(node.id, node.position, canvasDragPoint(event), 'touches' in event);
              canvasMove.endPointer();
              canvasSelection.finishDrag();
              if (canvasMove.finish(point, canvasDragPoint(event))) return;
              if (node.type === "canvasShape") { shapeMove.finish(node.id, point, canvasDragPoint(event)); return; }
              if (texts.finishMove(point, canvasDragPoint(event))) return;
              cancelMoveFrame();
              pose.finish(alignedMove(point, 'altKey' in event && event.altKey).position, canvasDragPoint(event));
              moving.current = null;
              setGuides([]);
            }}
            onNodesChange={(changes) => {
              for (const change of changes)
                if (change.type === "position" && change.position) {
                  if (canvasMove.consumesPosition()) continue;
                  if (canvasMove.preview(change.id, change.position)) continue;
                  if (state.shapes?.some(shape => shape.item.id === change.id)) {
                    shapeMove.preview(change.id, change.position); continue;
                  }
                  // XYDrag also delivers these raw positions to onNodeDrag.
                  if (!texts.previewMove(change.id, change.position) && !moving.current) pose.preview(change.id, change.position);
                }
              const measured = changes.filter(
                (change) => change.type === "dimensions" && change.dimensions,
              );
              if (measured.length)
                setDimensions((previous) => {
                  let next = previous;
                  for (const change of measured) {
                    if (change.type !== "dimensions" || !change.dimensions) continue;
                    const current = next[change.id];
                    if (current?.width === change.dimensions.width && current.height === change.dimensions.height) continue;
                    if (next === previous) next = { ...previous };
                    next[change.id] = change.dimensions;
                  }
                  return next;
                });
            }}
            edges={[]}
            nodeTypes={nodeTypes}
            elevateNodesOnSelect={false}
            nodesDraggable
            nodesFocusable={false}
            nodesConnectable={false}
            deleteKeyCode={null}
            onPaneClick={(event) => {
              setFrameSelection(null);
              if (!event.shiftKey) setSelectedConnector(null);
              if (placing && !editingAtPress.current && !editingOnCanvas && !busy && !historyBlocked) {
                const point = flow.screenToFlowPosition({
                  x: event.clientX,
                  y: event.clientY,
                });
                void createCard(point.x, point.y);
              } else if (!event.shiftKey) setSelection([]);
              marqueeSelection.retire();
            }}
          >
            {canvasDots && <Background gap={24} size={1.5} color="var(--canvas-grid-color)" bgColor="var(--canvas-grid-surface)" />}
            <ViewportPortal>
              {!exportVisual && highlightedReference && referenceHighlight && <div key={referenceHighlight.key} aria-hidden="true"
                className="image-reference-highlight"
                data-image-item={referenceHighlight.kind === 'image' ? referenceHighlight.itemId : undefined}
                data-card-item={referenceHighlight.kind === 'card' ? referenceHighlight.itemId : undefined}
                style={{left:highlightedReference.item.pose.x,top:highlightedReference.item.pose.y,
                  width:highlightedReference.item.pose.width,height:highlightedReference.item.pose.height}} />}
              <CanvasFrames drawMemberIds={frameDrawMemberIds} dropCandidateId={frameDropCandidate} key={`${state.project.id}:${frameEditorEpoch}`} state={state} preview={framePreview} selectedId={exportVisual ? null : selectedFrameId} selectedIds={exportVisual ? [] : selectedFrameIds} choose={chooseFrame}
                focusId={frameEditorFocus.current?.projectId === state.project.id ? frameEditorFocus.current.id : null}
                onFocusRestored={id => { if (frameEditorFocus.current?.projectId === state.project.id && frameEditorFocus.current.id === id) frameEditorFocus.current = null; }}
                blocked={busy || historyBlocked || !!pendingAction.current} onDraft={noteFrameDraft}
                execute={(command, done, endEditing) => void action(command, done, { onSettled: () => {
                  if (!pendingAction.current && authority.current?.project.id === command.projectId) endEditing?.();
                } })} move={frameMove} />
              <CanvasGroups state={state} selection={exportVisual ? { targets: [], enteredGroupId: null } : canvasSelection.value} positions={{ ...pose.positions, ...canvasMove.positions, ...frameMove.positions, ...groupGeometry.poses }} geometry={groupGeometry}
                blocked={busy || historyBlocked || !!pendingAction.current || texts.hasPending()}
                addMembers={memberAddition ? ()=>void createSelectedGroup(true) : null} create={() => void createSelectedGroup()}
                createFrame={() => void createSelectedFrame()}
                ungroupSelected={() => void ungroupSelectedGroups()} ungroup={id => void ungroupSelected(id)}
                remove={id => void deleteSelectedCanvas(id)}
                enter={id => canvasSelection.set({ targets: [], enteredGroupId: id })}
                layer={layerProps} />
              {(state.connectors ?? []).map(value => <CanvasConnector key={value.id} value={value} selected={!exportVisual && selectedConnectors.includes(value.id)}
                resolve={drawnEndpoint}
                labelEditor={{ ...connectorLabel, begin: origin => void beginConnectorLabel(value.id, origin), finish: () => void finishConnectorLabel(),
                  history: travelConnectorLabel, locked: connectorLabelHistoryBusy,
                  blocked: busy || historyBlocked || composition.current || !!pendingAction.current || !!connectorLabel.session || connectorEdit.hasPending(),
                  move: (original, position) => original.label ? action({ commandId: crypto.randomUUID(), projectId: state.project.id, type: 'connector.label', expected: original.versionId,
                    payload: { id: original.id, label: { ...original.label, position } } }) : Promise.resolve(false) }}
                focus={connectorCreate.focusId === value.id || connectorEdit.focusId === value.id}
                focused={() => { if (connectorCreate.focusId === value.id) connectorCreate.focused(); if (connectorEdit.focusId === value.id) connectorEdit.focused(); }}
                onPositionPreview={noteLabelPositionPreview}
                drag={event => { if (!connectorLabel.session) connectorEdit.move(value, event); }}
                choose={extend => {
                  if (connectorCreate.hasPending() || connectorEdit.hasPending()) return;
                  if (connectorCreate.mode) connectorCreate.deactivate();
                  editorEpoch.current++; setFrameSelection(null);
                  if (!extend) setSelection([]);
                  setSelectedConnectors(previous => extend ? previous.includes(value.id) ? previous.filter(id => id !== value.id) : [...previous, value.id] : [value.id]);
                }} />)}
              {!connectorLabel.session && (state.connectors ?? []).filter(value => value.id === exclusiveConnector).map(value => <ConnectorHandles key={value.id} value={value}
                resolve={connectorTargets.resolve} blocked={busy || historyBlocked || composition.current || !!pendingAction.current}
                start={(endpoint, event) => connectorEdit.start(value, endpoint, event)} activate={(endpoint, origin) => connectorEdit.startKeyboard(value, endpoint, origin)} />)}
              <ConnectorPreview draft={connectorEdit.draft?.projectId === state.project.id ? connectorEdit.draft : null} />
              <ConnectorPreview draft={connectorDraft} snap={connectorSnap} />
              <ConnectorEntries values={connectorEntries} direct={!connectorCreate.mode && !connectorEdit.keyboardEndpoint && !connectorCreate.keyboardActive}
                choose={connectorEdit.keyboardEndpoint ? connectorEdit.chooseAnchor : connectorCreate.chooseAnchor}
                preview={connectorEdit.keyboardEndpoint ? connectorEdit.previewAnchor : connectorCreate.previewAnchor} />
              <StrokePreview draft={strokeDraw.draft} />
              {shapeText.session && <ShapeTextEditor key={shapeText.session.projectId + ":" + shapeText.session.value.id}
                session={shapeText.session} locked={shapeText.locked} error={shapeText.error}
                conflict={shapeText.conflict} recovering={shapeText.recovering} recover={() => void shapeText.recover()}
                change={shapeText.change} compose={shapeText.compose} finish={() => void shapeText.finish()}
                appearance={trigger => void beginShapeAppearance(shapeText.session!.value.id, trigger)} />}
              {guides.map((guide, i) => (
                <div
                  key={i}
                  className="alignment-guide"
                  data-axis={guide.axis}
                  style={
                    guide.axis === "x"
                      ? {
                          left: guide.position,
                          top: guide.start,
                          width: 1,
                          height: guide.end - guide.start,
                        }
                      : {
                          left: guide.start,
                          top: guide.position,
                          height: 1,
                          width: guide.end - guide.start,
                        }
                  }
                />
              ))}
            </ViewportPortal>
          </ReactFlow>
        ) : null}
        {state && !focusMode && <CanvasZoomTools />}
        {(showNoProjects || showEmptyCanvas) && (
          <section className="workspace-empty" aria-labelledby="workspace-empty-title">
            <img src={brandMark} width="55" height="55" alt="" />
            <h2 id="workspace-empty-title">{showNoProjects ? t.noProjects : t.start}</h2>
            {(showNoProjects || !showingPlacement) && <button type="button" aria-disabled={showNoProjects ? projectCreationBlocked : busy || historyBlocked}
              onClick={event => {
                if (showNoProjects ? projectCreationBlocked : busy || historyBlocked) return;
                if (showNoProjects) setNewProjectSource(event.currentTarget);
                else if (chooseCardPlacement()) event.currentTarget.closest('main')?.focus({ preventScroll: true });
              }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              {showNoProjects ? t.create : t.newCard}
            </button>}
            {!showNoProjects && <p>{t.paste}</p>}
          </section>
        )}
        {state && canvasVisible && !focusMode && !exportVisual && (stylingNewObject ||
          (!showingPlacement && !selectedConnectors.length && !selectedFrameIds.length && !canvasSelection.value.targets.length)) &&
          <NewToolAppearance key={styleTool + layout.chatVisible} tool={styleTool} compact={layout.chatVisible} full={connectorCreate.mode}
            blocked={toolsBlocked || !!connectorDraft || !preferences || workspaceAppearance.issue === 'denied'}
            styles={recentStyles} appearance={workspaceAppearance} />}
        {state && (connectorCreate.mode || connectorCreate.keyboardActive) && <ConnectorCreateControls active={connectorCreate.keyboardActive}
          allowBlank={connectorCreate.mode} focusFree={connectorCreate.draft?.startEndpoint.kind === 'free'}
          blocked={connectorCreate.keyboardBlocked()} composing={() => composition.current} start={connectorCreate.startBlank}
          preview={connectorCreate.previewFree} choose={connectorCreate.chooseFree} cancel={connectorCreate.cancelDraft} />}
        {state && connectorEdit.keyboardEndpoint && <ConnectorEndpointControls endpoint={connectorEdit.keyboardEndpoint}
          blocked={connectorEdit.keyboardBlocked()} composing={() => composition.current} preview={connectorEdit.previewFree}
          choose={connectorEdit.chooseFree} cancel={connectorEdit.cancel} />}
        {state && !stylingNewObject && (!connectorEdit.keyboardActive || connectorEdit.keyboardMoving) && (state.connectors ?? []).filter(value => value.id === exclusiveConnector).map(value =>
          <ConnectorPathControls key={value.id} moveOnly={focusMode} value={value} blocked={busy || historyBlocked || composition.current || !!pendingAction.current || connectorEdit.hasPending()}
            appearance={style => void afterConnectorLabel(value, prepared => { void action({ commandId: crypto.randomUUID(), projectId: state.project.id, type: 'connector.style', expected: prepared.versionId, payload: { id: prepared.id, style } }); })}
            reverse={reverseConnectors}
            editLabel={origin => void beginConnectorLabel(value.id, origin)}
            labelStyle={patch => void afterConnectorLabel(value, prepared => {
              if (prepared.label) void action({ commandId: crypto.randomUUID(), projectId: state.project.id, type: 'connector.label', expected: prepared.versionId,
                payload: { id: prepared.id, label: { ...prepared.label, ...patch } } });
            })}
            choose={(path, origin) => void afterConnectorLabel(value, prepared => connectorEdit.path(prepared, path, origin))} remove={() => void afterConnectorLabel(value, connectorEdit.remove)}
            move={{ active: connectorEdit.keyboardMoving, blocked: connectorEdit.keyboardBlocked(), composing: () => composition.current,
              start: origin => void afterConnectorLabel(value, prepared => connectorEdit.startKeyboard(prepared, 'line', origin)), preview: connectorEdit.previewMove, finish: connectorEdit.chooseMove, cancel: connectorEdit.cancel }} />)}
        {state && (selectedChatCards.length > 0 || selectedChatImages.length > 0 || selectedChatObject) &&
          <div className="chat-context-tools" role="toolbar" aria-label={ui("选区对话操作")} ref={setCardContextToolbar} />}
        {state && !stylingNewObject && selectedConnectors.length > 1 && <div className="creation-tools connector-tools" role="toolbar" aria-label={ui("连线多选")}>
          <span>{ui("已选")} {selectedConnectors.length} {ui("条连线")}</span><button type="button" disabled={busy || historyBlocked || composition.current || !!pendingAction.current || connectorEdit.hasPending()} onClick={reverseConnectors}>{ui("反转方向")}</button>
        </div>}
        {state && (
          <div className="canvas-dock-stack" onFocus={({ target }) => {
            if (!target.matches('button.canvas-tool-button:focus-visible')) return;
            const row = target.closest<HTMLElement>('.canvas-tool-dock, .canvas-quick-tools');
            if (!row || row.scrollWidth <= row.clientWidth) return;
            const left = row.getBoundingClientRect().left + row.clientLeft;
            const right = left + row.clientWidth;
            const button = target.getBoundingClientRect();
            if (button.left >= left && button.right <= right) return;
            // 快捷栏按按钮起点吸附，只补右侧裁切量会弹回。其余按钮就近露全，只滚动当前栏。
            const alignStart = button.left < left || getComputedStyle(target).scrollSnapAlign === 'start';
            row.scrollLeft += alignStart ? button.left - left : button.right - right;
          }}>
            {canvasVisible && !focusMode && <div className="canvas-quick-tools" data-project-action role="group" aria-label={ui("快捷操作")}>
              {historyTools}
              <span className="canvas-tool-divider" role="separator" aria-orientation="vertical" />
              <CanvasToolButton label="删除" disabled={toolsBlocked || !removeSelection} onClick={removeSelection} />
              <CanvasToolButton label="创建副本" disabled={toolsBlocked || !snapshotActions.canCopy} onClick={snapshotActions.duplicate} />
              <SnapshotMenu key={state.project.id} {...snapshotActions} />
              {toolLock && <svg role="img" aria-label={t.toolLock + ' ' + t.on + ' · Q'} className="canvas-tool-lock"
                width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>}
            </div>}
          {!focusMode && <div className="canvas-tool-dock" ref={canvasVisible ? observeCreationDockHeight : undefined} role="group" aria-label={ui("创作工具")}>
            <CanvasToolButton label="选择"
              aria-disabled={strokeDraw.hasPending() || connectorCreate.hasPending() || undefined}
              aria-pressed={!placing && !shapePreset && !strokeDraw.mode && !connectorCreate.mode && !panTool && !texts.placing && !frameTool && !attachmentPick}
              onClick={chooseSelectionTool}
            />
            <CanvasToolButton label="移动"
              aria-disabled={strokeDraw.hasPending() || connectorCreate.hasPending() || undefined}
              aria-pressed={panTool}
              onClick={() => { if (chooseSelectionTool()) setPanTool(true); }}
            />
            <span className="canvas-tool-divider" aria-hidden="true" />
            <CanvasToolButton label="对齐吸附" data-snap-tool aria-pressed={snap}
              hint={snap ? ui("对齐吸附：开（拖动时按 Alt 临时关闭）") : ui("对齐吸附：关")}
              disabled={!preferences || workspaceAppearance.issue === 'denied'}
              onClick={() => workspaceAppearance.save({ alignmentSnap: !snap })}
            />
            <CanvasToolButton label="分区" aria-pressed={frameTool} disabled={busy || historyBlocked || strokeDraw.drawing}
              onClick={() => {
                beginCreationToolChoice();
                strokeDraw.setMode(null); setPlacing(false); setShapePreset(null); texts.setPlacing(false); setPanTool(false); setFrameTool(false);
                setFrameTool(true);
              }} />
            <span className="canvas-tool-divider" aria-hidden="true" />
            <CanvasToolButton label="卡片" toolLock={toolLock} hint="新建卡片"
              aria-pressed={placing}
              disabled={busy || historyBlocked}
              onClick={chooseCardPlacement}
            />
            <CanvasToolButton label="连线" toolLock={toolLock} aria-pressed={connectorCreate.mode} disabled={stylesUnavailable || busy || historyBlocked || connectorCreate.hasPending() || strokeDraw.hasPending()}
              onClick={() => {
                if (!authority.current?.project.id || connectorCreationBlocked() || connectorCreate.hasPending()) return;
                setAnnotationPick(null);
                connectorEdit.cancel();
                void connectorCreate.activate();
              }} />
            <CanvasToolButton label="文字" toolLock={toolLock} aria-pressed={texts.placing} disabled={busy || historyBlocked || strokeDraw.drawing} onClick={() => { beginCreationToolChoice(); strokeDraw.setMode(null); setPlacing(false); setShapePreset(null); setPanTool(false); setFrameTool(false); texts.setPlacing(true); }} />
            <ShapeTools toolLock={toolLock} placing={shapePreset} disabled={stylesUnavailable || busy || historyBlocked || strokeDraw.drawing} choose={type => {
              beginCreationToolChoice();
              setStyleTool('shape');
              strokeDraw.setMode(null); setPlacing(false); texts.setPlacing(false); setPanTool(false); setFrameTool(false); setShapePreset(type);
            }} />
            <StrokeTools active={strokeDraw.mode} styles={recentStyles} disabled={stylesUnavailable || busy || historyBlocked || strokeDraw.drawing} choose={chooseStroke} />
            <span className="canvas-tool-divider" aria-hidden="true" />
            <CanvasToolButton label="图片" disabled={busy || historyBlocked || imageInput.pending || strokeDraw.drawing} onClick={() => imageFile.current?.click()} />
            <AddVideoLink key={state.project.id} disabled={busy || historyBlocked || !!pendingAction.current || strokeDraw.hasPending() || connectorCreate.hasPending()}
              add={addVideo} viewingId={viewingVideoId} closeViewer={closeVideoViewer} />
            <input ref={imageFile} type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml"
              onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void imageInput.begin(file); }} />
          </div>}
            <div className="canvas-tool-feedback">
              {imageInput.error && <section ref={showImageFeedback} aria-label={ui("图片导入失败")}>
                <p role="alert">{typeof imageInput.error === 'string' ? feedback(imageInput.error)
                  : ui('{0}：{1}', imageInput.error.name, feedback(imageInput.error.reason))}</p>
                <button onClick={() => void imageInput.retry()}>{ui("重试图片保存")}</button>
              </section>}
              {imageInput.active && <button ref={imageInput.error ? undefined : showImageFeedback} className="image-import-cancel" disabled={!imageInput.cancellable} onClick={imageInput.cancel}>{ui("取消图片导入")}</button>}
              {imageInput.recoveryError && <p role="alert">{feedback(imageInput.recoveryError)}</p>}
              {projectRecoveries.map(record =>
                <button key={record.key} className="image-import-recover" disabled={imageInput.active || busy || historyBlocked} onClick={() => void imageInput.recover(record.key)}>{ui("恢复未确认图片")}</button>)}
              {texts.error && <span role="alert">{feedback(texts.error)}</span>}
              {!hasImageFeedback && placementFeedback}
            </div>
            {hasImageFeedback && <div className="canvas-placement-feedback">{placementFeedback}</div>}
          </div>
        )}
      </main>
      {panelCard && (
        <WorkspacePortal.Provider value={boardTools}>
        <WritingBoard
          key={state!.project.id}
          projectId={state!.project.id} cardId={panelCard.id} opened={bodyOpened}
          reading={readingTrail}
          appearance={workspaceAppearance}
          openSettings={workspaceAccess === 'ready' && !attachmentPick && !guideEditInProgress
            ? source => { if (!composition.current) setSettingsSource(source); } : undefined}
          view={visibleMainView} changeView={changeMainView} mainVisible={layout.mainVisible}
          workspaceWidth={mainWidth} narrow={narrowBoard} canvasMinimum={layout.sidebar ? 280 : 480}
          title={draftView[draftKey(state!.project.id, panelCard.id, "title")]?.value ?? panelCard.title}
          status={boardStatus}
          identifyCard={!!currentBody && (singleItemId !== currentBody.item.id || selectedConnectors.length > 0 || selectedFrameIds.length > 0)}
          saveFailure={boardFailure}
          editTitle={newBoardCard && !historyBlocked ? () => {
            breakBodyGroup();
            titleGroup.current = { cardId: newBoardCard.id, id: crypto.randomUUID() };
            setBoardTitle({ ...newBoardCard, editing: true });
          } : undefined}
          titleEditor={currentBody && newBoardCard?.editing && boardVisible ? (
            <InlineTitle key={currentBody.id} compact={false} blocked={historyBlocked}
              value={draftView[draftKey(state!.project.id, currentBody.id, 'title')]?.value ?? currentBody.title}
              onChange={value => change('title', currentBody, value)} onComposition={compose}
              onFinish={() => {
                setBoardTitle({ ...newBoardCard, editing: false });
                titleGroup.current = null;
                void flush();
              }} />
          ) : undefined}
          navigation={<BoardNavigation back={readingTrail.back} forward={readingTrail.forward} create={currentBody && !busy && !historyBlocked && !pendingAction.current ? createBoardCard : undefined}
            projectId={state!.project.id} revoke={() => {
            if (authority.current?.project.id === state!.project.id) revokeWorkspaceView();
          }} cards={state!.cards} connectors={state!.connectors ?? []} current={panelCard.id} visible={boardVisible}
            floating={mainWidth < 720 || visibleMainView === 'split'} navigate={navigateBoard} />}
          onClose={closeWritingBoard}
        >
          {currentBody && <ProjectTags key={state!.project.id + ':' + currentBody.id} state={state!} card={currentBody} blocked={busy || historyBlocked} execute={action} refresh={refresh} unavailableActionId={unavailableActionId} undo={id => void travel('undo', id)} />}
          {currentBodyData && <CardAttachmentList key={currentBodyData.card.id}
            card={currentBodyData.card} projectCards={currentBodyData.attachmentTargets} blocked={currentBodyData.historyBlocked} writeBlocked={currentBodyData.attachmentWriteBlocked}
            onOpen={currentBodyData.onOpenAttachment} onRemove={currentBodyData.onRemoveAttachment}
            onAdd={currentBodyData.onAddAttachment} onCopy={currentBodyData.onCopyAttachment} showAddWhenEmpty />}
          {currentBody && <BodyFind key={state!.project.id + ":" + currentBody.id + ":" + bodyOpened} projectId={state!.project.id} card={currentBody} updating={!!draftView[draftKey(state!.project.id, currentBody.id, "body")]} seed={searchSeed?.result.cardId === currentBody.id ? searchSeed : null} onReading={setBodySearchReading} />}
          {!currentBody ? (
            <section className="deleted-body" aria-label={ui("已删除卡片")}>
              <p>{ui("这张卡片已删除")}</p>
              <button
                disabled={historyBlocked || !deletedBody?.canRestore}
                onClick={() => {
                  const actionId = deletedBody?.actionId;
                  if (actionId) void travel(deletedBody!.direction, actionId);
                }}
              >
                {ui("撤销删除")}
              </button>
              <div aria-live="polite">{!deletedBody?.canRestore && <p>{ui("这次删除的恢复已不可用")}</p>}</div>
            </section>
          ) : null}
          <ParagraphEditor
            codePreferences={workspaceAppearance.value}
            key={"body-editor:" + state!.project.id + ":" + panelCard.id}
            projectId={state!.project.id}
            onMediaRetry={block=>{void mediaQueue.retry(block);}}
            readingIdentity={state!.project.id + ":" + panelCard.id}
            searchReading={bodySearchReading?.result.cardId === panelCard.id ? bodySearchReading : null}
            blocks={(() => {
              const draft = draftView[draftKey(state!.project.id, panelCard.id, "body")];
              return draft?.blocks ?? (draft ? [{ ...panelCard.body.blocks[0]!, text: draft.value }] : panelCard.body.blocks);
            })()}
            readOnly={historyBlocked || !currentBody}
            onChange={(blocks, inputType, cursor) => { if (currentBody) change("body", currentBody, bodyText({ blocks }), { inputType, ...cursor }, blocks); }}
            onOriginalCopy={(before,after)=>{ if (currentBody) void copyOriginalBody(currentBody.id,before,after); }}
            onSelect={(cursor: TextCursor) => {
              const group = bodyGroup.current;
              if (!composition.current && group && (cursor.start !== group.start || cursor.end !== group.end || cursor.blockId !== group.blockId)) breakBodyGroup();
            }}
            onComposition={compose}
            onHistory={direction => travel(direction)}
            onFinish={() => { breakBodyGroup(); void flush(); }}
          />
        </WritingBoard>
        </WorkspacePortal.Provider>
      )}
      {pose.conflict && !conflict && (
        <section className="conflict-panel" aria-label={ui("布局冲突")}>
          <h2>{ui("布局已由其他调用者更新")}</h2>
          <p>
            {ui("已保存位置：")}{pose.conflict.pose.x}, {pose.conflict.pose.y}
          </p>
          {pose.conflict.placements.map(value => <p key={value.id}>{value.label}</p>)}
          <p>{ui("画布保留你本次移动的位置，确认后保存；对方版本保留在历史中。")}</p>
          <button onClick={pose.resolveConflict}>{ui("确认保留本次位置")}</button>
        </section>
      )}
      {shapeMove.conflict && <section className="conflict-panel" aria-label={shapeMove.conflict.type === "shape.transform" ? ui("形状尺寸保存冲突") : ui("形状位置保存冲突")}>
        <h2>{ui("形状布局已由其他调用者更新")}</h2>
        <p>{ui("本次位置：")}{shapeMove.conflict.local.x}, {shapeMove.conflict.local.y}</p>
        <p>{ui("已保存位置：")}{shapeMove.conflict.remote.item.pose.x}, {shapeMove.conflict.remote.item.pose.y}</p>
        {shapeMove.conflict.parentName && <p>{ui("本次位置的分区：")}{shapeMove.conflict.parentName}</p>}
        {shapeMove.conflict.type === "shape.transform" ? <>
          <p>{ui("本次尺寸：")}{shapeMove.conflict.local.width}, {shapeMove.conflict.local.height}</p>
          <p>{ui("已保存尺寸：")}{shapeMove.conflict.remote.item.pose.width}, {shapeMove.conflict.remote.item.pose.height}</p>
          <p>{ui("确认后保存本次位置和尺寸，保留当前内容；对方布局仍可从历史回查。")}</p>
        </> : <p>{ui("确认后只保存本次位置，保留当前内容和尺寸；对方位置仍可从历史回查。")}</p>}
        <button disabled={shapeMove.working} onClick={shapeMove.resolveConflict}>{shapeMove.conflict.type === "shape.transform" ? ui("确认保留本次尺寸") : ui("确认保留本次位置")}</button>
      </section>}
      {shapeMove.deleted && <section className="conflict-panel" aria-label={ui("形状调整目标已删除")}>
        <h2>{ui("形状调整目标已删除")}</h2>
        <p>“{shapeMove.deleted.value.content.shortText || ui("形状")}{ui("”已删除。取消只放弃本次未完成的调整，不恢复形状；已确认的操作仍保留在历史中。")}</p>
        <button disabled={shapeMove.working} onClick={() => void shapeMove.discardDeleted()}>{ui("取消本次调整")}</button>
      </section>}
      {shapeAppearance && <ShapeAppearance binding={shapeAppearance} close={closeShapeAppearance}
        publish={value => { if (authority.current?.project.id === value.project.id) updateState(value); }} />}
      {texts.conflict && <TextConflictPanel value={texts.conflict} resolve={texts.resolveConflict} />}
      {texts.mixedConflict && <CanvasMoveConflictPanel value={texts.mixedConflict} abandon={texts.abandonMixedMove} />}
      {conflict && (
        <section className="conflict-panel" aria-label={ui("保存冲突")}>
          <h2>
            {conflict.draft.field === "body" ? ui("正文") : ui("标题")}
            {ui("已由其他调用者更新")}
          </h2>
          <p>
            {ui("比较两份内容并明确选择。选择生效前，会先将另一份保存为可恢复副本。")}
          </p>
          <label>
            {ui("已保存的")}{conflict.draft.field === "body" ? ui("正文") : ui("标题")}
            <textarea
              readOnly
              value={
                conflict.draft.field === "body"
                  ? bodyText(conflict.remote.body)
                  : conflict.remote.title
              }
            />
          </label>
          <label>
            {ui("我的")}{conflict.draft.field === "body" ? ui("正文") : ui("标题")}
            <textarea
              readOnly
              value={
                draftView[
                  draftKey(
                    conflict.draft.projectId,
                    conflict.draft.cardId,
                    conflict.draft.field,
                  )
                ]?.value ?? conflict.draft.value
              }
            />
          </label>
          <button onClick={() => void resolveConflict("mine")}>
            {ui("确认保留我的")}{conflict.draft.field === "body" ? ui("正文") : ui("标题")}
          </button>
          <button onClick={() => void resolveConflict("remote")}>
            {ui("确认保留已保存的")}{conflict.draft.field === "body" ? ui("正文") : ui("标题")}
          </button>
        </section>
      )}
      {connectorLabel.session?.projectId === state?.project.id && !state?.connectors?.some(line => line.id === connectorLabel.session?.value.id) &&
        <DetachedConnectorLabelEditor editor={{ ...connectorLabel, finish: () => void finishConnectorLabel(), history: travelConnectorLabel, locked: connectorLabelHistoryBusy }} />}
      {(connectorLabel.recoveryError || connectorLabel.recoveries.some(record => record.value.session.projectId === state?.project.id)) &&
        <section className="recovery-panel" aria-label={ui("连线文字恢复")}>
          {connectorLabel.recoveryError && <p role="alert">{feedback(connectorLabel.recoveryError)}</p>}
          {connectorLabel.recoveries.filter(record => record.value.session.projectId === state?.project.id).map(record =>
            <button key={record.key} disabled={busy || historyBlocked || !!connectorLabel.session}
              onClick={() => void recoverConnectorLabel(record.key, record.value.session.value.id)}>{record.value.purpose === 'preserved-remote' ? ui("查看已保存文字副本") : ui("恢复连线文字")}</button>)}
        </section>}
      {hasRecovery && (
        <section className="recovery-panel" aria-label={ui("草稿恢复")}>
          <h2>{ui("可恢复草稿")}</h2>
          {recoveryAlert}
          {recoveries
            .filter((r) => r.value.projectId === state?.project.id)
            .map((entry) => (
              <article key={entry.key}>
                <p>
                  {state?.cards.find((c) => c.id === entry.value.cardId)
                    ?.title || ui("原卡片")}
                </p>
                <pre>{entry.value.drafts.map((d) => d.value).join("\n")}</pre>
                <button disabled={historyBlocked} onClick={() => void restoreDraft(entry)}>
                  {ui("恢复草稿")}
                </button>
              </article>
            ))}
        </section>
      )}
      {state && deletedRecovery &&
        deletedRecovery.projectId === state.project.id &&
        !state?.cards.some((c) => c.id === deletedRecovery?.cardId) && (
          <aside className="body-editor" aria-label={ui("已删除卡片")}>
            <h2>{ui("这张卡片已删除")}</h2>
            <p>{ui("原草稿仍保留在恢复区。")}</p>
            <button
              disabled={historyBlocked || !deletedRecovery?.actionId}
              onClick={() => {
                if (deletedRecovery?.actionId)
                  void travel(deletedRecovery.direction ?? "redo", deletedRecovery.actionId);
              }}
            >
              {ui("撤销删除")}
            </button>
            <div aria-live="polite">
              {(!deletedRecovery.actionId || unavailableActionId === deletedRecovery.actionId) && <p>{ui("这次删除的恢复已不可用")}</p>}
            </div>
            <button onClick={() => setDeletedRecovery(null)}>{ui("关闭")}</button>
          </aside>
        )}
      {!hasRecovery && recoveryAlert}
      <div aria-live="polite" aria-atomic="true">
        {historyNotice && <div className="history-notice" ref={positionHistoryNotice}>
          {ui(historyNotice.action === 'history.undo' ? '已撤销：{0}' : '已重做：{0}',
            historyNotice.systemTitle ? ui(historyNotice.title) : historyNotice.title || ui('未命名卡片'))}
        </div>}
      </div>
      <div className="save-state">
        {attachmentReadPending && <>
          {saveStatus !== ATTACHMENT_READ_FAILED && <span role="alert">{ui(ATTACHMENT_READ_FAILED)}</span>}
          <button type="button" disabled={busy || historyBlocked}
            onClick={() => void action(attachmentReadPending.command, attachmentReadPending.onDone, attachmentReadPending.options)}>
            {ui("重新读取附件")}
          </button>
        </>}
        {state && attachmentResult && attachmentResult.projectId !== state.project.id && <>
          <span role={attachmentResult.outcome === "rejected" ? "alert" : undefined} aria-live="polite">
            {attachmentResult.outcome === "saved" ? ui("上一项目附件已保存") : ui('上一项目附件未添加 · {0}', feedback(attachmentResult.message))}
          </span>
          <button onClick={() => setAttachmentResult(null)}>{ui("关闭附件提示")}</button>
        </>}
        {previousProjectSave && previousProjectFeedback && <>
          <span role="alert">{feedback(previousProjectFeedback.message)}</span>
          <span data-previous-project-save-controls onMouseDown={event => event.preventDefault()}>
            <button disabled={busy || historyBlocked || previousProjectSave.rejected !== undefined}
              onClick={() => void action(previousProjectSave.command, previousProjectSave.onDone, previousProjectSave.options)}>{ui("重试上一项目保存")}</button>
            {previousProjectSave.rejected && <button disabled={busy} onClick={() => void abandonStructure(previousProjectSave)}>{ui("放弃本次创建")}</button>}
          </span>
        </>}
        {connectorCreate.error && <><span role="alert">{feedback(connectorCreate.error)}</span>
          {connectorCreate.retryable && <button disabled={connectorCreate.working} onClick={() => void connectorCreate.retry()}>{ui("重试保存连线")}</button>}
          {connectorCreate.rejected && <button disabled={connectorCreate.working} onClick={() => void connectorCreate.abandon()}>{ui("放弃本次连线")}</button>}</>}
        {connectorCreate.recoveries.map(record => <button key={record.key} disabled={connectorCreate.working}
          onClick={() => void connectorCreate.recover(record.key)}>{ui("恢复未确认连线")}</button>)}
        {imageGeometry.error && <><span role="alert">{feedback(imageGeometry.error)}</span>{imageGeometry.rejected
          ? <button onClick={() => void imageGeometry.abandon()}>{ui("放弃本次图片调整，保留已保存状态")}</button>
          : <button onClick={() => void imageGeometry.retry()}>{ui("重试图片调整")}</button>}</>}
        {!pendingAction.current && strokeRecoveries.filter(record => record.command.projectId === state?.project.id).map(record =>
          <button key={record.key} disabled={busy || historyBlocked} onClick={() => void recoverStrokeCreate(record.key)}>{ui("恢复未确认笔迹")}</button>)}
        {state && strokeRecoveryError && <span role="alert">{feedback(strokeRecoveryError)}</span>}
        {!shapeAppearance && shapeRecoveries.filter(record => record.value.projectId === state?.project.id).map(record =>
          <button key={record.key} onClick={() => void recoverShapeAppearance(record.key)}>{ui("恢复形状外观草稿")}</button>)}
        {state && shapeRecoveryError && <span role="alert">{feedback(shapeRecoveryError)}</span>}
        {!shapeAppearance && !shapeText.session && shapeTextRecoveries.filter(record => record.value.session.projectId === state?.project.id).map(record =>
          <button key={record.key} onClick={() => void recoverShapeText(record.key)}>{ui("恢复形状文字草稿")}</button>)}
        {state && shapeTextRecoveryError && <span role="alert">{feedback(shapeTextRecoveryError)}</span>}
        {shapeMove.error && <><span role="alert">{feedback(shapeMove.error)}</span><button disabled={shapeMove.working || !!shapeMove.conflict} onClick={() => void shapeMove.retry()}>{shapeMove.transforming ? ui("重试保存形状尺寸") : ui("重试保存形状位置")}</button></>}
        {texts.mixedRecoveries.map(record => <button key={record.key} onClick={() => texts.recoverMixedMove(record.key)}>{record.value.command.type === 'video.resize' ? ui("恢复视频缩放") : ui("恢复混合移动草稿")}</button>)}
        {texts.conflictRecoveries.map(record => <button key={record.key} onClick={() => void recoverCanvasText(record.key, 'conflict')}>{ui("恢复独立文字草稿")}</button>)}
        {texts.createRecoveries.map(record => <button key={record.key} onClick={() => void recoverCanvasText(record.key, 'create')}>{ui("恢复独立文字草稿")}</button>)}
        {texts.formatRecoveries.map(record => <button key={record.key} onClick={() => void recoverCanvasText(record.key, 'format')}>{ui("恢复独立文字草稿")}</button>)}
        {texts.recoveries.map(record => <button key={record.key} onClick={() => void recoverCanvasText(record.key, 'draft')}>{ui("恢复独立文字草稿")}</button>)}
        {texts.error && <><span role="alert">{feedback(texts.error)}</span><button onClick={() => void texts.retry()}>{ui("重试{0}保存", ui(texts.operationScope))}</button></>}
        {texts.createRejected && <button onClick={texts.abandonCreate}>{ui("放弃本次文字创建")}</button>}
        {mediaQueue.hasUnconfirmed && <button onClick={mediaQueue.retryUnconfirmed} disabled={historyBlocked}>{ui("重试媒体保存确认")}</button>}
        <span role="status" aria-live="polite">
          {(connectorCreate.working ? t.saving : ui(shapeMove.status || shapeText.status || texts.status || '') || (appearance.error
            ? ui("外观保存未完成")
            : appearance.pending
              ? ui("外观等待保存…")
              : cardLayout.error
                ? ui("卡面布局保存未完成")
                : cardLayout.pending
                  ? ui("卡面布局等待保存…")
                  : pose.error
                    ? ui("布局保存未完成")
                    : pose.pending || pose.dragging
                      ? ui("布局等待保存…")
                      : recovery.current?.damaged && status === savedLocally
                        ? ui("部分恢复记录未确认")
                        : typeof saveStatus === 'string' ? ui(saveStatus)
                        : 'drop' in saveStatus ? saveStatus.drop.map(({ name, reason }) =>
                          name ? ui('{0}：{1}', name, feedback(reason)) : feedback(reason)).join(language === 'en' ? ' · ' : '；')
                        : 'imported' in saveStatus ? workspaceAccess === 'revoked' ? null : language === 'en'
                          ? `Previous import completed. Working directory for “${saveStatus.imported.name}”: ${saveStatus.imported.workspaceDirectory ?? 'not linked'}.`
                          : `前一次导入已生效。项目「${saveStatus.imported.name}」的工作目录：${saveStatus.imported.workspaceDirectory ?? '尚未绑定'}。`
                        : t[saveStatus.key]))}
        </span>
        {exportStatus && <span className="export-operation-status" role={exportStatus.phase === 'failed' ? 'alert' : 'status'} aria-live={exportStatus.phase === 'failed' ? 'assertive' : 'polite'}>
          {exportStatus.message[language]}
        </span>}
        {(appearance.error || appearance.pending || cardLayout.error) && (
          <>
            {(appearance.error || cardLayout.error) && (
              <span role="alert">
                {[appearance.error, cardLayout.error]
                  .filter(Boolean).map(detail => feedback(detail!))
                  .join(language === 'en' ? ' · ' : "；")}
              </span>
            )}
            {appearance.pending && (
              <button
                onClick={() => void appearance.flush()}
                disabled={!!appearance.conflict}
              >
                {ui("重试外观保存")}
              </button>
            )}
            {appearance.conflict && (
              <button onClick={() => void appearance.reapply()}>
                {ui("确认保留我的外观")}
              </button>
            )}
            {cardLayout.error && (
              <button onClick={() => void cardLayout.flush()}>
                {ui("重试卡面布局")}
              </button>
            )}
          </>
        )}
        {!!visibleError && retryFailure === pendingBodyFailure && displayedError && displayedError !== visibleError && <span role="alert">{displayedError}</span>}
        {!boardDraftFailure && draftSaveFailure}
        {saveFailure && !boardSaveFailure && saveFailure}
        {saveFailure && currentProjectPending?.rejected && <button disabled={busy} onClick={() => void abandonStructure(currentProjectPending)}>
          {CREATORS_WITH_PENDING_ACTION.has(currentProjectPending.command.type) ? ui("放弃本次创建") : currentProjectPending.command.type === 'text.delete' ? ui("放弃本次删除") : currentProjectPending.command.type.startsWith('frame.') ? ui("放弃本次分区操作") : ui("放弃本次组合操作")}
        </button>}
      </div>
      </div>
      </WorkspacePortal.Provider>
      {renaming && (
        <WorkspaceProjectDialog dialog={renameDialog} label={t.renameProject} dismiss={() => { if (!busy) closeRename(); }}>
          <form
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) {
                if (event.key === 'Enter') event.preventDefault();
                return;
              }
              if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
              const controls = event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled)');
              const first = controls[0], last = controls[controls.length - 1];
              if (event.shiftKey ? event.target === first : event.target === last) {
                event.preventDefault();
                (event.shiftKey ? last : first)?.focus();
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (state && name.trim() && !busy && !historyBlocked)
                void action(
                  {
                    commandId: crypto.randomUUID(),
                    projectId: renaming,
                    type: "project.rename",
                    expected: state.project.versionId,
                    payload: { name },
                  },
                  closeRename,
                );
            }}
          >
            <h2>{t.renameProject}</h2>
            <label htmlFor="project-name">{t.projectName}</label>
            <input
              id="project-name"
              maxLength={240}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div>
              <button type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) closeRename(); }}>
                {t.cancel}
              </button>
              <button
                type="submit"
                aria-disabled={busy || historyBlocked || !name.trim() || undefined}
              >
                {t.saveName}
              </button>
            </div>
            {error instanceof Error && pendingAction.current?.command.type === 'project.rename' &&
              <p role="alert">{displayedError}</p>}
            <DialogLanguage />
          </form>
        </WorkspaceProjectDialog>
      )}
    </div>
    </Tooltips>
    </DialogAppearance>
    </WorkspaceLanguage>
  );
}
startWorkspacePage(() => createRoot(document.getElementById("root")!).render(
  location.pathname === EXPORT_RENDERER_PATH ? <SelectionExportRenderer thought={ThoughtCard} /> : <ReactFlowProvider>
    <Workspace />
  </ReactFlowProvider>,
));
