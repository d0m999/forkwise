import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { DesktopBridge, ServiceStatus } from "./bridge";
import { Columns2, LayoutGrid, NotebookPen, SquareTerminal } from "lucide-react";
import { Draft } from "./draft";
import { mountEditors } from "./editors";
import "@toeverything/theme/style.css";
import "./renderer.css";

declare global {
  interface Window { forkwise: DesktopBridge }
}

const message = {
  starting: "正在连接本机服务…",
  ready: "本机服务已连接",
  offline: "本机服务已断开",
  unavailable: "无法打开工作台，请检查目录权限或关闭其他实例后重试",
};

function ServicePanel() {
  const [status, setStatus] = useState<ServiceStatus>("starting");
  useEffect(() => {
    if (status === "offline" || status === "unavailable") return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      const next = await window.forkwise.getServiceStatus().catch(() => "offline" as const);
      if (cancelled) return;
      setStatus(next);
      timer = window.setTimeout(refresh, 1500);
    }
    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status]);

  return (
    <div className="service">
      <p role="status" data-state={status}>{message[status]}</p>
      {(status === "offline" || status === "unavailable") && <button onClick={async () => {
        setStatus(await window.forkwise.retryService().catch(() => "offline" as const));
      }}>重新连接</button>}
    </div>
  );
}

function Workbench() {
  const canvas = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [primary, setPrimary] = useState<"canvas" | "page">("canvas");
  const [together, setTogether] = useState(false);
  const [chat, setChat] = useState(false);
  const [chatActive, setChatActive] = useState(false);
  const [width, setWidth] = useState(window.innerWidth);

  useEffect(() => mountEditors(canvas.current!, page.current!), []);
  useEffect(() => {
    const measure = () => setWidth(window.innerWidth);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // 沿用 workbench-layout 的退让阈值。缩窗只改变可见区域，不重写并排意图。
  const split = together && width >= 960;
  const chatVisible = chat && (width >= 800 || chatActive);
  const mainVisible = !chatVisible || width >= 800;
  const showCanvas = mainVisible && (split || primary === "canvas");
  const showPage = mainVisible && (split || primary === "page");
  const select = (pane: "canvas" | "page") => {
    setPrimary(pane);
    setChatActive(false);
  };

  function openPage() {
    select("page");
    requestAnimationFrame(() => {
      const root = page.current?.querySelector("affine-page-root");
      root?.focus();
      root?.focusFirstParagraph();
    });
  }

  return <>
    <header className="topbar">
      <span className="brand">见岔</span>
      <nav aria-label="工作区">
        <button aria-pressed={showCanvas && !split} onClick={() => { setTogether(false); select("canvas"); }}><LayoutGrid />画布</button>
        <button aria-pressed={showPage && !split} onClick={() => { setTogether(false); openPage(); }}><NotebookPen />写字板</button>
        <button aria-pressed={split} onClick={() => { setTogether(true); openPage(); }}>
          <Columns2 />并排
        </button>
      </nav>
      <button className="codex-toggle" aria-pressed={chatVisible} onClick={() => {
        setChat(!chatVisible);
        setChatActive(!chatVisible);
      }}><SquareTerminal />Codex</button>
    </header>
    <div className="panes" data-split={split}
      onDragOverCapture={event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDropCapture={event => {
        if (event.dataTransfer.files.length) { event.preventDefault(); event.stopPropagation(); }
      }}
      onPasteCapture={event => {
        if (event.clipboardData.files.length) { event.preventDefault(); event.stopPropagation(); }
      }}>
      <div ref={canvas} className="canvas" aria-label="画布" hidden={!showCanvas}
        onPointerDownCapture={() => select("canvas")}
        onDoubleClickCapture={event => {
          if ((event.target as HTMLElement).closest("fw-reference-card")) openPage();
        }}/>
      <section className="paper" aria-label="写字板" hidden={!showPage} onPointerDownCapture={() => select("page")}>
        <h1>未命名卡片</h1>
        <div className="affine-page-viewport" ref={page} />
      </section>
      <aside className="codex" aria-label="Codex" hidden={!chatVisible} onPointerDownCapture={() => setChatActive(true)}>
        <Draft />
      </aside>
    </div>
    <footer className="statusbar">
      <span>临时工作台 · 关闭窗口后内容将丢失</span>
      <ServicePanel />
    </footer>
  </>;
}

createRoot(document.querySelector("main")!).render(<Workbench />);
