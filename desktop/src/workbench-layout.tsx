import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { initialChatLayout, type ChatLayout } from "../../backend/src/mapping/chat-layout";
import { errorCode } from "./save-queue";
import { arrangeMore, arrangeTooltip, arrangeZoom } from "./canvas-tools";
import { clearFeedback, openSlides, projectCanvas, projections } from "./canvas-overlays";

export function useChatLayout(activation: string | undefined, refreshAccess: () => Promise<void>) {
  const [value, setValue] = useState(initialChatLayout);
  const [issue, setIssue] = useState<"read" | "write">();
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const writes = useRef(Promise.resolve());
  const pending = useRef<Partial<ChatLayout>>({});
  const local = useRef(false);
  function restrict() {
    local.current = true;
    pending.current = {};
    setLoaded(true);
    setIssue(undefined);
    return refreshAccess();
  }
  useEffect(() => {
    if (!activation) return;
    let disposed = false;
    void window.forkwise.readResearch({ type: "chat.layout", activation }).then(layout => {
      if (disposed) return;
      setValue(layout);
      setLoaded(true);
      setIssue(undefined);
    }, error => {
      if (disposed) return;
      // 仅有单项目授权时不共享应用偏好。
      if (errorCode(error) === "DENIED") void restrict();
      else setIssue("read");
    });
    return () => { disposed = true; };
  }, [activation, attempt]);

  function save(patch: Partial<ChatLayout>) {
    if (!activation || !loaded) return;
    setValue(previous => ({ ...previous, ...patch }));
    if (local.current) return;
    pending.current = { ...pending.current, ...patch };
    writes.current = writes.current.then(async () => {
      const changes = pending.current;
      if (!Object.keys(changes).length) return;
      pending.current = {};
      try {
        await window.forkwise.applyCommand({ type: "chat.save", activation, patch: changes });
        setIssue(undefined);
      } catch (error) {
        if (errorCode(error) === "DENIED") return restrict();
        pending.current = { ...changes, ...pending.current };
        setIssue("write");
      }
    });
  }
  return { value, loaded, issue, writes, save, unsaved: () => Object.keys(pending.current).length > 0,
    retry: () => issue === "read" ? setAttempt(n => n + 1) : save({}) };
}

type Preference = { key: string; width: number };
function readWidth(key: string): Preference {
  const saved = Number(localStorage.getItem(key));
  return { key, width: saved >= 360 && saved <= 800 ? saved : 440 };
}

export function useWorkbenchLayout(root: HTMLElement, project: string, chat: ChatLayout | undefined,
  main: "canvas" | "page" | "canvas-interaction", together: boolean, recentChat: boolean, focus: boolean, feedback: boolean) {
  const [size, setSize] = useState(() => ({ width: root.clientWidth, height: root.clientHeight }));
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      const width = root.clientWidth, height = root.clientHeight;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [root]);

  const key = "forkwise:writing-board-width:" + project;
  const [board, setBoard] = useState(() => readWidth(key));
  if (board.key !== key) setBoard(readWidth(key));
  const [previewBoard, setPreviewBoard] = useState<number>();
  const [previewChat, setPreviewChat] = useState<number>();
  const { width } = size;
  const narrow = width < 800;
  const [temporaryChat, setTemporaryChat] = useState(false);
  useLayoutEffect(() => {
    if (!narrow) setTemporaryChat(false);
  }, [narrow]);
  const full = !!chat?.visible && (chat.mode === "full" || narrow && (recentChat || temporaryChat)) && !focus;
  const sidebar = !focus && !!chat?.visible && !narrow && !full;
  const narrowBoard = width < 960;
  const split = together && !narrowBoard && !focus && !full;
  // 无对话时，普通画布点击不覆盖并排收窄后默认接着读正文的规则。
  const collapsed: "canvas" | "page" | undefined = together && narrowBoard && main === "canvas-interaction"
    ? chat?.visible ? "canvas" : "page" : undefined;
  // 先分配侧栏，再分配写字板；浮动导航和分隔条只占命中区域，不占列宽。
  const chatMax = Math.min(520, width - (split ? 640 : 400));
  const chatWidth = sidebar ? Math.min(chatMax, Math.max(320, previewChat ?? chat.width)) : full ? width : 0;
  const available = width - chatWidth;
  const boardMax = Math.min(800, available - (sidebar ? 280 : 480));
  const boardWidth = split ? Math.min(boardMax, previewBoard ?? board.width) : !focus && (collapsed ?? main) === "page" ? available : 0;
  const canvasWidth = available - boardWidth;
  const compactNavigation = sidebar ? available < 700 : width < 650;
  // 写字板只为本列的状态和反馈预留底部，正文和只读原件沿用各自的滚动区。
  const reserveStatus = boardWidth > 0 && !chatWidth;
  const reserveFeedback = boardWidth > 0 && !canvasWidth && feedback;
  useLayoutEffect(() => {
    if (!reserveStatus && !reserveFeedback) return;
    const paper = root.querySelector<HTMLElement>(".paper")!;
    const status = reserveStatus && root.querySelector<HTMLElement>(".service");
    const notice = reserveFeedback && root.querySelector<HTMLElement>(".feedback");
    const measure = () => {
      const bottom = status ? Math.max(0, paper.getBoundingClientRect().bottom - status.getBoundingClientRect().top) : 0;
      if (notice) root.style.setProperty("--paper-notice-bottom", bottom + 4 + "px");
      paper.style.paddingBottom = bottom + (notice ? notice.getBoundingClientRect().height + 8 : 0) + "px";
    };
    const observer = new ResizeObserver(measure);
    if (status) observer.observe(status, { box: "border-box" });
    if (notice) observer.observe(notice, { box: "border-box" });
    measure();
    return () => {
      observer.disconnect();
      paper.style.removeProperty("padding-bottom");
      root.style.removeProperty("--paper-notice-bottom");
    };
  }, [root, reserveStatus, reserveFeedback]);
  // 浮动导航避开第二排顶栏和完整的分隔条触控区。无侧栏时仍沿用常规面板宽度。
  useLayoutEffect(() => {
    if (!canvasWidth) {
      delete root.dataset.toolConflict;
      const tip = root.querySelector<HTMLElement>(".feedback");
      if (tip) clearFeedback(tip);
      // 写字板侧的反馈不能占用分隔条（含触控热区）或右侧草稿。
      const divider = root.querySelector(".chat-divider");
      const measure = () => {
        const available = divider ? divider.getBoundingClientRect().left - root.getBoundingClientRect().left : width;
        root.style.setProperty("--tool-width", available + "px");
      };
      const observer = new ResizeObserver(measure);
      if (divider) observer.observe(divider);
      measure();
      return () => observer.disconnect();
    }
    const canvas = root.querySelector<HTMLElement>(".canvas")!;
    const divider = root.querySelector(split ? ".board-resizer" : ".chat-divider");
    const coarse = matchMedia("(any-pointer: coarse)");
    const updateTips = () => {
      const frame = projections.get(canvas);
      if (!frame || focus) return;
      const snap = root.querySelector(".actions-bar .canvas-tool-hint")?.getBoundingClientRect();
      if (snap?.width && snap.height) frame.snap = snap;
      else delete frame.snap;
      arrangeTooltip(canvas, frame);
    };
    // 键盘聚焦和鼠标悬停可同时成立。首帧早于 ResizeObserver，按 CSS 实际显隐更新占位。
    const snapChange = (event: Event) => {
      if (event.target instanceof Element && event.target.matches("[data-snap-tool]")) queueMicrotask(updateTips);
    };
    const snapEvents = ["focusin", "focusout", "mouseenter", "mouseleave"];
    for (const type of snapEvents) root.addEventListener(type, snapChange, true);
    const measure = () => {
      if (focus) {
        delete root.dataset.toolConflict;
        projectCanvas(canvas, canvasWidth, null, () => undefined);
        return;
      }
      const top = root.querySelector(".topbar nav");
      const actions = root.querySelector<HTMLElement>(".actions-bar");
      const status = root.querySelector(".service");
      const styles = root.querySelector<HTMLElement>(".connector-style-panel");
      const message = root.querySelector<HTMLElement>(".welcome,.placement");
      const feedback = root.querySelector<HTMLElement>(".feedback");
      const nav = root.querySelector<HTMLElement>("#project-navigation[data-pinned=true]:not([aria-modal=true])");
      const toolbar = canvas.querySelector("edgeless-toolbar-widget");
      const dock = toolbar?.shadowRoot?.querySelector<HTMLElement>(".edgeless-toolbar-container");
      const zoom = canvas.querySelector("affine-edgeless-zoom-toolbar-widget");
      const bounds = root.getBoundingClientRect();
      const available = divider ? divider.getBoundingClientRect().left - bounds.left : canvasWidth;
      // 宽矮画布将主栏收纳在右侧三分之一，中间留出上下贯通的区域。
      // 仅由工作区尺寸决定，搜索、选择和临时浮层不改变工具位置。
      const side = Math.floor(available / 3);
      const sideDock = available > 2 * bounds.height && side >= (coarse.matches ? 304 : 264);
      if (toolbar) {
        toolbar.toggleAttribute("data-side-dock", sideDock);
        const width = sideDock ? side : canvasWidth;
        if (toolbar.containerWidth !== width) toolbar.containerWidth = width;
      }
      const menu = top?.getBoundingClientRect();
      const topEdge = Math.max(70, (menu?.bottom ?? 0) - bounds.top + 8);
      // 按钮区域先读完整宽度。正常窗口分两行；矮窗保留一行，由各自的滚动区保证操作位完整。
      const dockWidth = dock?.scrollWidth ?? 0;
      const dockBottom = (dock?.offsetHeight ?? 64) + 16;
      const zoomEnd = zoom ? zoom.getBoundingClientRect().right - bounds.left + 4 : 0;
      // 居中时左侧放不下缩放，优先借用右侧空白。同排确实放不下时才再占一行。
      const spare = available - dockWidth;
      const liftZoom = spare < zoomEnd + 4;
      // 两排也放不下时，底栏左侧固定保留入口和一个整格弹出位，工具在剩余区域横滚。
      const compactDock = liftZoom && bounds.height < topEdge + dockBottom + 8 + 44;
      const dockInset = compactDock ? zoomEnd + (available >= zoomEnd + 94 ? 48 : 0)
        : liftZoom ? 0 : Math.max(0, 2 * zoomEnd - spare);
      toolbar?.toggleAttribute("data-compact-dock", compactDock);
      const start = liftZoom ? zoomEnd : 8;
      const right = Math.min(available, (status?.getBoundingClientRect().left ?? Infinity) - bounds.left);
      const styleWidth = styles ? 2 + styles.querySelector("button")!.offsetWidth +
        (styles.querySelector("div")?.scrollWidth ?? 0) : 0;
      const statusTop = status ? bounds.bottom - status.getBoundingClientRect().top : 0;
      const row = Math.max(actions?.offsetHeight ?? 0, styles?.offsetHeight ?? 0,
        liftZoom && zoom ? zoom.getBoundingClientRect().height : 0, statusTop - dockBottom - 8);
      // 固定导航只有项目列表可压到一行，标题、完整名称和底部按钮必须一起留在视野中。
      const list = nav?.querySelector<HTMLElement>(".project-list");
      const navHeight = nav && list ? nav.offsetHeight + nav.scrollHeight - nav.clientHeight - list.offsetHeight + 44 : 0;
      const stack = !!actions && start + actions.scrollWidth + styleWidth + 16 > right &&
        size.height >= topEdge + dockBottom + row + 56 + 16 + Math.max(104, navHeight);
      const bottom = dockBottom + 8 + (stack ? 56 : 0);
      const reserve = bottom + row + 8;
      const rowLeft = stack ? 8 : start, rowRight = (stack ? available : right) - 6;
      const styleSlot = Math.min(styleWidth, Math.max(46, rowRight - rowLeft - 52));
      const actionSlot = rowRight - rowLeft - styleSlot - (styles ? 6 : 0);
      // 宽栏没有滚动余量时 Chromium 也会记住上次的吸附项。展开样式收窄后保留原首项，
      // 正在键盘操作或用户已横滚的栏位仍跟随原有焦点和偏移。
      const atStart = actions && !actions.contains(document.activeElement) && actions.scrollLeft === 0 &&
        actions.offsetWidth > actionSlot;
      const compact = !!menu && menu.top - bounds.top >= 54 && !nav &&
        size.height - reserve - topEdge < (feedback ? 162 : 100);
      const vars = { "tool-inset": canvasWidth - available, "tool-width": available, "dock-width": side,
        "tool-start": rowLeft, "tool-bottom": bottom, "tool-top": topEdge, "tool-reserve": reserve,
        "tool-actions": actionSlot, "style-start": rowRight - styleSlot, "style-width": styleSlot,
        "message-start": compact ? menu.right - bounds.left + 4 : 0, "message-top": compact ? menu.top - bounds.top : topEdge,
        "dock-inset": dockInset, "zoom-bottom": compactDock ? Math.max(0, Math.min(20, bounds.height - topEdge - 44))
          : liftZoom ? dockBottom + 8 : 20 };
      for (const [name, value] of Object.entries(vars)) {
        const unit = value + "px";
        if (root.style.getPropertyValue("--" + name) !== unit) root.style.setProperty("--" + name, unit);
      }
      if (root.hasAttribute("data-compact-message") !== compact) root.toggleAttribute("data-compact-message", compact);
      if (atStart && actions.scrollLeft) actions.scrollLeft = 0;
      // 按最终宽度量换行。仅空研究的欢迎区自身放不下时让位，保留实高供冲突报告和恢复。
      const messageHeight = message?.offsetHeight ?? 0;
      const messageBottom = vars["message-top"] + messageHeight;
      if (message?.matches(".welcome")) {
        const create = compact && reserve + messageBottom > size.height && actionSlot >= 46
          ? actions?.querySelector<HTMLButtonElement>(".create-card:enabled") : null;
        const hide = !!create && !create.closest("[inert]") &&
          create.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        if (hide && message.contains(document.activeElement) &&
            !document.querySelector("dialog:modal, #project-navigation[aria-modal=true]")) {
          create.focus({ preventScroll: true });
        }
        message.toggleAttribute("data-unavailable", hide);
      }
      const items = [];
      const frame = projectCanvas(canvas, available, dock, arrangeZoom);
      const conflict = arrangeMore(canvas, frame);
      updateTips();
      let missingWidth = Math.max(0, dockWidth - available);
      if (missingWidth) items.push("toolbar");
      if (actions && actionSlot < 46) {
        items.push("actions");
        missingWidth = Math.max(missingWidth, 46 - actionSlot);
      }
      // 列表和反馈可滚动，不把全部滚动内容算作最小高度。
      const feedbackHeight = feedback ? Math.min(feedback.scrollHeight + 2, 46) : 0;
      const needed = compact ? Math.max(messageBottom,
        (menu!.bottom - bounds.top) + feedbackHeight - 8) : topEdge + messageHeight + feedbackHeight;
      let missingHeight = Math.max(0, reserve + needed - size.height);
      if (missingHeight && (message || !items.includes("toolbar"))) items.push(message ? "message" : "toolbar");
      if (conflict) {
        items.push(conflict.item);
        missingWidth = Math.max(missingWidth, conflict.missingWidth);
        missingHeight = Math.max(missingHeight, conflict.missingHeight);
      }
      if (nav && nav.scrollHeight > nav.clientHeight) {
        missingHeight = Math.max(missingHeight, nav.scrollHeight - nav.clientHeight);
        items.push("navigation");
      }
      if (items.length) {
        const conflict = JSON.stringify({ items, missingWidth, missingHeight });
        if (root.dataset.toolConflict !== conflict) root.dataset.toolConflict = conflict;
      } else if (root.dataset.toolConflict) delete root.dataset.toolConflict;
    };
    const observer = new ResizeObserver(measure);
    const structure = new MutationObserver(() => attach());
    const attach = () => {
      observer.disconnect();
      const dock = canvas.querySelector("edgeless-toolbar-widget")?.shadowRoot?.querySelector(".edgeless-toolbar-container");
      if (dock) observer.observe(dock);
      const popup = root.querySelector(".canvas-menu");
      if (popup) observer.observe(popup);
      const controls = root.querySelector(".card-tools,.title-anchor");
      if (controls) structure.observe(controls, { childList: true, attributes: true, attributeFilter: ["class","data-for-card"] });
      // 异步错误可能复用原通知面板，尺寸不变也要撤下上一种内容的定位。
      const feedback = root.querySelector(".feedback");
      if (feedback) structure.observe(feedback, { childList: true });
      for (const node of root.querySelectorAll(".topbar nav,.actions-bar,.canvas-tool-hint,.service,.connector-style-panel,.connector-style-panel>div,.welcome,.placement,.feedback,#project-navigation,affine-edgeless-zoom-toolbar-widget,.card-tools,.title-anchor"))
        observer.observe(node);
      if (divider) observer.observe(divider);
      const toggle = canvas.querySelector("affine-edgeless-zoom-toolbar-widget")?.shadowRoot?.querySelector("zoom-bar-toggle-button")?.shadowRoot;
      if (toggle) structure.observe(toggle, { childList: true, subtree: true });
      measure();
    };
    attach();
    const frame = requestAnimationFrame(attach);
    // 宿主可在窗口尺寸不变时直接改高。原工具会随 CSS 同步上移，菜单也必须在同一帧避让。
    structure.observe(root, { childList: true, attributes: true, attributeFilter: ["style"] });
    structure.observe(canvas, { childList: true });
    const changes = new MutationObserver(records => {
      if (!openSlides.has(canvas) && !root.querySelector(".card-tools,.title-anchor,.feedback,.placement")) return;
      if (records.some(r => r.target instanceof Element &&
          r.target.matches("fw-reference-card, .reference-card, .reference-card strong, .card-tags, .card-attachments, .card-preview, edgeless-selected-rect"))) measure();
    });
    changes.observe(canvas, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    canvas.addEventListener("fw-project-overlays", measure);
    for (const bar of root.querySelectorAll(".actions-bar,.connector-style-panel")) {
      structure.observe(bar, { childList: true });
    }
    coarse.addEventListener("change", measure);
    return () => {
      coarse.removeEventListener("change", measure);
      cancelAnimationFrame(frame);
      structure.disconnect();
      changes.disconnect();
      for (const type of snapEvents) root.removeEventListener(type, snapChange, true);
      canvas.removeEventListener("fw-project-overlays", measure);
      projections.delete(canvas);
      delete canvas.dataset.overlayConflict;
      observer.disconnect();
    };
  }, [root, width, size.height, canvasWidth, chatWidth, split, project, focus]);
  const navigationWidth = Math.min(420, (canvasWidth || boardWidth || chatWidth) - 32);

  return { ...size, narrow, setTemporaryChat, narrowBoard, collapsed, split, sidebar, compactNavigation, navigationWidth, chatWidth, boardWidth, canvasWidth, chatMax, boardMax,
    setPreviewBoard, setPreviewChat,
    saveBoard(next?: number) {
      setBoard({ key, width: next ?? 440 });
      try {
        if (next === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, String(next));
        return true;
      } catch { return false; }
    },
  };
}

// 固定导航和反馈只改变正文内区。用同一文字位置及其相对高度恢复，避免来回换行累积偏移。
export function useReadingPosition(viewport: React.RefObject<HTMLElement | null>, identity: string) {
  const anchor = useRef<{ range: Range; fraction: number } | "end">(undefined);
  const restored = useRef<{ width: number; height: number; top: number }>(undefined);
  // 查找与尺寸变化可能落在同一帧。先接管锚点，再滚动，无须等待 scroll 事件。
  const restore = useCallback((match?: Range) => {
    const paper = viewport.current!;
    if (match) anchor.current = { range: match, fraction: 0.5 };
    const width = paper.clientWidth, height = paper.clientHeight;
    if (!width || !height) { restored.current = undefined; return; }
    const point = anchor.current;
    if (point === "end") paper.scrollTop = paper.scrollHeight;
    else if (point && paper.contains(point.range.startContainer)) {
      const rect = point.range.getBoundingClientRect();
      if (rect.height) paper.scrollTop += rect.top + rect.height / 2 - paper.getBoundingClientRect().top - height * point.fraction;
    }
    restored.current = { width, height, top: paper.scrollTop };
  }, [viewport]);
  useLayoutEffect(() => {
    const paper = viewport.current!;
    anchor.current = undefined;
    paper.scrollTop = 0;
    const observer = new ResizeObserver(() => restore());
    observer.observe(paper);
    restore();
    return () => observer.disconnect();
  }, [identity, viewport, restore]);
  const rememberReading = () => {
    // 浏览器可能在尺寸通知前先夹回越界的 scrollTop。只记录同一版布局上新滚到的位置。
    const paper = viewport.current!, prior = restored.current;
    if (!prior || prior.width !== paper.clientWidth || prior.height !== paper.clientHeight || prior.top === paper.scrollTop) return;
    prior.top = paper.scrollTop;
    if (!prior.top) { anchor.current = undefined; return; }
    if (paper.scrollHeight - prior.height - prior.top <= 1) { anchor.current = "end"; return; }
    const { left, top } = paper.getBoundingClientRect();
    const range = document.caretRangeFromPoint(left + prior.width / 2, top + prior.height / 2);
    const rect = range?.getBoundingClientRect();
    anchor.current = range && rect?.height && paper.contains(range.startContainer)
      ? { range, fraction: (rect.top + rect.height / 2 - top) / prior.height } : undefined;
  };
  return { rememberReading, locateMatch: restore };
}

export function Divider({ kind, label, left, width, maximum, preview, commit }: {
  kind: "chat" | "board"; label: string; left: number; width: number; maximum: number;
  preview(value?: number): void; commit(value?: number): void;
}) {
  const board = kind === "board";
  const minimum = board ? 360 : 320;
  const clamp = (size: number) => Math.round(Math.min(maximum, Math.max(minimum, size)));
  const drag = useRef<{ handle: HTMLDivElement; pointer: number; x: number; width: number }>(undefined);
  function cancel() {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    preview();
    if (current.handle.hasPointerCapture(current.pointer)) current.handle.releasePointerCapture(current.pointer);
  }
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, []);
  return <div className={board ? "board-resizer" : "chat-divider"} style={{ left }}
    role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={minimum}
    aria-valuemax={maximum} aria-valuenow={width} tabIndex={0}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || drag.current) return;
      event.preventDefault();
      drag.current = { handle: event.currentTarget, x: event.clientX, pointer: event.pointerId, width };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.pointer === event.pointerId) preview(clamp(start.width + start.x - event.clientX));
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.pointer !== event.pointerId) return;
      const next = clamp(start.width + start.x - event.clientX);
      cancel();
      if (next !== start.width) commit(next);
    }}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onDoubleClick={() => commit(board ? undefined : 360)}
    onKeyDown={event => {
      if (drag.current) return;
      const step = board ? 20 : event.shiftKey ? 32 : 8;
      const next = event.key === "ArrowLeft" ? width + step : event.key === "ArrowRight" ? width - step :
        !board && event.key === "Home" ? minimum : !board && event.key === "End" ? maximum : undefined;
      if (next === undefined) return;
      event.preventDefault();
      if (clamp(next) !== width) commit(clamp(next));
    }} />;
}
