import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { captureReadingAnchor, restoreReadingAnchor, type ReadingAnchor } from "./reading-anchor";

const DEFAULT_WIDTH = 440;
const MIN_WIDTH = 360;
const MAX_WIDTH = 800;

export type MainView = "canvas" | "board" | "split";
export function WritingBoard({ reading, editTitle, titleEditor, navigation, projectId, cardId, opened, title, status, identifyCard, saveFailure, onClose, children, view, changeView, workspaceWidth, narrow, canvasMinimum, mainVisible }: {
  reading: { position: { current: (() => ReadingAnchor | null) | null }; restore: { id: string; anchor: ReadingAnchor | null } | undefined; interrupt: () => void };
  editTitle?: (() => void) | undefined; titleEditor?: ReactNode; navigation: ReactNode; projectId: string; cardId: string; opened: number; title: string; status: string;
  identifyCard: boolean; saveFailure?: ReactNode; onClose: () => void; children: ReactNode; view: MainView; changeView: (view: MainView) => void; workspaceWidth: number; narrow: boolean; canvasMinimum: number; mainVisible: boolean;
}) {
  const board = useRef<HTMLElement>(null), scroll = useRef<HTMLDivElement>(null);
  const { restore } = reading;
  const anchor = useRef<ReadingAnchor | null>(null);
  const restoredTop = useRef(0);
  const identity = useRef("");
  const key = "forkwise:writing-board-width:" + projectId;
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return Number.isFinite(saved) && saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : null;
    } catch { return null; }
  });
  const [notice, setNotice] = useState("");
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const full = view === "board" || narrow;
  const visible = view !== "canvas" && mainVisible;
  const max = Math.min(MAX_WIDTH, workspaceWidth - canvasMinimum);
  const clamp = (value: number) => Math.min(max, Math.max(MIN_WIDTH, value));
  const width = full ? workspaceWidth : clamp(dragWidth ?? preferred ?? DEFAULT_WIDTH);
  const documentTitle = title || "未命名卡片";
  const dragging = useRef<{ pointer: number; x: number; width: number; workspaceWidth: number } | null>(null);
  function readingPosition() {
    const scroller = scroll.current!;
    return scroller.scrollTop > 0 ? captureReadingAnchor(scroller) : null;
  }
  // A floating list covers the caret hit-test point. Use the last unobstructed reading there.
  useImperativeHandle(reading.position, () => () =>
    !visible || board.current?.querySelector('.board-list[data-floating="true"]')
      ? anchor.current : readingPosition());
  function remember(value: number | null) {
    setPreferred(value);
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
      setNotice("");
    }
    catch { setNotice("侧栏宽度偏好保存失败，当前宽度仍保留"); }
  }
  useLayoutEffect(() => {
    const workspace = board.current!.closest<HTMLElement>(".workspace")!;
    workspace.style.setProperty("--board-width", `${full || !visible ? 0 : width}px`);
    workspace.dataset.boardFull = String(full && view !== "canvas");
    if (!visible) return;
    const next = `${projectId}:${cardId}:${opened}`;
    if (identity.current !== next) {
      identity.current = next;
      scroll.current!.scrollTop = 0;
      anchor.current = restore?.id === cardId ? restore.anchor : null;
      if (restore?.id === cardId) scroll.current!.focus({ preventScroll: true });
    }
    restoreReadingAnchor(scroll.current!, anchor.current);
    restoredTop.current = scroll.current!.scrollTop;
  }, [width, full, view, visible, projectId, cardId, opened]);
  useEffect(() => {
    const workspace = board.current!.closest<HTMLElement>(".workspace")!;
    return () => { workspace.style.removeProperty("--board-width"); delete workspace.dataset.boardFull; };
  }, []);
  const stop = () => {
    if (!dragging.current) return;
    dragging.current = null;
    setDragWidth(null);
  };
  useLayoutEffect(stop, [workspaceWidth, full, visible]);
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => window.removeEventListener("blur", stop);
  }, []);
  return <aside hidden={view === "canvas"} inert={!visible} ref={board} className={`body-editor${full ? " board-full" : ""}${narrow ? " board-narrow" : ""}`} style={{ width }} aria-label="写字板" onKeyDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
    {!full && <div
      className="board-resizer" role="separator" aria-label="调整写字板宽度" aria-orientation="vertical"
      aria-valuemin={MIN_WIDTH} aria-valuemax={max} aria-valuenow={Math.round(width)} tabIndex={0}
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.preventDefault();
        anchor.current ??= readingPosition();
        dragging.current = { pointer: e.pointerId, x: e.clientX, width, workspaceWidth };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const drag = dragging.current;
        if (drag?.pointer === e.pointerId) setDragWidth(clamp(drag.width + drag.x - e.clientX));
      }}
      onPointerUp={e => {
        const drag = dragging.current;
        if (drag?.pointer !== e.pointerId) return;
        const next = clamp(drag.width + drag.x - e.clientX);
        stop();
        if (workspaceWidth === drag.workspaceWidth && e.clientX !== drag.x && next !== drag.width) remember(next);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={stop} onLostPointerCapture={stop}
      onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); stop(); }
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const next = clamp(width + (e.key === "ArrowLeft" ? 20 : -20));
          if (next === width) return;
          anchor.current ??= readingPosition();
          remember(next);
        }
      }}
    />}
    <header className="board-toolbar">
      {navigation}
      <p className="board-status" aria-live="polite"
        data-saved={status === "已保存到本机" || status === "正文已保存"}
        data-failed={status === "保存未完成"}>{status}</p>
      <div className="board-actions">
        <details className="board-details" key={cardId}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
          onKeyDown={e => {
            if (e.key !== "Escape" || !e.currentTarget.open) return;
            e.preventDefault();
            e.currentTarget.open = false;
            e.currentTarget.querySelector("summary")!.focus();
          }}>
          <summary>详情</summary>
          <div className="board-details-content">
            <p className="board-card-id">卡片 ID：{cardId}</p>
            <p className="media-limits">图片格式为 JPEG、PNG、WebP、GIF 和静态 SVG。每次添加合计最多 512 KiB，单张图片最多 4000 万像素。GIF 的所有帧累计也最多 4000 万像素。SVG 仅支持安全静态子集，拒绝脚本、外联和动效。</p>
            <button type="button" onClick={e => {
              anchor.current ??= readingPosition();
              remember(null);
              const details = e.currentTarget.closest("details")!;
              details.open = false;
              details.querySelector("summary")!.focus();
            }}>恢复默认宽度</button>
          </div>
        </details>
        {!narrow && <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
          anchor.current ??= readingPosition();
          changeView(view === "split" ? "board" : "split");
        }}>{view === "split" ? "仅显示写字板" : "与画布并排"}</button>}
        <button type="button" onClick={() => changeView("canvas")}>返回画布</button>
        <button aria-label="关闭正文" onClick={onClose}>关闭</button>
      </div>
      {identifyCard && <p className="board-current-card" title={documentTitle}>正在编辑：{documentTitle}</p>}
    </header>
    {saveFailure && <div className="board-save-failure">{saveFailure}</div>}
    {notice && <p className="board-notice" aria-live="polite">{notice}</p>}
    <div className="board-scroll" ref={scroll} tabIndex={-1} onScroll={() => {
      if (!visible || scroll.current!.scrollTop === restoredTop.current) return;
      restoredTop.current = scroll.current!.scrollTop;
      anchor.current = readingPosition();
      reading.interrupt();
    }}>
      <div className="board-document">
        {titleEditor ?? <h2 className="board-title" title={documentTitle}>
          {editTitle ? <button type="button" aria-label="编辑卡片标题" onClick={editTitle}>{documentTitle}</button> : documentTitle}
        </h2>}
        {children}
      </div>
    </div>
  </aside>;
}
