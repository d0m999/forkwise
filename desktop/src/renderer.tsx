import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { guardPress } from "./press";
import { createRoot } from "react-dom/client";
import { ColorSchema } from "@blocksuite/affine-model";
import { Bold, ChevronLeft, ChevronRight, Ellipsis, Layers, Maximize2, Minimize2, Magnet, FileImage, LockKeyhole, NotebookPen, Plus, Redo2, Search, Undo2, X } from "lucide-react";
import { CanvasMenu } from "./command-menu";
import { blockPlainText } from "../../backend/src/mapping/body-text";
import type { DesktopBridge, ServiceStatus, Travel } from "./bridge";
import { connectorVersions, followerVersions, type CardIndex, type Command, type Directory, type Research } from "./commands";
import { SaveQueue, errorCode, type SaveState, type SaveStatus, type TextSnapshot } from "./save-queue";
import { Recovery, pendingSlot, type ImageImport } from "./recovery";
import { WritingMatches, type Match } from "./search-preview";
import { SearchPanel } from "./search-panel";
import { TagEditor } from "./tag-editor";
import { CardControls, measureTitle } from "./card-controls";
import { Divider, useChatLayout, useReadingPosition, useWorkbenchLayout } from "./workbench-layout";
import { Navigation } from "./navigation";
import { Modal, usePreferences, type Preferences, type Translate } from "./preferences";
import { Draft, type DraftActions } from "./draft";
import { showConnectorStyles, showConnectorSummary } from "./connector-tools";
import { Editors, type OriginalBody } from "./editors";
import type { CanvasClipboard } from "./canvas-commands";
import "@toeverything/theme/style.css";
import "./renderer.css";

declare global { interface Window { forkwise: DesktopBridge } }
type Creation = Extract<Command, { type: "project.create" }>;
type ProjectScope = Pick<Creation, "projectId" | "activation">;
type ProjectLoad = {
  projectId: string | undefined; activation: string | undefined; withdrawn?: boolean; latest?: Directory;
  switchFailure: string | undefined;
  creationPoll?: { request: Creation; stage: PendingAccess };
  denied?: Set<string>;
};
type PendingAccess = "pending" | "restricted" | "unverified";
type CreationState = { request: Creation; stage: PendingAccess | "opening" | "unopened" | "withdrawn" };

function awaitingReceipt(stage: CreationState["stage"]) {
  return stage === "pending" || stage === "unverified" || stage === "restricted";
}

async function pendingAccess(dir: Directory, request: Creation): Promise<PendingAccess> {
  if (request.activation !== dir.activation) return "restricted";
  if (dir.projects.some(p => p.id === request.projectId)) return "pending";
  try {
    await window.forkwise.readResearch({ type: "creation.access", activation: request.activation, projectId: request.projectId });
    return "pending";
  } catch (failure) {
    return errorCode(failure) === "DENIED" ? "restricted" : "unverified";
  }
}
const blank: SaveState = { status: "saved", error: "" };
const accessLost = (code: string) => code === "DENIED" || code === "ACTIVATION_CHANGED";
type ReadingPoint = { id: string; top: number };
const shortcutText = (target: Element | null) => target?.closest("input,textarea,.codex,dialog,#project-navigation,[role=menu]");

function textStyleValue(value: unknown, t: Translate) {
  if (typeof value !== "object") return String(value ?? "");
  const color = ColorSchema.safeParse(value).data;
  if (typeof color !== "object") return JSON.stringify(value);
  if ("normal" in color) return color.normal;
  return t(`浅色 ${color.light}、深色 ${color.dark}`, `Light ${color.light}, Dark ${color.dark}`);
}

function segmentStyles(runs: TextSnapshot["text"]["delta"] | undefined, t: Translate) {
  if (!runs?.some(run => Object.keys(run.attributes ?? {}).length)) return;
  const labels = new Map([
    ["bold", t("加粗", "Bold")], ["italic", t("斜体", "Italic")], ["underline", t("下划线", "Underline")],
    ["strike", t("删除线", "Strikethrough")], ["code", t("代码", "Code")], ["color", t("颜色", "Color")],
    ["background", t("背景色", "Background")], ["link", t("链接", "Link")],
  ]);
  return runs.map(({ insert, attributes }) => {
    const styles = Object.entries(attributes ?? {}).map(([key, value]) => {
      const name = labels.get(key) ?? key;
      return value === true ? name : name + " " + textStyleValue(value, t);
    });
    return "〔" + (styles.join(t("、", ", ")) || t("无局部格式", "No local formatting")) + "〕" + insert;
  }).join("");
}

function TextDetails({ value, t }: { value: TextSnapshot; t: Translate }) {
  const segments = segmentStyles(value.text.delta, t);
  return <>
    <p>{t("字号、字重、颜色、对齐", "Size, weight, color, alignment")} · {[
      value.fontSize, value.fontWeight, textStyleValue(value.color, t), value.textAlign,
    ].join(" / ")}</p>
    <p>{t("字体、字形", "Font, style")} · {String(value.fontFamily ?? "Inter").replace(/^blocksuite:surface:/, "")} / {String(value.fontStyle ?? "normal")}</p>
    {segments && <pre>{t("分段格式", "Segment formatting")} · {segments}</pre>}
    <p>{value.hasMaxWidth ? t("固定宽度", "Fixed width") : t("自动宽度", "Auto width")} · {t("位置与尺寸", "Position and size")} · {value.xywh}</p>
  </>;
}

// 连线工具持有所属画布。把值和订阅留在这里，避免下一研究的保存回调捕获上一画布。
function useConnectorPanel(stylesOpen: boolean, showCanvas: boolean, focus: boolean, status: SaveStatus, prefs: Preferences) {
  const [tools, setTools] = useState<Editors["connectorTools"]>();
  const summaryHost = useRef<HTMLSpanElement>(null);
  const stylesHost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tools && summaryHost.current) return showConnectorSummary(summaryHost.current, tools);
  }, [tools, showCanvas, focus, status]);
  useLayoutEffect(() => {
    if (stylesOpen && tools && stylesHost.current) return showConnectorStyles(stylesHost.current, tools, prefs.t);
  }, [stylesOpen, tools, prefs.language, showCanvas, focus, status]);
  return { setTools, summaryHost, stylesHost };
}

function Workbench({ root }: { root: HTMLElement }) {
  const prefs = usePreferences();
  const { t, toolLocked, setToolLocked } = prefs;
  const canvas = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const draft = useRef<DraftActions>(null);
  const file = useRef<HTMLInputElement>(null);
  const feedbackFocus = useRef<HTMLButtonElement | null>(null);
  const returnTextFocus = useRef<SaveQueue | undefined>(undefined);
  const host = useRef<Editors | undefined>(undefined);
  const clipboard = useRef<CanvasClipboard>({});
  const queue = useRef<SaveQueue | undefined>(undefined);
  // 空闲状态也换一个标识，避免一次完整切换前发出的旧目录在切换失败后重新显示失权研究。
  const switching = useRef<{ load?: ProjectLoad }>({});
  const directoryReads = useRef(new Set<Map<string, Directory["projects"][number] | undefined>>());
  const pendingImage = useRef<Promise<void> | undefined>(undefined);
  const failedImages = useRef<ImageImport[]>([]);
  const creating = useRef(false);
  const tracking = useRef<CreationState | undefined>(undefined);
  const revoked = useRef(false);
  const [loadingImage, setLoadingImage] = useState(false);
  const [media, setMedia] = useState<ImageImport>();
  const [directory, setDirectory] = useState<Directory>();
  const [scene, setScene] = useState<Research>();
  const [status, setStatus] = useState<ServiceStatus>("starting");
  const [saving, setSaving] = useState<SaveState>(blank);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [regularStyles, setRegularStyles] = useState(false);
  const [inlineStyles, setInlineStyles] = useState(false);
  const [snap, setSnap] = useState(() => localStorage.getItem("alignmentSnap") !== "false");
  const [placement, setPlacement] = useState(false);
  const pendingSpot = useRef<{ claimFocus: boolean; submitted: boolean } | undefined>(undefined);
  const copyFocus = useRef<SaveQueue | undefined>(undefined);
  function releaseSpotFocus() {
    // 新输入只交接界面。已接受且仍在等前置保存的落点也会按原坐标提交。
    if (pendingSpot.current) pendingSpot.current.claimFocus = false;
    copyFocus.current = undefined;
  }
  function cancelPlacement() {
    pendingSpot.current = undefined;
    setPlacement(false);
  }
  const [drawing, setDrawing] = useState<string>();
  const [selected, setSelected] = useState<string | null>(null);
  const [writing, setWriting] = useState<string>();
  const [reading, setReading] = useState<{ back: ReadingPoint[]; forward: ReadingPoint[] }>({ back: [], forward: [] });
  const [original, setOriginal] = useState<OriginalBody>();
  const [openFromCard, setOpenFromCard] = useState(0);
  const [title, setTitle] = useState<{ id: string; group: string }>();
  const [primary, setPrimary] = useState<"canvas" | "page" | "canvas-interaction">("canvas");
  const [together, setTogether] = useState(false);
  const chat = useChatLayout(directory?.activation, refreshAccess);
  const [revealingMain, setRevealingMain] = useState(false);
  const [chatActive, setChatActive] = useState(false);
  const [focus, setFocus] = useState(false);
  const searchClosing = useRef<(() => Promise<void>) | undefined>(undefined);
  const [find, setFind] = useState<{ row: Match; index: number }>();
  const [lookup, setLookup] = useState<"search" | "page">();
  const pendingLocation = useRef<{ editor: Editors; card: CardIndex } | undefined>(undefined);
  const [text, setText] = useState("");
  const [denied, setDenied] = useState(false);
  const [copyIndex, setCopyIndex] = useState<number>();
  const [copyTarget, setCopyTarget] = useState<{ version: string; status: "ready" | "readOnly" | "unavailable" }>();
  const [closed, setClosed] = useState(false);
  const [notice, setNotice] = useState("");
  const [toolBlocked, setToolBlocked] = useState(false);
  const [creation, setCreation] = useState<CreationState>();
  const [creationFailure, setCreationFailure] = useState("");
  const newRequest = creation?.stage === "pending" ? creation.request : undefined;
  const unopened = creation?.stage === "unopened" ? creation.request : undefined;
  const restricted = creation?.stage === "restricted" || creation?.stage === "unverified" || creation?.stage === "withdrawn";
  const scope = directory && scene ? directory.activation + ":" + scene.project.id : "";
  const mode = revealingMain ? "sidebar" : chat.value.mode;
  const saveIssue = saving.status === "failed" || saving.status === "recover";
  const feedback = media || error || notice || denied || closed || saveIssue || newRequest || unopened || restricted;
  const showFeedback = !!(feedback || toolBlocked || chat.issue);
  const layout = useWorkbenchLayout(root, scope, scene ? { ...chat.value, mode } : undefined, primary,
    together && !!writing, chatActive, focus, showFeedback);
  const { width, split, canvasWidth, boardWidth, chatWidth } = layout;
  const showCanvas = canvasWidth > 0, showPage = boardWidth > 0, chatVisible = chatWidth > 0;
  const stylesOpen = layout.sidebar ? inlineStyles : regularStyles;
  useLayoutEffect(() => { if (!layout.sidebar) setInlineStyles(false); }, [layout.sidebar]);
  // 只在进入退让时确定一次。之后收放对话不能换走正在看的主视图。
  useLayoutEffect(() => {
    if (layout.collapsed) setPrimary(layout.collapsed);
  }, [layout.collapsed]);
  const { setTools, summaryHost, stylesHost } = useConnectorPanel(stylesOpen, showCanvas, focus, saving.status, prefs);

  function mainInput(view: "canvas" | "page") {
    copyFocus.current = undefined;
    if (focus) return;
    setPrimary(view === "canvas" && split ? "canvas-interaction" : view);
    setChatActive(false);
    layout.setTemporaryChat(false);
  }
  function showMain(view: "canvas" | "page") {
    setPrimary(view);
    setChatActive(false);
    layout.setTemporaryChat(false);
    setRevealingMain(true);
    if (view === "page") setFocus(false);
  }
  const stored = scene?.cards.find(c => c.id === selected);
  const draftTitle = stored && queue.current?.protectedTitle(stored.id);
  const current = stored && draftTitle !== undefined ? { ...stored, title: draftTitle } : stored;
  const written = scene?.cards.find(c => c.id === writing);
  const deleted = scene?.deleted.find(d => d.id === writing);
  const name = t("未命名卡片", "Untitled card");
  const createLabel = t("新建卡片", "New card");
  const lost = t("授权已失效，请从本机启动入口重新打开；未确认草稿已保留", "Access expired. Reopen the app. Unconfirmed drafts are retained.");
  const switchFailed = t("切换研究失败，当前研究已保留。请重新选择目标研究重试。", "Could not switch. Your research is still open. Select the project again to retry.");
  const latest = useRef({ placement, writing, selected, showPage, together, toolLocked, t });
  latest.current = { placement, writing, selected, showPage, together, toolLocked, t };

  // 轮询和异步打开都捕获同一个阶段对象，撤权或阶段切换后的旧结果不能重新显示项目。
  function track(next?: CreationState) {
    tracking.current = next;
    setCreation(next);
    setCreationFailure("");
  }

  function reset() {
    pendingLocation.current = undefined;
    copyFocus.current = undefined;
    returnTextFocus.current = undefined;
    setReading({ back: [], forward: [] });
    delete clipboard.current.value;
    clipboard.current = {};
    setFind(undefined);
    setSelected(null);
    setDrawing(undefined);
    setTitle(undefined);
    setWriting(undefined);
    setOriginal(undefined);
    cancelPlacement();
    setPrimary("canvas");
    setTogether(false);
    setChatActive(false);
    layout.setTemporaryChat(false);
    setRevealingMain(false);
    setFocus(false);
    setLookup(undefined);
    setText("");
    setClosed(false);
    setCopyIndex(undefined);
    setCopyTarget(undefined);
    failedImages.current = [];
    setMedia(undefined);
    setLoadingImage(false);
    track();
    setError("");
    setNotice("");
    setToolBlocked(false);
  }
  function revoke() {
    if (revoked.current) return;
    revoked.current = true;
    queue.current?.revoke();
    setBusy(false);
    host.current?.dispose();
    host.current = undefined;
    setTools(undefined);
    queue.current = undefined;
    setDirectory(undefined);
    setScene(undefined);
    setDenied(true);
    setSaving({ status: "denied", error: "DENIED" });
    reset();
  }

  async function reveal(id: string, fromCard = false, follow = false) {
    if (!follow) releaseSpotFocus();
    const editor = host.current, q = queue.current;
    await pendingImage.current;
    if (!editor || host.current !== editor) return;
    setFind(undefined);
    if (fromCard) setOpenFromCard(n => n + 1);
    setWriting(id);
    if (!follow) showMain("page");
    setLookup(undefined);
    setText("");
    try { await editor.show(id); }
    catch (failure) { fault(errorCode(failure), q, editor); }
  }

  function fault(code: string, source = queue.current, editor?: Editors) {
    if (code === "DENIED") {
      const active = queue.current;
      if (source === active) { revoke(); return; }
      if (!source || source.scope.activation !== active?.scope.activation) return;
      // 已经重新打开同一研究时，用新队列的目录权限核准，不让旧请求直接撤下新界面。
      if (source.scope.projectId === active.scope.projectId) void refreshAccess();
      else hideProject(source.scope);
      return;
    }
    if (source !== queue.current || editor && editor !== host.current) return;
    setError(code === "MEDIA_INVALID" ? t("图片无法读取，请检查原件后重试。", "Cannot read image. Check the original and try again.")
      : t("操作未保存，请重试。", "Could not save. Try again.") + " (" + code + ")");
  }
  async function drain() {
    if (host.current?.flushGesture() === false) return false;
    await pendingImage.current;
    do {
      if (queue.current && !await queue.current.drain()) return false;
      // 等回执期间还可能开始下一笔。按住时不能交出画布，已松手则把尾批也排空。
      if (host.current?.flushGesture() === false) return false;
    } while (queue.current?.busy);
    // 目标失权后仍保留待查原请求。不能让它的迟到回调拦住当前研究的保存或关窗。
    const blocked = creating.current && !revoked.current && tracking.current?.stage !== "restricted";
    return !blocked && !pendingImage.current && !failedImages.current.length;
  }
  async function travel(direction: Travel, action?: string) {
    const q = queue.current;
    if (!q || !await drain() || q !== queue.current) return;
    const currentAction = q.scene.history[direction].at(-1);
    if (!currentAction || action && currentAction.id !== action) return;
    await q.command({ type: direction === "undo" ? "history.undo" : "history.redo",
      expected: q.scene.project.revision, action: currentAction.id });
    if (q.paused) return;
    if (currentAction.type === "card.title" || currentAction.target !== latest.current.writing && currentAction.type === "body.edit") {
      const { t } = latest.current;
      setNotice((direction === "undo" ? t("已撤销 · ", "Undid · ") : t("已重做 · ", "Redid · ")) +
        (currentAction.title || t("未命名卡片", "Untitled card")));
    }
    if (currentAction.type === "card.delete" && direction === "undo" && latest.current.writing === currentAction.target) {
      await reveal(currentAction.target);
    }
    if (currentAction.type === "card.create" && direction === "undo" && latest.current.writing === currentAction.target) {
      setWriting(undefined);
      setTogether(false);
      setPrimary("canvas");
    }
  }

  async function remove(id: string) {
    const q = queue.current;
    const target = q?.scene.cards.find(c => c.id === id);
    if (!q || !target) return;
    // 等待本卡文字保存时可能又接入了线。删除只覆盖按下时已知的关联线。
    const connectors = connectorVersions(q.scene.drawings, target.item.id);
    if (!await drain() || q !== queue.current) return;
    const item = q.scene.cards.find(c => c.id === id);
    if (!item) return;
    await q.command({ type: "card.delete", id, expected: item.versions, connectors,
      followers: followerVersions(q.scene.drawings, item.item.id) });
  }

  async function create(x: number, y: number) {
    const q = queue.current;
    if (!q || pendingSpot.current || !latest.current.placement || switching.current.load) return;
    const spot = { claimFocus: true, submitted: false };
    pendingSpot.current = spot;
    try {
      // 等待期间只保留按下时的世界坐标。切换研究和显式取消同步撤回未发出的落点。
      if (!await drain() || pendingSpot.current !== spot || q !== queue.current) return;
      if (!latest.current.toolLocked) setPlacement(false);
      const id = crypto.randomUUID(), group = crypto.randomUUID();
      spot.submitted = true;
      await q.command({ type: "card.create", id, group, x, y });
      if (q.paused || !spot.claimFocus || pendingSpot.current !== spot || q !== queue.current) return;
      host.current?.resetTool();
      host.current?.choose(id);
      setSelected(id);
      setTitle({ id, group });
    } finally {
      if (pendingSpot.current === spot) pendingSpot.current = undefined;
    }
  }

  function makeEditor(q?: SaveQueue): Editors {
    const restoreCanvas = () => {
      if (!q || q !== queue.current) return;
      // 不能用 Y.applyUpdate 将未提交的本地手势“倒退”。从已提交画布重建，
      // 原卡草稿由队列独立保管，恢复时仍使用它自己的正文版本。
      const { writing, selected } = latest.current;
      host.current?.dispose();
      const editor = makeEditor(q);
      host.current = editor;
      if (selected) editor.choose(selected);
      if (writing) void editor.show(writing).catch(error => fault(errorCode(error), q, editor));
    };
    let lineSelected = false;
    const editor = new Editors(canvas.current!, paper.current!, {
      original: setOriginal,
      select(id, line, element, multiple) {
        if (id || element || multiple) releaseSpotFocus();
        setSelected(id);
        setDrawing(element);
        // 并排时选线直接用原生浮栏。取消后只保留一行新建样式，沿用原来的新建值。
        if (line || lineSelected) setInlineStyles(false);
        lineSelected = !!line;
        if (id && latest.current.showPage && latest.current.writing !== id) void reveal(id, false, true);
      },
      open: id => void reveal(id, true),
      title: id => { if (!q?.recovering(id, "title")) setTitle({ id, group: crypto.randomUUID() }); },
      create: (x, y) => void create(x, y), remove: id => void remove(id),
      travel: direction => void travel(direction), placement: () => latest.current.placement,
      toolLocked: () => latest.current.toolLocked, fault,
      restoreCanvas, cancelPlacement,
      unavailableTool: () => { cancelPlacement(); setToolBlocked(true); },
      command(cmd, base, commandId, prior, textOrigin, caption) {
        if (q && q === queue.current) void q.command(cmd, base, commandId, prior, textOrigin, caption);
      },
    }, clipboard.current, q);
    setRegularStyles(false);
    setInlineStyles(false);
    setTools(q ? editor.connectorTools : undefined);
    return editor;
  }

  function activate(dir: Directory, next?: Research, drafts?: Awaited<ReturnType<Recovery["entries"]>>) {
    host.current?.dispose();
    reset();
    setSaving(blank);
    setError("");
    setDirectory(dir);
    setScene(next);
    queue.current = undefined;
    if (!next) { host.current = makeEditor(); return; }
    const q = new SaveQueue(dir.activation, next, async (data, cmd, settled, confirmed) => {
      if (queue.current !== q) return;
      await host.current?.update(data, cmd, settled, confirmed);
      if (queue.current !== q) return;
      setScene(data);
      setDirectory(prev => prev && ({ ...prev, projects: prev.projects.map(p => p.id === data.project.id ? data.project : p) }));
      if (!data.cards.some(c => c.id === latest.current.selected)) setSelected(null);
    }, state => {
      if (state.status === "denied") { fault("DENIED", q); return; }
      if (queue.current !== q) return;
      if (state.status === "failed" && state.error !== "DENIED_HIDDEN") copyFocus.current = undefined;
      host.current?.syncReadOnly();
      if (state.status === "failed" || state.status === "recover" || state.status === "conflict") setNotice("");
      setSaving(state);
    }, async () => {
      if (queue.current === q) await host.current?.restoreFailedGesture();
    }, id => {
      if (copyFocus.current === q && queue.current === q && !switching.current.load) host.current?.chooseDrawing(id);
    }, (value, width) => measureTitle(value, width, latest.current.t("未命名卡片", "Untitled card")));
    queue.current = q;
    host.current = makeEditor(q);
    localStorage.setItem("active:" + dir.activation, next.project.id);
    // 读取并设置上次的删除面板要与 reset 同步完成，不能被空的中间态覆盖。
    const last = localStorage.getItem("page:" + dir.activation + ":" + next.project.id);
    if (last && next.deleted.some(d => d.id === last)) {
      setWriting(last);
      setPrimary("page");
    } else if (last) {
      localStorage.removeItem("page:" + dir.activation + ":" + next.project.id);
    }
    const images = q.initialize(drafts!);
    failedImages.current = images;
    setMedia(images[0]);
  }

  function withdrawProject(id: string) {
    const current = tracking.current;
    if (current?.request.projectId !== id) return;
    if (current.stage === "opening") track({ request: current.request, stage: "withdrawn" });
    else if (current.stage === "unopened") track();
  }

  function hideProject({ projectId: id, activation }: ProjectScope) {
    const active = queue.current;
    if (revoked.current || active && active.scope.activation !== activation) return;
    if (active?.scope.projectId === id) { revoke(); return; }
    for (const changes of directoryReads.current) changes.set(id, undefined);
    setDirectory(prev => prev?.activation === activation ? { ...prev, projects: prev.projects.filter(p => p.id !== id) } : prev);
    const current = tracking.current;
    const pending = current?.request.activation === activation && current.request.projectId === id && awaitingReceipt(current.stage);
    // 回执未确认时保留原号原参。换掉阶段对象，作废拒绝前已发出的创建权限查询。
    if (pending) track({ request: current.request, stage: "restricted" });
    else if (current?.request.activation === activation) withdrawProject(id);
    const loading = switching.current.load;
    if (loading?.activation === activation) (loading.denied ??= new Set()).add(id);
    if (loading?.activation === activation && loading.projectId === id) {
      loading.withdrawn = true;
      if (loading.switchFailure) setError(loading.switchFailure);
    } else if (!pending) {
      setError(prev => prev || t("一项研究的访问权限已失效，已从列表中隐藏。",
        "A project is no longer accessible and has been hidden from the list."));
    }
  }

  async function readDirectory(creation?: ProjectScope) {
    const q = queue.current;
    const changes = new Map<string, Directory["projects"][number] | undefined>();
    directoryReads.current.add(changes);
    try {
      const list = await window.forkwise.readResearch(creation ? { type: "directory", creation } : { type: "directory" });
      // 即使本次切换已经作废，也须处理服务对原创建的明确拒绝。目录缺项并不能说明创建被拒。
      if (creation && list.creationAllowed === false && creation.activation === list.activation && q === queue.current) {
        hideProject(creation);
      }
      if (!changes.size) return list;
      const projects = new Map(list.projects.map(p => [p.id, p]));
      for (const [id, project] of changes) {
        if (project) projects.set(id, project);
        else projects.delete(id);
      }
      return { ...list, projects: [...projects.values()] };
    } finally { directoryReads.current.delete(changes); }
  }

  function refreshDirectory(list: Directory) {
    const q = queue.current;
    if (q && (list.activation !== q.scope.activation || !list.projects.some(p => p.id === q.scope.projectId))) {
      revoke();
      return;
    }
    // 先拒绝又重新授权时，在途旧目录既不能补回旧名称，也不能删掉新核准的项目。
    for (const changes of directoryReads.current) {
      for (const id of changes.keys()) changes.set(id, list.projects.find(p => p.id === id));
    }
    // 一旦观察到切换目标失权，本次读取始终作废。再次授权需要重新选择。
    const loading = switching.current.load;
    if (loading) {
      loading.latest = list;
      if (!loading.withdrawn && (loading.activation && list.activation !== loading.activation ||
          loading.projectId && !list.projects.some(p => p.id === loading.projectId))) {
        loading.withdrawn = true;
        if (loading.projectId) withdrawProject(loading.projectId);
        if (loading.switchFailure) setError(loading.switchFailure);
      }
    }
    if (host.current) setDirectory(list);
  }

  async function refreshAccess(creation?: ProjectScope) {
    // 单个目标拒绝访问时，当前研究和整个会话可能仍有效。
    const q = queue.current;
    try {
      const list = await readDirectory(creation);
      if (!revoked.current && queue.current === q) refreshDirectory(list);
    } catch (failure) { if (queue.current === q && accessLost(errorCode(failure))) revoke(); }
  }

  async function load(projectId?: string, opening?: CreationState) {
    if (switching.current.load) return false;
    cancelPlacement();
    const loading: ProjectLoad = { projectId, activation: opening?.request.activation ?? directory?.activation,
      switchFailure: projectId && !opening ? switchFailed : undefined };
    switching.current = { load: loading };
    setBusy(true);
    async function checkedDirectory(pending?: Creation) {
      if (!await drain() || revoked.current || loading.withdrawn) return;
      const previous = loading.latest;
      const creation = pending && pending.activation === loading.activation
        ? { projectId: pending.projectId, activation: pending.activation } : undefined;
      let list = await readDirectory(creation);
      if (revoked.current || loading.withdrawn || (opening && tracking.current !== opening)) return;

      // 与轮询交错时，两份目录中任何一次明确撤权都有效。迟到的结果不能补回已隐藏的项目。
      const polled = loading.latest;
      if (polled && polled !== previous && polled.activation === list.activation) {
        const allowed = new Set(list.projects.map(p => p.id));
        list = { ...list, projects: polled.projects.filter(p => allowed.has(p.id)) };
      }
      refreshDirectory(list);
      if (!revoked.current && !loading.withdrawn) return list;
    }

    try {
      const dir = await checkedDirectory();
      if (!dir) return false;
      const last = localStorage.getItem("active:" + dir.activation);
      const id = projectId ?? dir.projects.find(p => p.id === last)?.id ?? dir.projects[0]?.id;
      loading.projectId = id;
      loading.activation ??= dir.activation;
      let data: Research | undefined;
      if (id) {
        try { data = await window.forkwise.readResearch({ type: "project", activation: dir.activation, projectId: id }); }
        catch (failure) {
          if (errorCode(failure) !== "DENIED") throw failure;
          hideProject({ activation: dir.activation, projectId: id });
          if (!revoked.current) await refreshAccess();
          return false;
        }
      }
      if (revoked.current || loading.withdrawn) return false;
      const pending = (await new Recovery(dir.activation, "_workspace").entries()).pending[0]?.request;
      if (pending && pending.type !== "project.create") throw new Error("INVALID_PENDING");
      const drafts = id ? await new Recovery(dir.activation, id).entries() : undefined;

      const previous = loading.creationPoll;
      const lookup = loading.latest ?? dir;
      let restored = pending && { request: pending, stage: await pendingAccess(lookup, pending) };
      if (restored?.stage === "restricted" && restored.request.activation === lookup.activation) hideProject(restored.request);

      // 待创建权限和原研究保存都可能耗时。目录核准后不再异步等待，期间有新编辑则补一次保存与核准。
      for (let attempt = 0; attempt < 2; attempt++) {
        const fresh = await checkedDirectory(pending);
        if (!fresh) return false;
        if (host.current?.flushGesture() === false) return false;
        if (queue.current?.busy || queue.current?.paused || pendingImage.current || failedImages.current.length) continue;

        // 同一次切换中，再次拒绝或仍未核实也算新结果，不能让较早的允许覆盖它。
        const polled = loading.creationPoll;
        if (pending && polled && polled !== previous && polled.request.commandId === pending.commandId &&
            polled.request.projectId === pending.projectId && polled.request.activation === pending.activation) {
          restored = { request: pending, stage: polled.stage };
        }
        // 末次目录必须同时核准原创建。已出现又消失的项目也须先隐藏，等下次核实。
        if (pending && (loading.denied?.has(pending.projectId) || !fresh.creationAllowed ||
            lookup.projects.some(p => p.id === pending.projectId) && !fresh.projects.some(p => p.id === pending.projectId))) {
          restored = { request: pending, stage: "restricted" };
        }
        activate(fresh, data, drafts);
        track(restored);
        return true;
      }
      if (!opening) setError(switchFailed);
      return false;
    } catch (failure) {
      if (accessLost(errorCode(failure))) revoke();
      else if (!opening) setError(host.current ? switchFailed :
        t("读取研究列表失败，正在重试。", "Could not load the research list. Retrying…"));
      return false;
    } finally { switching.current = {}; setBusy(false); }
  }

  async function openCreated(request: Creation) {
    const reopening = tracking.current?.stage === "unopened" && tracking.current.request === request;
    const opening = { request, stage: "opening" } as const;
    track(opening);
    setError("");
    if (await load(request.projectId, opening) || revoked.current) return;
    if (tracking.current === opening) track({ request, stage: "unopened" });
    else if (tracking.current?.stage === "withdrawn" && tracking.current.request === request) {
      track();
      if (reopening) setError(t("无法打开该研究，请检查访问权限。", "Could not reopen this research. Check your access."));
    }
  }

  async function change(name: string, rename: boolean) {
    if (!directory || switching.current.load || !await drain() || revoked.current || creating.current) return false;
    if (!rename && (restricted || tracking.current !== creation)) return false;
    setBusy(true);
    setError("");
    let pending: CreationState | undefined;
    try {
      if (rename) {
        const q = queue.current!;
        if (name === q.scene.project.name) return true;
        await q.command({ type: "project.rename", expected: q.scene.project.versionId, name });
        return !q.paused;
      }
      creating.current = true;
      const request: Creation = newRequest ?? { type: "project.create", commandId: crypto.randomUUID(),
        projectId: crypto.randomUUID(), activation: directory.activation, name };
      const journal = new Recovery(request.activation, "_workspace");
      if (!newRequest) await journal.put(pendingSlot(request), { request });
      if (revoked.current) return false;
      pending = { request, stage: "pending" };
      track(pending);
      const prior = newRequest ? await window.forkwise.readResearch({ type: "receipt", request,
        projectId: request.projectId, activation: request.activation }) : null;
      if (tracking.current !== pending) return false;
      const receipt = prior === null ? await window.forkwise.applyCommand(request) : prior;
      if (tracking.current !== pending) return false;
      if (receipt.commandId !== request.commandId || receipt.projectId !== request.projectId) throw new Error("RECEIPT_MISMATCH");
      await journal.remove(pendingSlot(request));
      if (revoked.current) return false;
      if (tracking.current !== pending) { track(); return true; }
      creating.current = false;
      // 创建已确认。后续打开失败只能按这个 ID 重读，不能让表单再次创建。
      await openCreated(request);
      return true;
    } catch (failure) {
      const code = errorCode(failure);
      if (!revoked.current) {
        if (pending) {
          if (code === "DENIED") {
            hideProject(pending.request);
            if (!revoked.current) await refreshAccess();
          } else if (tracking.current === pending) setCreationFailure(code);
        } else fault(code);
      }
      return false;
    }
    finally { creating.current = false; setBusy(false); }
  }

  useEffect(() => () => { host.current?.dispose(); }, []);
  useEffect(() => {
    let frame: number | undefined;
    const resize = () => {
      // 只改高度也会裁掉已聚焦的操作。等反馈重排后只滚动它自身，不移动焦点。
      const button = feedbackFocus.current;
      if (frame !== undefined || !button || document.activeElement !== button) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (button.disabled || document.activeElement !== button) return;
        const panel = button.closest<HTMLElement>(".feedback");
        if (!panel) return;
        const top = panel.getBoundingClientRect().top + panel.clientTop;
        const rect = button.getBoundingClientRect();
        const start = rect.top - top, end = rect.bottom - (top + panel.clientHeight);
        if (start < 0 && end < 0) panel.scrollTop += Math.max(start, end);
        else if (start > 0 && end > 0) panel.scrollTop += Math.min(start, end);
      });
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
    // 卡栏与反馈可能在窗口变更后才完成换行。只在面板变尺寸时补滚，不打断用户滚动阅读。
    const panel = root.querySelector(".feedback");
    if (panel) resizeObserver.observe(panel);
    return () => {
      resizeObserver.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [root, showFeedback]);
  useEffect(() => {
    if (denied) return;
    let cancelled = false, timer = 0;
    async function check() {
      const state = await window.forkwise.getServiceStatus().catch(() => "offline" as const);
      if (cancelled) return;
      setStatus(state);
      if (state === "ready") {
        if (!host.current) await load();
        else {
          const q = queue.current;
          const editor = host.current;
          try {
            const target = tracking.current;
            const transition = switching.current;
            const list = await readDirectory();
            if (!cancelled && !revoked.current && q === queue.current && transition === switching.current) {
              refreshDirectory(list);
              if (target && tracking.current === target) {
                const { request, stage } = target;
                if (stage === "opening" || stage === "unopened") {
                  if (list.activation !== request.activation || !list.projects.some(p => p.id === request.projectId)) {
                    withdrawProject(request.projectId);
                  }
                } else if (stage !== "withdrawn") {
                  const access = await pendingAccess(list, request);
                  const current = tracking.current;
                  if (access === "restricted" && request.activation === list.activation) {
                    // 改选研究或查回原号只会换阶段。原请求仍待确认时，明确拒绝依然有效。
                    if (q === queue.current && current?.request === request && awaitingReceipt(current.stage)) hideProject(request);
                    else if (q !== queue.current && queue.current?.scope.activation === request.activation &&
                        (queue.current.scope.projectId === request.projectId || current?.request.commandId === request.commandId)) {
                      void refreshAccess({ projectId: request.projectId, activation: request.activation });
                    }
                  } else if (transition === switching.current && q === queue.current && current === target) {
                    if (transition.load) {
                      transition.load.creationPoll = { request, stage: access };
                      if (access === "pending") transition.load.denied?.delete(request.projectId);
                    }
                    if (stage !== access) track({ request, stage: access });
                  }
                }
              }
              if (q === queue.current && q?.hiddenWrite && document.visibilityState === "visible") await q.retry();
            }
          } catch (failure) {
            // 旧目录轮询可能在新研究挂载后才返回，不能撤下已重新核准的项目。
            if (!cancelled && q === queue.current && (q || editor === host.current) && accessLost(errorCode(failure))) revoke();
          }
        }
      }
      if (!cancelled) timer = window.setTimeout(check, 1400);
    }
    void check();
    return () => { clearTimeout(timer); cancelled = true; };
  }, [denied]);
  useLayoutEffect(() => { host.current?.redraw(); }, [prefs.language]);
  // 整台失权会重建导航，等新按钮挂载后再交还焦点。
  useLayoutEffect(() => {
    if (denied) document.getElementById("brand")?.focus();
  }, [denied]);
  // 查回、重开或关闭提示时，原按钮可能先被禁用或卸载。只在焦点没有转到别处时交还导航。
  useLayoutEffect(() => {
    const button = feedbackFocus.current;
    if (!button) return;
    const lost = !button.isConnected || button.disabled;
    if (!lost && document.activeElement === button) return;
    feedbackFocus.current = null;
    if (lost && (document.activeElement === button || document.activeElement === document.body)) {
      document.getElementById("brand")?.focus();
    }
  });
  useLayoutEffect(() => {
    // 上游的「更多」挂到宿主外。锚点离开原栏位前先关闭，避免宽度通知用已清除的锚点重开。
    const toolbar = canvas.current?.querySelector("edgeless-toolbar-widget");
    toolbar?.["_moreQuickToolsMenu"]?.close();
  }, [canvasWidth, focus, scope]);
  // 面板在收窄、专注或对话展开时只暂停交互，不能留下仍可操作的所属弹窗。
  useLayoutEffect(() => {
    if (!showPage && lookup === "page" && writing && (together || primary === "page")) {
      setLookup(undefined);
      setText("");
    }
    const current = document.activeElement;
    if (current instanceof HTMLElement && current.closest(".panes > [hidden]")) current.blur();
    host.current?.hideInactive(showCanvas, showPage);
  }, [showCanvas, showPage]);
  // 搜索确认可能来自仍隐藏画布的写字板。等本次布局已量好工具占位，再把卡片移入视野。
  useLayoutEffect(() => {
    const target = pendingLocation.current;
    if (!target || lookup || !showCanvas) return;
    pendingLocation.current = undefined;
    requestAnimationFrame(() => {
      if (target.editor === host.current && canvas.current && !canvas.current.hidden) target.editor.locate(target.card);
    });
  }, [lookup, showCanvas]);
  const { rememberReading, locateMatch } = useReadingPosition(paper, scope + ":" + writing + ":" + openFromCard);
  function rememberBoard(value?: number) {
    if (!layout.saveBoard(value)) setNotice(t("写字板宽度未能保存，当前宽度仍保留。", "Could not save the board width. The current width is retained."));
  }
  useEffect(() => {
    if (directory && scene?.project.id) {
      const key = "page:" + directory.activation + ":" + scene.project.id;
      if (writing && (together || primary === "page")) localStorage.setItem(key, writing);
      else if (!switching.current.load) localStorage.removeItem(key);
    }
  }, [directory?.activation, writing, primary, together, scene?.project.id]);

  useEffect(() => {
    const controller = new AbortController();
    guardPress(controller.signal);
    const route = (direction: Travel, event?: KeyboardEvent | InputEvent) => {
      // 切换确认界面时，焦点可能短暂回到 body。模态期间只有当前可编辑控件能做本地撤销。
      const active = document.activeElement;
      const modal = document.querySelector("dialog:modal");
      if (!modal && document.querySelector('#project-navigation[aria-modal=true]')) {
        event?.preventDefault();
        event?.stopImmediatePropagation();
        return;
      }
      const local = modal ? active?.closest("dialog:modal") && active.matches(":read-write")
        : shortcutText(event ? event.target as Element : active);
      if (local) {
        if (!event) document.execCommand(direction);
        return;
      }
      event?.preventDefault();
      event?.stopImmediatePropagation();
      if (!modal && !host.current?.textHistory(direction)) void travel(direction);
    };
    const menu = window.forkwise.onHistory(route);
    const close = window.forkwise.onClosing(async () => {
      await searchClosing.current?.();
      // 每轮偏好回执之后重新检查完整手势和研究队列。等待研究回执时也可能再调宽。
      let tail: Promise<void>;
      do {
        tail = chat.writes.current;
        await tail;
        if (!await drain() || tracking.current?.stage === "pending" || tracking.current?.stage === "unverified") {
          setClosed(true);
          return false;
        }
      } while (tail !== chat.writes.current);
      return revoked.current || !chat.unsaved();
    });
    // 画布对象的菜单与快捷键共享同一批命令。输入区的复制粘贴继续由原编辑器处理。
    const drawingCommand = (event: KeyboardEvent | ClipboardEvent, key: string) => {
      const target = event.target;
      if (!(target instanceof Element) || !canvas.current || canvas.current.hidden ||
          !(canvas.current.contains(target) || target === document.body || target.closest(".actions-bar")) ||
          target.closest("input,textarea,[contenteditable=true],[role=textbox]") ||
          document.querySelector("dialog:modal,[role=menu],#project-navigation[aria-modal=true]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const q = queue.current;
      if (!q || q.paused || canvas.current.closest("[data-focus=true]")) return;
      const action = host.current?.commands.items(q.scene, latest.current.t, setNotice).copy.find(action => action.key === key);
      if (action && !action.disabled) action.run();
    };
    for (const [type, key] of [["copy", "c"], ["cut", "x"], ["paste", "v"]] as const) {
      window.addEventListener(type, event => drawingCommand(event, key), { capture: true, signal: controller.signal });
    }
    window.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && /^[cxvd]$/i.test(event.key)) {
        drawingCommand(event, event.key.toLowerCase());
        return;
      }
      if ((event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key)) {
        route(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo", event);
        return;
      }
      if (document.querySelector('#project-navigation[aria-modal=true]')) {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }
      if (shortcutText(event.target as Element)) return;
      if (event.key.toLowerCase() === "q" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
          queue.current && !queue.current.paused && !canvas.current?.hidden && !document.querySelector("dialog:modal") &&
          !event.composedPath().some(node => node instanceof HTMLElement &&
            (node.isContentEditable || node.matches("input,textarea,select,.paper,[role=textbox]")))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) setToolLocked(value => !value);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && queue.current &&
          !(event.target as Element).closest(".paper,[contenteditable=true]") && !document.querySelector("dialog:modal")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setLookup("search");
        return;
      }
      if (event.key === "Escape") cancelPlacement();
    }, { capture: true, signal: controller.signal });
    window.addEventListener("beforeinput", event => {
      if (!["historyUndo", "historyRedo"].includes(event.inputType)) return;
      route(event.inputType === "historyUndo" ? "undo" : "redo", event);
    }, { capture: true, signal: controller.signal });
    return () => { controller.abort(); menu(); close(); };
  }, []);
  const message = {
    starting: t("正在连接本机服务…", "Connecting…"), ready: t("本机服务已连接", "Connected locally"),
    offline: t("本机服务已断开", "Local service offline"),
    unavailable: t("无法打开工作台，请检查目录权限或关闭其他实例后重试", "Cannot open workspace. Check permissions or close other instances."),
  };
  const onView = (pane: "canvas" | "page" | "split") => {
    releaseSpotFocus();
    queue.current?.boundary();
    setTogether(pane === "split" || together && layout.narrowBoard && !!writing);
    if (pane === "canvas") { setFind(undefined); showMain("canvas"); return; }
    const id = written?.id ?? current?.id;
    // 窄窗搜索定位会暂时遮住已展开的写字板。切回原板时接续命中，普通打开仍走 reveal。
    if (find && written && find.row.cardId === written.id && find.row.bodyVersion === written.body.versionId) showMain("page");
    else if (id) void reveal(id);
    else if (deleted) showMain("page");
    else setLookup("page");
  };
  const begin = () => {
    // 等待前置保存时，重复点工具保留已接受的落点。交给队列后再次选择才开启下一笔。
    if (pendingSpot.current && !pendingSpot.current.submitted) return;
    pendingSpot.current = undefined;
    mainInput("canvas");
    host.current?.placeCard();
    setPlacement(true);
    setToolBlocked(false);
    setSelected(null);
    setNotice("");
  };
  const readingPoint = (id: string) => ({ id, top: paper.current?.scrollTop ?? 0 });
  const availableReading = (point: ReadingPoint) => point.id !== writing && scene?.cards.some(card => card.id === point.id);
  const back = reading.back.findIndex(availableReading), forward = reading.forward.findIndex(availableReading);
  const readAgain = async (direction: "back" | "forward") => {
    const index = direction === "back" ? back : forward;
    const point = reading[direction][index];
    if (!point || !writing) return;
    const other = direction === "back" ? "forward" : "back";
    setReading({ ...reading, [direction]: reading[direction].slice(index + 1), [other]: [readingPoint(writing), ...reading[other]] });
    const editor = host.current;
    await reveal(point.id);
    requestAnimationFrame(() => {
      if (host.current === editor && latest.current.writing === point.id && paper.current) paper.current.scrollTop = point.top;
    });
  };
  const go = (id: string) => {
    if (!scene?.cards.some(c => c.id === id)) return;
    releaseSpotFocus();
    if (writing !== id || !showPage) {
      if (writing && writing !== id) setReading({ back: [readingPoint(writing), ...reading.back], forward: [] });
      void reveal(id);
    }
    setLookup(undefined);
    setText("");
  };
  const attach = async () => {
    const q = queue.current;
    if (!q || !current || !await drain()) return;
    const item = q.scene.cards.find(c => c.id === current.id);
    if (item) await q.command({ type: "annotation.add", id: crypto.randomUUID(), target: item.id, expected: item.item.versionId });
  };
  const importImage = (entry: ImageImport, retry = false) => {
    const editor = host.current, q = queue.current;
    if (!editor || !q || q.recovering(entry.card, "body") || editor.isReadOnlyOriginal(entry.card)) return;
    setLoadingImage(true);
    setError("");
    const prior = pendingImage.current;
    const task = (async () => {
      await prior;
      // 已接收的图片先保护到原卡。正文仍在加载或读取失败时，交给相同的待办重试。
      const slot = "image:" + entry.ticket;
      if (!retry || !await q.journal.get(slot)) await q.journal.put(slot, entry);
      if (host.current !== editor || queue.current !== q) throw new Error("MEDIA_CANCELLED");
      if (retry) {
        if (!q.scene.cards.some(c => c.id === entry.card)) throw new Error("DELETED");
        setWriting(entry.card);
        showMain("page");
        await editor.show(entry.card);
      }
      await editor.image(entry);
      await q.journal.remove(slot);
      if (queue.current !== q) return;
      failedImages.current = failedImages.current.filter(img => img.ticket !== entry.ticket);
      setMedia(failedImages.current[0]);
    })().catch(failure => {
      if (errorCode(failure) === "DENIED") { fault("DENIED", q); return; }
      if (queue.current !== q) return;
      if (!failedImages.current.includes(entry)) failedImages.current.push(entry);
      setMedia(failedImages.current[0]);
    }).finally(() => {
      if (pendingImage.current === task) {
        pendingImage.current = undefined;
        setLoadingImage(false);
      }
    });
    pendingImage.current = task;
  };
  const upload = (file?: File) => {
    if (!file || !written) return;
    importImage({ file, card: written.id, id: crypto.randomUUID(), block: crypto.randomUUID(), ticket: crypto.randomUUID() });
  };
  const removeImage = async (entry: ImageImport) => {
    const q = queue.current;
    if (!q) return;
    try { await q.journal.remove("image:" + entry.ticket); }
    catch { fault("RECOVERY_FAILED"); return; }
    if (q !== queue.current) return;
    failedImages.current = failedImages.current.filter(img => img !== entry);
    setMedia(failedImages.current[0]);
    setClosed(false);
  };
  const retry = () => {
    setError("");
    copyFocus.current = queue.current;
    void queue.current?.retry({ selectRecoveredCopy: true }).then(() => { if (!queue.current?.paused) setClosed(false); });
  };
  const cancelCommand = async () => {
    const q = queue.current;
    if (!q) return;
    let editor: Editors | undefined;
    try {
      const card = await q.cancelCommand();
      if (q !== queue.current) return;
      editor = host.current;
      if (card) await editor?.reloadBody(card, []);
      if (q === queue.current && editor === host.current && !q.paused) setClosed(false);
    } catch (failure) { fault(errorCode(failure), q, editor); }
  };
  const removeRejected = async () => {
    const q = queue.current;
    if (!q) return;
    let editor: Editors | undefined;
    try {
      const result = await q.removeRejectedImages();
      if (q !== queue.current || !result) return;
      editor = host.current;
      await editor?.reloadBody(result.card, result.removed);
      if (q === queue.current && editor === host.current && !q.paused) setClosed(false);
    } catch (failure) { fault(errorCode(failure), q, editor); }
  };
  const copy = copyIndex === undefined ? undefined : queue.current?.copy(copyIndex);
  const deletedText = queue.current?.deletedText;
  const captionConflict = queue.current?.captionConflict;
  const captionTitle = captionConflict?.caption.type === "connector"
    ? t("连线标签保存冲突", "Connector label save conflict") : t("形状文字保存冲突", "Shape text save conflict");
  const resolveText = async (choice: "copy" | "keep" | "clear" | "caption") => {
    const q = queue.current;
    if (!q) return;
    if (choice === "copy" || choice === "clear") copyFocus.current = q;
    if (choice === "caption") await q.resolveCaption();
    else await q.resolveText(choice);
    if (q === queue.current && !q.paused) { setClosed(false); setError(""); }
  };
  const target = copy?.kind === "body" ? scene?.cards.find(card => card.id === copy.card) : undefined;
  // 副本可跨版本、跨卡查看。用目标卡当前正文核对恢复能力，不依赖正在显示的写字板。
  useEffect(() => {
    const q = queue.current;
    if (!target || !q) { setCopyTarget(undefined); return; }
    const version = target.body.versionId;
    let active = true;
    void q.bodyReadOnly(target.id).then(locked => {
      if (active && q === queue.current) setCopyTarget({ version, status: locked ? "readOnly" : "ready" });
    }).catch(failure => {
      if (accessLost(errorCode(failure))) fault("DENIED", q);
      else if (active && q === queue.current) setCopyTarget({ version, status: "unavailable" });
    });
    return () => { active = false; };
  }, [copyIndex, target?.id, target?.body.versionId]);
  const targetStatus = !target ? "ready" : copyTarget?.version === target.body.versionId ? copyTarget.status : "checking";
  const compareCopy = async (mine: boolean) => {
    if (copyIndex === undefined || !queue.current) return;
    const q = queue.current;
    try {
      if (copy?.kind === "text" || copy?.kind === "caption") {
        setCopyIndex(undefined);
        copyFocus.current = q;
        await q.compareCopy(copyIndex, mine);
        return;
      }
      const result = await q.compareCopy(copyIndex, mine);
      if (q !== queue.current) return;
      if (result === "readOnly" && target) setCopyTarget({ version: target.body.versionId, status: "readOnly" });
      else setCopyIndex(undefined);
    } catch (failure) {
      const code = errorCode(failure);
      fault(accessLost(code) ? "DENIED" : code, q);
    }
  };
  const resolveConflict = async (mine: boolean) => {
    const q = queue.current;
    if (q && await q.resolve(mine) === "readOnly" && q === queue.current) {
      setNotice(t("当前正文已变为只读，未执行恢复。原副本已保留。",
        "The current page became read-only. Nothing was restored. Your copy is safe."));
    }
  };
  const unreadable = t("当前版本无法读取这份内容，已保留原始副本。", "This version cannot read the content. The original copy is retained.");
  const indicator = loadingImage ? "saving" : media ? "failed" : saving.status;
  const titleLocked = !!current && !!queue.current?.recovering(current.id, "title");
  const readOnly = written && original?.id === written.id ? original : undefined;
  const bodyLocked = !!readOnly || !!written && !!queue.current?.recovering(written.id, "body");
  const isEditing = !!current && !titleLocked && title?.id === current.id;
  let waiting: string | undefined;
  if (denied) waiting = lost;
  else if (!directory) waiting = status === "ready" ? t("正在读取研究列表…", "Loading research list…") : message[status];
  else if (queue.current?.paused || media) {
    waiting = t("请先处理当前研究中未保存的操作。", "Resolve unsaved changes in the current research first.");
  }
  const retryCreation = t("先查回原请求，只有未提交时才会按原名称继续创建。",
    "Check the original request. Create with the original name only if it was not committed.");
  const creationError = creationFailure && t("创建结果尚未确认。", "Creation is unconfirmed.") + " (" + creationFailure + ")";
  const menus = scene && showCanvas && !focus && !queue.current?.paused && host.current?.commands.items(scene, t, setNotice);
  const saveCaption = {
    saved: t("已保存到本机", "Saved locally"), saving: t("正在保存", "Saving…"),
    failed: t("保存失败", "Save failed"), conflict: t("版本冲突", "Version conflict"),
    denied: lost, recover: t("有未确认的草稿或操作", "Unsaved drafts or operations found"),
  };

  return <>
    <Navigation hidden={focus} chatReady={chat.loaded} height={layout.height} key={String(denied)} projects={directory?.projects ?? []} active={scene?.project}
      activation={directory?.activation} resetPreviews={retry => host.current?.resetPreviews(retry)}
      prefs={prefs} width={width} navigationWidth={layout.navigationWidth} compact={layout.compactNavigation} main={showCanvas ? split ? "split" : "canvas" : showPage ? "page" : undefined}
      chat={chatVisible} busy={busy || !directory} error={error} select={load} change={change} view={onView}
      waiting={waiting} pendingName={newRequest?.name} retryCreation={retryCreation} creationError={creationError}
      creationBlocked={denied || restricted}
      toggleChat={() => {
        setRevealingMain(false);
        layout.setTemporaryChat(layout.narrow && !chatVisible);
        if (chatVisible || !chat.value.visible) chat.save({ visible: !chatVisible });
      }}
      search={() => setLookup("search")} />
    {focus && <div className="island focus-exit">
      <button className="exit-focus" aria-label={t("退出专注模式", "Exit focus mode")} onClick={event => {
        // 退出按钮卸载后焦点会落到 body。把仍在使用的工具交还画布，由原生 Esc 取消。
        if (showCanvas && document.activeElement === event.currentTarget) {
          const toolbar = canvas.current?.querySelector("edgeless-toolbar-widget");
          if (toolbar && toolbar.edgelessTool !== "default" && !toolbar.isPresentMode && !toolbar.gfx.selection.editing) {
            toolbar.host.focus({ preventScroll: true });
          }
        }
        setFocus(false);
      }}><Minimize2 /></button>
    </div>}
    <div className="panes" data-split={split} data-focus={focus}
      onFocusCapture={event => {
        if (event.target.closest(".codex .ProseMirror, .affine-page-viewport")) releaseSpotFocus();
      }}
      onInputCapture={event => {
        if ((event.target as Element).closest(".codex, .paper")) releaseSpotFocus();
      }}
      onKeyDownCapture={event => {
        if (event.key === "Tab" || (event.target as Element).closest("dialog,[role=separator],.chat-mode")) return;
        if ((event.target as Element).closest(".codex")) setChatActive(true);
        else mainInput((event.target as Element).closest(".paper") ? "page" : "canvas");
      }}
      onWheelCapture={event => {
        const target = event.target as Element;
        if (target.closest(".paper")) mainInput("page");
        else if (target.closest(".canvas")) mainInput("canvas");
        else if (target.closest(".codex")) setChatActive(true);
      }} onDragOverCapture={event => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault();
    }} onDropCapture={event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if ((event.target as Element).closest(".paper")) for (const file of event.dataTransfer.files) upload(file);
    }} onPasteCapture={event => {
      if (!event.clipboardData.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if ((event.target as Element).closest(".paper")) for (const file of event.clipboardData.files) upload(file);
    }}>
      <div className="canvas" ref={canvas} id="project-canvas" aria-label={t("画布", "Canvas")} hidden={!showCanvas} inert={!showCanvas}
        style={{ width: canvasWidth }} data-snap={snap} data-placement={placement} data-empty={!scene}
        onPointerDownCapture={() => { mainInput("canvas"); setToolBlocked(false); }}/>
      <section className="paper" aria-label={t("写字板", "Writing board")} hidden={!showPage} inert={!showPage}
        style={{ width: boardWidth }} onPointerDownCapture={() => { releaseSpotFocus(); mainInput("page"); }}>
        <header data-narrow={boardWidth < 430}>
          <div className="writing-actions">
            <button aria-label={t("卡片列表", "Card list")} onClick={() => setLookup("page")}><NotebookPen /></button>
            <button disabled={!written || back < 0} aria-label={t("后退", "Back")} onClick={() => void readAgain("back")}><ChevronLeft /></button>
            <button disabled={!written || forward < 0} aria-label={t("前进", "Forward")} onClick={() => void readAgain("forward")}><ChevronRight /></button>
            <h1>{written ? <>
              <span>{readOnly ? t("只读原件", "Read-only original") :
                bodyLocked ? t("待恢复 · 只读", "Recovery pending · Read only") : t("正在编辑", "Editing")}</span>
              {written.title || name}
            </> : deleted ? t("卡片已删除", "Card deleted") : t("写字板", "Writing board")}</h1>
            {showPage && written && scene && <TagEditor key={written.id} card={written} scene={scene} t={t} locked={!!queue.current?.paused}
              prepare={drain} undo={action => void travel("undo", action)} save={async op => {
                const q = queue.current;
                if (q && await drain() && q === queue.current) await q.command(op);
              }} />}
            {split && <details className="board-options" onKeyDown={event => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")!.focus();
              }
            }} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}>
              <summary>{t("详情", "Details")}</summary>
              <button className="island" onClick={event => {
                rememberBoard();
                event.currentTarget.parentElement!.querySelector("summary")!.focus();
                event.currentTarget.closest("details")!.open = false;
              }}>{t("恢复默认宽度", "Reset width")}</button>
            </details>}
            <button disabled={!written || bodyLocked} aria-label={t("添加图片", "Insert image")} onClick={() => file.current?.click()}><FileImage /></button>
            <input type="file" ref={file} hidden disabled={!written || bodyLocked} accept="image/png,image/jpeg,image/gif,image/webp"
              onChange={event => { upload(event.target.files?.[0]); event.target.value = ""; }} />
            <button aria-label={t("关闭写字板", "Close writing board")} onClick={async () => {
              await pendingImage.current;
              setFind(undefined);
              host.current?.closePage();
              setWriting(undefined);
              onView("canvas");
              setTogether(false);
            }}><X /></button>
          </div>
          {!!written?.cardTags?.tagIds.length && <div className="writing-tags">
            {written.cardTags.tagIds.map(id => {
              const tag = scene!.tags.find(tag => tag.id === id)!;
              return <span className="tag-pill" key={id} title={tag.name} style={{ backgroundColor: tag.color }}>{tag.name}</span>;
            })}
          </div>}
          {showPage && find && find.row.cardId === written?.id && find.row.bodyVersion === written.body.versionId && !readOnly &&
            <WritingMatches row={find.row} index={find.index} paper={paper} t={t} locate={locateMatch}
              move={index => setFind({ ...find, index })} close={() => setFind(undefined)}/>}
        </header>
        {deleted && <div className="deletion">
          <p>{t("这张卡片已删除", "This card has been deleted")}</p>
          <button disabled={scene?.history.undo.at(-1)?.id !== deleted.action}
            onClick={() => void travel("undo", deleted.action)}>{t("撤销删除", "Undo deletion")}</button>
        </div>}
        {readOnly && <article className="original-body" tabIndex={0}>
          <p>{t("这份正文含有当前编辑器无法完整保留的旧版表格内容，已保留原件，暂时只读。",
            "This page is read-only because the editor cannot preserve every detail of its older table. The original is intact.")}</p>
          <pre>{readOnly.blocks.map(block => block.type === "image" ? "🖼 " + block.assetId + " " + blockPlainText(block)
            : blockPlainText(block)).join("\n")}</pre>
          <details><summary>{t("查看完整原件", "View full original")}</summary>
            <pre>{JSON.stringify(readOnly.blocks, null, 2)}</pre>
          </details>
        </article>}
        <div className="affine-page-viewport" ref={paper} onScroll={rememberReading} hidden={!written || !!readOnly} tabIndex={-1}/>
      </section>
      <aside className="codex" aria-label="Codex" hidden={!chatVisible} inert={!chatVisible} style={{ width: chatWidth }}
        onPointerDownCapture={event => {
          if ((event.target as Element).closest(".chat-mode")) return;
          releaseSpotFocus();
          setChatActive(true);
        }}
        onInputCapture={() => setChatActive(true)}>
        <Draft key={scope} ref={draft} cards={scene?.cards ?? []} open={go} project={scene?.project.id ?? ""}
          missing={() => setNotice(t("这张卡已删除", "This card has been deleted."))}
          english={prefs.language === "en"} full={mode === "full"} toggle={() => {
          const expand = mode === "sidebar";
          setRevealingMain(false);
          layout.setTemporaryChat(layout.narrow);
          chat.save({ mode: expand ? "full" : "sidebar" });
        }} />
      </aside>
      {split && <Divider key={scope + ":board:" + width + ":" + chatWidth} kind="board" label={t("调整写字板宽度", "Resize writing board")}
        left={canvasWidth} width={boardWidth} maximum={layout.boardMax} preview={layout.setPreviewBoard}
        commit={rememberBoard} />}
      {layout.sidebar && <Divider key={scope + ":chat:" + width + ":" + split} kind="chat" label={t("调整对话宽度", "Resize chat")}
        left={width - chatWidth} width={chatWidth} maximum={layout.chatMax} preview={layout.setPreviewChat}
        commit={(value = 360) => chat.save({ width: value })} />}
    </div>
    {directory && !scene && <section className="welcome" aria-label={t("尚无研究", "No research")}>
      <h1>{t("从一个想法开始", "Start with an idea")}</h1>
      <button className="primary" disabled={restricted} onClick={() => document.querySelector<HTMLButtonElement>("header .new-project")?.click()}>
        <Plus />{t("创建研究", "Create research")}</button>
    </section>}
    {scene && showCanvas && <>
      {!focus && !scene.cards.length && !scene.drawings.length && !placement && <section className="welcome" aria-label={t("从一个想法开始", "Start with an idea")}>
        <h1>{t("从一个想法开始", "Start with an idea")}</h1>
        <button className="primary" onClick={begin}><Plus />{createLabel}</button>
      </section>}
      {!focus && !queue.current?.paused && <div className="island connector-style-panel" onPointerDownCapture={() => mainInput("canvas")}>
        <button className="connector-style-summary" aria-label={t("新建连线样式", "New connector style")}
          title={t("新建连线样式", "New connector style")} aria-expanded={stylesOpen}
          onClick={() => layout.sidebar ? setInlineStyles(!stylesOpen) : setRegularStyles(!stylesOpen)}>
          <span ref={summaryHost} aria-hidden="true" />
        </button>
        {stylesOpen && <div ref={stylesHost} />}
      </div>}
      {!focus && !queue.current?.paused && <div className="island actions-bar" onPointerDownCapture={() => mainInput("canvas")}
        onFocus={event => {
          const bar = event.currentTarget, button = event.target;
          if (button === bar || !bar.contains(button)) return;
          const left = button.offsetLeft, right = left + button.offsetWidth;
          if (left < bar.scrollLeft) bar.scrollLeft = left;
          else if (right > bar.scrollLeft + bar.clientWidth) {
            // 只补齐被裁的几像素会吸回原位，取能露出整格的第一个按钮起点。
            const start = right - bar.clientWidth;
            bar.scrollLeft = Array.from(bar.querySelectorAll("button")).find(item => item.offsetLeft >= start)?.offsetLeft ?? left;
          }
        }}>
        <button className="create-card" aria-label={createLabel} title={createLabel} aria-pressed={placement} onClick={begin}
          onMouseDown={event => { if (canvas.current?.querySelector("edgeless-text-editor")) event.preventDefault(); }}
          aria-description={toolLocked ? t("工具锁定开启，按 Q 关闭", "Tool lock on. Press Q to turn off.") : undefined}>
          <Plus />
        </button>
        <button aria-label={t("撤销", "Undo")} disabled={!scene.history.undo.length && !queue.current?.busy}
          onClick={() => void travel("undo")}><Undo2 /></button>
        <button aria-label={t("重做", "Redo")} disabled={!scene.history.redo.length}
          onClick={() => void travel("redo")}><Redo2 /></button>
        <button className="focus-mode" aria-label={t("专注模式", "Focus mode")} onClick={() => setFocus(true)}><Maximize2 /></button>
        <button data-snap-tool aria-label={t("对齐吸附", "Alignment snapping")} aria-pressed={snap}
          onClick={() => {
            localStorage.setItem("alignmentSnap", String(!snap));
            setSnap(!snap);
          }}><Magnet /><span className="canvas-tool-hint" role="tooltip">
            {snap ? t("对齐吸附开启，拖动时按 Alt 暂停", "Snapping on · Hold Alt to pause") : t("对齐吸附已关闭", "Snapping off")}
          </span></button>
        {menus && <CanvasMenu key={scope + ":copy:" + drawing} label={t("更多操作", "More actions")}
          name={t("复制操作", "Copy actions")} icon={<Ellipsis />} items={menus.copy} />}
        {menus && !!menus.layer.length && <CanvasMenu key={scope + ":layer:" + drawing} label={t("图层", "Layer")}
          name={t("图层", "Layer")} icon={<Layers />} items={menus.layer} />}
        {menus && menus.text && <button aria-label={t("加粗文字", "Bold text")} aria-pressed={menus.text.bold}
          onClick={menus.text.toggle}><Bold /></button>}
      </div>}
      {placement && <p className="placement">{t("点击画布放置卡片", "Click the canvas to place a card")}</p>}
      {current && <CardControls key={current.id} interact={() => mainInput("canvas")} card={current} t={t} editing={isEditing} titleLocked={titleLocked} paused={!!queue.current?.paused}
        begin={() => setTitle({ id: current.id, group: crypto.randomUUID() })}
        titleWidth={() => host.current?.cardWidth(current.item.id) ?? current.item.pose.width}
        type={(value, height, width) => queue.current?.type(current.id, "title", value, [], title?.group, height, width)}
        done={() => { queue.current?.boundary(); setTitle(undefined); host.current?.redraw(); }}
        composition={active => active ? queue.current?.startComposition() : queue.current?.endComposition()}
        include={pin => {
          const title = current.title || name;
          const added = draft.current?.include({ id: current.id, title }, pin);
          setNotice(!added ? t("请结束输入后再试。", "Finish typing and try again.") :
            (pin ? t("已固定到本对话 · ", "Pinned to this chat · ") : t("已加入本次提问 · ", "Added to this question · ")) + title);
        }}
        preview={async () => {
          const q = queue.current;
          if (!q || !await drain() || q !== queue.current) return;
          const card = q.scene.cards.find(c => c.id === current.id);
          if (card) await q.command({ type: "card.preview", id: card.id, pose: card.item.versionId,
            expected: card.appearance?.versionId ?? null, enabled: card.appearance?.showPreview === false,
            followers: followerVersions(q.scene.drawings, card.item.id) });
        }}
        open={() => void reveal(current.id, true)} attach={() => void attach()} remove={() => void remove(current.id)} />}
    </>}
    {lookup === "search" && scene && queue.current && <SearchPanel q={queue.current} scene={scene} t={t} closing={searchClosing}
      close={() => { setLookup(undefined); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".floating-center")?.focus()); }}
      open={(row, index) => {
        const card = scene.cards.find(item => item.id === row.cardId);
        if (!card) return;
        const editor = host.current;
        releaseSpotFocus();
        if (editor) pendingLocation.current = { editor, card };
        setLookup(undefined);
        showMain("canvas");
        if (!showPage) setFind(undefined);
        else {
          setTogether(true);
          void reveal(card.id, false, true).then(() => {
            if (editor !== host.current) return;
            if (row.bodyHits.length) setFind({ row, index });
          });
        }
      }} />}
    {lookup === "page" && <Modal t={t} title={t("选择卡片", "Choose a card")}
      close={() => { setLookup(undefined); setText(""); }}>
      <label className="search"><Search /><input placeholder={t("搜索卡片标题", "Search card titles")} value={text}
        onChange={e => setText(e.currentTarget.value)}/></label>
      <div className="project-list">
        {scene?.cards.filter(c => c.title.toLowerCase().includes(text.toLowerCase())).map(c =>
          <button key={c.id} onClick={() => go(c.id)}>{c.title || name}</button>)}
        {!scene?.cards.length && <p>{t("当前研究还没有卡片", "No cards in this project")}</p>}
      </div>
    </Modal>}
    <div className="service" data-save={indicator}>
      {toolLocked && scene && showCanvas && !focus && <LockKeyhole data-tool-lock role="img"
        aria-label={t("工具锁定开启，按 Q 关闭", "Tool lock on. Press Q to turn off.")} />}
      <p role="status" data-state={status} title={message[status]}>{status === "ready" && scene ? saveCaption[indicator] : message[status]}</p>
      {!!queue.current?.copyCount && !queue.current.paused && <button onClick={() => setCopyIndex(0)}>{t("恢复副本", "Recovery copy")}</button>}
      {(status === "offline" || status === "unavailable") && <button onClick={async () => {
        setStatus(await window.forkwise.retryService().catch(() => "offline" as const));
      }}>{t("重新连接", "Reconnect")}</button>}
    </div>
    {showFeedback &&
      <div className="island feedback" role="alert"
        data-creation={newRequest && !denied && !closed && !error && !notice ? "" : undefined} onFocusCapture={event => {
        if (event.target instanceof HTMLButtonElement) feedbackFocus.current = event.target;
      }}>
        {chat.issue && !denied && <>
          <span>{chat.issue === "read" ? t("未能读取对话布局。", "Could not load chat layout.") : t("未能保存对话布局。", "Could not save chat layout.")}</span>
          <button onClick={chat.retry}>{t("重试对话布局", "Retry chat layout")}</button>
        </>}
        {toolBlocked && <>
          <span>{t("当前版本暂不支持此工具，未添加内容。请选择其他工具。", "This tool is unavailable in this version. Nothing was added. Choose another tool.")}</span>
          <button aria-label={t("关闭工具提示", "Dismiss tool notice")} onClick={() => setToolBlocked(false)}><X /></button>
        </>}
        {media && <>
          <span>{media.file.name} · {t("图片尚未插入", "Image not inserted")}</span>
          <button disabled={loadingImage || readOnly?.id === media.card || queue.current?.recovering(media.card, "body")} onClick={() => importImage(media, true)}>{t("重试插入", "Retry image")}</button>
          <button disabled={loadingImage} onClick={() => void removeImage(media)}>{t("移除任务", "Remove import")}</button>
        </>}
        {saveIssue && !denied && <span>{saveCaption[saving.status]}</span>}
        {feedback && (denied ? lost :
          error || creationError ? <span key="error" className="notice-text">{error || creationError}</span> :
          closed ? t("请先处理未保存的操作，再关闭窗口。", "Resolve unsaved changes before closing.") :
          newRequest || unopened || restricted || saveIssue ? null :
          notice ? <span className="notice-text">{notice}</span> : saveCaption[indicator])}
        {restricted && <span>{t("暂时无法访问创建请求，已隐藏相关内容。", "Creation details are hidden until access is verified.")}</span>}
        {newRequest && <>
          <span className="creation-pending">{t("创建研究结果待确认", "Research creation needs confirmation")} · {newRequest.name}　{retryCreation}</span>
          <button disabled={busy || !!waiting} onClick={() => void change(newRequest.name, false)}>{t("查回原请求", "Check original request")}</button>
        </>}
        {unopened && <>
          <span>{t("研究已创建，但打开失败。", "Research created, but it could not be opened.")} {unopened.name}</span>
          <button disabled={busy} onClick={() => void openCreated(unopened)}>{t("重新打开", "Open again")}</button>
        </>}
        {!!queue.current?.rejectedImages.length && <>
          <span>{queue.current.rejectedImages.map(u => u.name).join("、")} · {saving.error === "INVALID_SIZE" ? t("图片过大", "Image too large") : t("原件无效", "Invalid image")}</span>
          <button onClick={() => void removeRejected()}>{t("移除失败图片", "Remove failed image")}</button>
        </>}
        {queue.current?.canKeepDraft && <>
          <span>{saving.error === "INVALID_SIZE" ? t("草稿过大，尚未发送。", "Draft too large to send.") :
            t("无法读取草稿，尚未发送。", "Cannot read the draft. It was not sent.")}</span>
          <button onClick={() => void cancelCommand()}>{t("保留副本并继续", "Keep a copy and continue")}</button>
        </>}
        {queue.current?.captionCopyRejected && <span>{t("恢复副本仍在。请重载画布后重新选择要取回的版本。",
          "Your recovery copy is safe. Reload the canvas, then choose a version to restore.")}</span>}
        {queue.current?.canCancelCommand && <button onClick={() => void cancelCommand()}>
          {queue.current.canReloadCanvas ? t("放弃这次手势并重载画布", "Discard gesture and reload") :
            t("取消失败的操作并刷新", "Cancel failed action and refresh")}</button>}
        {["recover", "failed"].includes(saving.status) && queue.current?.canRetry && <button onClick={retry}
          data-save-retry={saving.status === "failed" ? closed ? "closed" : "" : undefined}>
          {saving.status === "recover" ? t("恢复草稿", "Recover draft") : t("重试", "Retry")}</button>}
        {(deletedText || captionConflict) && saving.status === "recover" && <button ref={button => {
          if (!button || !returnTextFocus.current) return;
          const source = returnTextFocus.current;
          returnTextFocus.current = undefined;
          if (source === queue.current && !switching.current.load && !denied && button.checkVisibility() &&
              !document.querySelector("dialog:modal, #project-navigation[aria-modal=true]")) button.focus();
        }} onClick={() => setSaving({ status: "failed", error: saving.error })}>
          {captionConflict ? t("查看文字冲突", "Review text conflict") : t("恢复独立文字草稿", "Recover text draft")}</button>}
        {(error || creationError || notice) && <button aria-label={t("关闭", "Close")}
          onMouseDown={event => event.preventDefault()}
          onClick={() => { setNotice(""); setError(""); setCreationFailure(""); }}><X /></button>}
      </div>}
    {captionConflict && saving.status === "failed" && <Modal t={t} title={captionTitle}
      close={() => {
        returnTextFocus.current = queue.current;
        setSaving({ status: "recover", error: saving.error });
      }}>
      <section className="text-conflict" aria-label={captionTitle}>
        {[
          { label: t("已保存的内容", "Saved version"), value: captionConflict.savedCaption },
          { label: t("我的草稿", "My draft"), value: captionConflict.caption },
        ].map(({ label, value }) => {
          const runs = value?.text?.delta;
          const styles = segmentStyles(runs, t);
          return <div key={label}>
            <label>{label}<textarea readOnly value={!value ? t("原件已删除", "Original deleted") :
              runs?.map(part => part.insert).join("") || t("已清空", "Cleared")} /></label>
            {styles && <pre>{t("分段格式", "Segment formatting")} · {styles}</pre>}
          </div>;
        })}
        <p>{captionConflict.savedCaption ? t("放弃写入会把两份内容存入恢复副本，已保存的原件保持不变。",
          "Discarding the edit keeps both versions in recovery and leaves the original unchanged.") :
          t("放弃写入会把我的草稿存入恢复副本，原件保持删除。", "Discarding the edit keeps my draft in recovery. The original stays deleted.")}</p>
        <button onClick={() => void resolveText("caption")}>{t("放弃这次手势并重载画布", "Discard gesture and reload")}</button>
      </section>
    </Modal>}
    {deletedText && saving.status === "failed" && <Modal t={t} title={t("独立文字保存冲突", "Text save conflict")}
      close={() => {
        returnTextFocus.current = queue.current;
        setSaving({ status: "recover", error: saving.error });
      }}>
      <section className="text-conflict" aria-label={t("独立文字保存冲突", "Text save conflict")}>
        {[
          { label: t("已保存的独立文字", "Saved text"), value: deletedText.savedText, empty: t("原文字已删除", "Original text deleted") },
          { label: t("我的独立文字", "My text"), value: deletedText.value, empty: t("已清空", "Cleared") },
        ].map(({ label, value, empty }) => {
          return <div key={label}>
            <label>{label}<textarea readOnly value={value ? value.text.delta.map(part => part.insert).join("") : empty} /></label>
            {value && <TextDetails value={value} t={t} />}
          </div>;
        })}
        {deletedText.value ? <>
          <p>{t("副本保留格式，向右下各偏移 24。", "The copy keeps the formatting and shifts 24 units right and down.")}</p>
          <button className="primary" onClick={() => void resolveText("copy")}>
            {t("将我的文字恢复为副本", "Restore my text as a copy")}</button>
          {deletedText.diverged && <>
            <p>{t("放弃写入会把两份文字存入恢复副本，已保存的文字保持不变。",
              "Discarding the edit keeps both versions in recovery and leaves the saved text unchanged.")}</p>
            <button onClick={() => void resolveText("keep")}>{t("放弃这次手势并重载画布", "Discard gesture and reload")}</button>
          </>}
        </> : <>
          <p>{deletedText.linked
            ? t("已保存的文字连有线，不能直接删除。", "The saved text has connectors and cannot be deleted here.")
            : t("确认删除时，会先将已保存的文字向右下各偏移 24，另存为副本。",
              "Deleting the saved text will keep a copy 24 units right and down.")}</p>
          <button className="primary" onClick={() => void resolveText("keep")}>
            {t("保留已保存的文字", "Keep saved text")}</button>
          <button disabled={deletedText.linked} onClick={() => void resolveText("clear")}>
            {t("保留副本并删除原文字", "Keep a copy and delete the original")}</button>
        </>}
      </section>
    </Modal>}
    {copy && <Modal t={t} close={() => setCopyIndex(undefined)} title={t("恢复副本", "Recovery copy")}>
      <p>{copy.kind === "text" ? t("独立文字", "Canvas text") : copy.kind === "caption"
        ? copy.caption.type === "connector" ? t("连线标签", "Connector label") : t("形状文字", "Shape text")
        : scene?.cards.find(c => c.id === copy.card)?.title || name} · {new Date(copy.time).toLocaleString()}</p>
      {(queue.current?.copyCount ?? 0) > 1 && <div className="actions">
        <button disabled={!copyIndex} onClick={() => setCopyIndex(copyIndex! - 1)}>{t("上一份", "Previous")}</button>
        <button disabled={copyIndex! + 1 >= queue.current!.copyCount} onClick={() => setCopyIndex(copyIndex! + 1)}>{t("下一份", "Next")}</button>
      </div>}
      <h3>{t("我的草稿", "My draft")}{copy.draftReadOnly && t(" · 只读，无法恢复", " · Read-only, cannot restore")}</h3>
      <pre>{copy.kind === "caption" ? copy.draft || t("已清空", "Cleared") : copy.draft ?? unreadable}</pre>
      {copy.kind === "caption" && <pre>{segmentStyles(copy.caption.text?.delta, t)}</pre>}
      {copy.kind === "text" && <TextDetails value={copy.text} t={t} />}
      <h3>{t("已保存的内容", "Saved version")}{copy.originalReadOnly && t(" · 只读，无法恢复", " · Read-only, cannot restore")}</h3>
      <pre>{copy.hasSaved ? copy.kind === "caption" ? copy.original || t("已清空", "Cleared") : copy.original ?? unreadable
        : t("没有可确认的已保存版本。", "No confirmed saved version.")}</pre>
      {copy.kind === "caption" && <pre>{segmentStyles(copy.savedCaption?.text?.delta, t)}</pre>}
      {copy.kind === "text" && <TextDetails value={copy.savedText} t={t} />}
      {targetStatus === "readOnly" && <p role="status">{t("当前正文为只读原件。可以查看副本，无法恢复到这张卡片。",
        "The current page is read-only. You can view this copy but cannot restore it to this card.")}</p>}
      {targetStatus === "unavailable" && <p role="status">{t("暂时无法核对当前正文，副本已保留。请稍后重新打开。",
        "The current page could not be checked. Your copy is safe. Reopen it later.")}</p>}
      {copy.kind === "text" && !queue.current?.paused && <div className="actions">
        <button onClick={() => void compareCopy(true)}>{t("将我的文字恢复为副本", "Restore my text as a copy")}</button>
        <button onClick={() => void compareCopy(false)}>{t("将旧版恢复为副本", "Restore saved version as a copy")}</button>
      </div>}
      {copy.kind === "caption" && !queue.current?.paused && <>
        <p>{copy.caption.type === "connector" ? t("副本脱开原端点，连线和标签向右下各偏移 24。", "The copy detaches both ends and shifts the line and label 24 units right and down.") :
          t("副本保留格式，向右下各偏移 24。", "The copy keeps the formatting and shifts 24 units right and down.")}</p>
        <div className="actions">
          <button onClick={() => void compareCopy(true)}>{t("将我的草稿恢复为副本", "Restore my draft as a copy")}</button>
          {copy.hasSaved && <button onClick={() => void compareCopy(false)}>{t("将旧版恢复为副本", "Restore saved version as a copy")}</button>}
        </div>
      </>}
      {copy.kind !== "text" && copy.kind !== "caption" && scene?.cards.some(c => c.id === copy.card) && !queue.current?.paused && <div className="actions">
        {copy.draft !== undefined && <button disabled={copy.draftReadOnly || targetStatus !== "ready"}
          onClick={() => void compareCopy(true)}>{t("对比并恢复草稿", "Compare draft")}</button>}
        {copy.hasSaved && copy.original !== undefined && <button disabled={copy.originalReadOnly || targetStatus !== "ready"}
          onClick={() => void compareCopy(false)}>{t("对比并恢复旧版", "Compare saved version")}</button>}
      </div>}
    </Modal>}
    {saving.status === "conflict" && <Modal t={t} title={saveCaption.conflict}
      close={() => setSaving({ status: "failed", error: "CONFLICT" })}>
      <h3>{t("已保存的内容", "Saved version")}</h3><pre>{saving.original}</pre>
      <h3>{t("我的草稿", "My draft")}</h3><pre>{saving.draft}</pre>
      <p>{saving.originalReadOnly || saving.draftReadOnly
        ? t("有一份正文是只读原件，无法用草稿覆盖。保留已保存的内容后，草稿会另存为可查看的副本。",
          "One version is read-only. Keep the saved version to retain your draft as a viewable copy.")
        : t("选择前会另存恢复副本。", "A recovery copy will be kept before applying your choice.")}</p>
      <div className="actions">
        <button onClick={() => void resolveConflict(false)}>{t("保留已保存的内容", "Keep saved version")}</button>
        <button disabled={saving.originalReadOnly || saving.draftReadOnly}
          onClick={() => void resolveConflict(true)}>{t("保留我的草稿", "Keep my draft")}</button>
      </div>
    </Modal>}
  </>;
}

const root = document.querySelector("main")!;
createRoot(root).render(<Workbench root={root} />);
