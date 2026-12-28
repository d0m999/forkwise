import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { initialChatLayout, type ChatLayout } from "../../backend/src/mapping/chat-layout";
import { errorCode } from "./save-queue";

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
  main: "canvas" | "page" | "canvas-interaction", together: boolean, recentChat: boolean, focus: boolean) {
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
  // 浮动导航避开第二排顶栏和完整的分隔条触控区。无侧栏时仍沿用常规面板宽度。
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

// 只跟随这一份已挂载的正文。保存阅读点而非绝对像素，让长段换行后仍能接着读。
export function useReadingPosition(viewport: React.RefObject<HTMLElement | null>, identity: string, width: number) {
  const anchor = useRef<{ range: Range; offset: number }>(undefined);
  const restored = useRef(0);
  useLayoutEffect(() => {
    anchor.current = undefined;
    restored.current = 0;
    viewport.current!.scrollTop = 0;
  }, [identity]);
  useLayoutEffect(() => {
    const point = anchor.current, paper = viewport.current!;
    if (!width || !point || !paper.contains(point.range.startContainer)) return;
    const rect = point.range.getBoundingClientRect();
    if (rect.height) paper.scrollTop += rect.top - paper.getBoundingClientRect().top - point.offset;
    restored.current = paper.scrollTop;
  }, [width]);
  return () => {
    const paper = viewport.current!;
    if (!width || !paper.clientWidth || paper.scrollTop === restored.current) return;
    const { left, top } = paper.getBoundingClientRect();
    const range = document.caretRangeFromPoint(left + 32, top + 4);
    const rect = range?.getBoundingClientRect();
    anchor.current = range && rect?.height && paper.scrollTop && paper.contains(range.startContainer)
      ? { range, offset: rect.top - top } : undefined;
    restored.current = paper.scrollTop;
  };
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
