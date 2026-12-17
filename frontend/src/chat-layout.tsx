import { useChatText } from './chat-language';
import { useEffect, useRef, useState } from "react";
import type { ChatLayout } from "../../backend/src/mapping/chat-layout";

const endpoint = "/api/workspace/chat-layout";
const defaultWidth = 360;
const minimumWidth = 320;
const initial: ChatLayout = { visible: false, mode: "sidebar", width: defaultWidth };
type Pane = "main" | "chat";

function clampWidth(width: number, maximum: number) {
  return Math.max(minimumWidth, Math.min(maximum, width));
}

export function useChatLayout(ready: boolean, split: boolean) {
  const [value, setValue] = useState<ChatLayout>(initial);
  const [visibilityKnown, setVisibilityKnown] = useState(false);
  const current = useRef(initial);
  const persistence = useRef<"unread" | "local" | "shared">("unread");
  const pending = useRef<Partial<ChatLayout>>({});
  const [issue, setIssue] = useState<"read" | "write">();
  const [readAttempt, setReadAttempt] = useState(0);
  const writes = useRef(Promise.resolve());
  const [viewport, setViewport] = useState(window.innerWidth);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [recent, setRecent] = useState<Pane>("main");
  const [temporary, setTemporary] = useState<Pane>();
  // 三栏放不下时，主区先退回单视图，聊天仍保留侧栏。
  const narrow = viewport < 800;
  const canSplit = viewport >= 960;
  const [revealingMain, setRevealingMain] = useState(false);
  const full = value.mode === "full" && !revealingMain;
  const visible = ready && value.visible;
  const sidebar = visible && !narrow && !full;
  const activePane = temporary ?? (full ? "chat" : recent);
  const chatVisible = visible && (!narrow || activePane === "chat");
  const mainVisible = !visible || (narrow ? !chatVisible : sidebar);
  const maximum = Math.max(minimumWidth, Math.min(520, viewport - (split && canSplit ? 640 : 400)));
  const width = clampWidth(previewWidth ?? value.width, maximum);

  useEffect(() => {
    const measure = () => setViewport(window.innerWidth);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  useEffect(() => { if (!narrow) setTemporary(undefined); }, [narrow]);
  function flush() {
    writes.current = writes.current.then(async () => {
      const patch = pending.current;
      if (!Object.keys(patch).length || persistence.current !== "shared") return;
      pending.current = {};
      try {
        const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" },
          keepalive: true, body: JSON.stringify(patch) });
        if (!response.ok) throw new Error();
        setIssue(undefined);
      } catch {
        pending.current = { ...patch, ...pending.current };
        setIssue("write");
      }
    });
  }

  useEffect(() => {
    const finish = () => {
      const patch = pending.current;
      if (persistence.current === "local" || !Object.keys(patch).length) return;
      // The queued request may still be waiting for an earlier response when
      // a tab closes. Submit only the fields changed since that request.
      void fetch(endpoint, { method: "PUT", keepalive: true,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => {});
    };
    window.addEventListener("pagehide", finish);
    return () => window.removeEventListener("pagehide", finish);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 403) {
          persistence.current = "local";
          pending.current = {};
          setIssue(undefined);
          setVisibilityKnown(true);
          return;
        }
        if (!response.ok) throw new Error();
        const saved: ChatLayout = await response.json();
        if (controller.signal.aborted) return;
        current.current = { ...saved, ...pending.current };
        setValue(current.current);
        setVisibilityKnown(true);
        persistence.current = "shared";
        setIssue(undefined);
        flush();
      } catch {
        if (!controller.signal.aborted) {
          setIssue("read");
          setVisibilityKnown(true);
        }
      }
    })();
    return () => controller.abort();
  }, [ready, readAttempt]);

  function save(update: Partial<ChatLayout>) {
    current.current = { ...current.current, ...update };
    setValue(current.current);
    if (update.visible !== undefined) setVisibilityKnown(true);
    if (persistence.current === "local") return;
    pending.current = { ...pending.current, ...update };
    if (persistence.current === "shared") flush();
  }

  function notePane(pane: Pane) {
    setRecent(pane);
    if (sidebar) setTemporary(undefined);
  }

  function interact(target: EventTarget) {
    if (!visible || !(target instanceof Element) || target.closest("[data-chat-layout-control]")) return;
    const pane = target.closest(".agent-chat") ? "chat" : target.closest(".workspace-main, [data-workspace-tools], .main-views") ? "main" : undefined;
    if (pane) notePane(pane);
  }

  return { value, loaded: ready, visibilityKnown, full, viewport, narrow, sidebar, chatVisible, mainVisible, width, maximum, issue,
    interact, setPreviewWidth, canSplit,
    noteMain: () => notePane("main"),
    retry: () => { if (issue === "read") setReadAttempt(n => n + 1); else flush(); },
    revealMain: () => {
      setRecent("main");
      setTemporary("main");
      setRevealingMain(true);
    },
    revealChat: () => {
      setRecent("chat");
      setTemporary("chat");
      setRevealingMain(false);
      if (!current.current.visible) save({ visible: true });
    },
    toggle: () => {
      setRevealingMain(false);
      if (narrow && !current.current.visible) setTemporary("chat");
      save({ visible: !current.current.visible });
    },
    toggleMode: () => {
      setRevealingMain(false);
      if (narrow) setTemporary("chat");
      save({ mode: full ? "sidebar" : "full" });
    },
    switchPane: () => setTemporary(chatVisible ? "main" : "chat"),
    rememberWidth: (next: number) => {
      setPreviewWidth(null);
      const width = Math.round(clampWidth(next, maximum));
      if (width !== current.current.width || persistence.current === "unread") save({ width });
    },
  };
}

export function ChatDivider({ width, maximum, preview, commit }: {
  width: number; maximum: number; preview: (width: number | null) => void; commit: (width: number) => void;
}) {
  const ui = useChatText();
  const drag = useRef<{ id: number; start: number; width: number; handle: HTMLDivElement } | null>(null);
  const [announcedWidth, setAnnouncedWidth] = useState<number>();
  const live = useRef(preview);
  live.current = preview;
  useEffect(() => {
    const cancel = () => {
      const item = drag.current;
      if (!item) return;
      drag.current = null;
      live.current(null);
      if (item.handle.hasPointerCapture(item.id)) item.handle.releasePointerCapture(item.id);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => { window.removeEventListener("keydown", escape, true); window.removeEventListener("blur", cancel); cancel(); };
  }, []);
  return <><div className="chat-divider" data-chat-layout-control role="separator" aria-label={ui("调整聊天宽度")}
    aria-orientation="vertical" aria-valuemin={minimumWidth} aria-valuemax={maximum} aria-valuenow={width} tabIndex={0}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || drag.current) return;
      event.preventDefault();
      drag.current = { id: event.pointerId, start: event.clientX, width, handle: event.currentTarget };
      setAnnouncedWidth(undefined);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const item = drag.current;
      if (item?.id === event.pointerId) preview(clampWidth(item.width + item.start - event.clientX, maximum));
    }}
    onPointerUp={event => {
      const item = drag.current;
      if (item?.id !== event.pointerId) return;
      drag.current = null;
      event.currentTarget.releasePointerCapture(event.pointerId);
      const next = Math.round(clampWidth(item.width + item.start - event.clientX, maximum));
      if (next === item.width) preview(null);
      else { commit(next); setAnnouncedWidth(next); }
    }}
    onLostPointerCapture={event => {
      if (drag.current?.id === event.pointerId) {
        drag.current = null;
        preview(null);
      }
    }}
    onDoubleClick={() => commit(defaultWidth)}
    onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 32 : 8;
      commit(event.key === "Home" ? minimumWidth : event.key === "End" ? maximum :
        width + (event.key === "ArrowLeft" ? step : -step));
    }} />
    <span className="agent-chat-live-status" role="status">{announcedWidth !== undefined && ui("面板宽度 {0} 像素", announcedWidth)}</span>
  </>;
}
