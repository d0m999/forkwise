import { useResearchText } from './research-language';
import { useLayoutEffect, useRef, useState, type PointerEvent, type Ref, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStore, useViewport } from '@xyflow/react';
import { youtubePlayerOrigin, youtubePlayerPath } from '../../backend/src/mapping/video-player-origin';
import { VIDEO_TITLE_HEIGHT } from './video-resize';
import { inlineVideoLayout, miniVideoLayout, videoIntersectsPane, videoToolbarHeight, type CanvasAnchor } from './canvas-video-layout';

export function OriginalPageAction({ url, closeViewer, className, buttonRef }: {
  url: string; closeViewer: (() => void) | undefined; className?: string; buttonRef?: Ref<HTMLButtonElement>;
}) {
  const ui = useResearchText();
  const [popupBlocked, setPopupBlocked] = useState(false);
  if (!closeViewer) return <a href={url} className={className} target="_blank" rel="noopener noreferrer"
    onClick={event => event.stopPropagation()}>{ui("打开原页")}</a>;

  return <><button type="button" ref={buttonRef} className={className} title={url} onClick={event => {
    event.stopPropagation();
    // Obtain a tab before ending the current session. With noopener in window.open,
    // browsers return null for both a successful handoff and a blocked popup.
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setPopupBlocked(true); return; }
    tab.opener = null;
    const destination = tab.document.createElement('a');
    destination.href = url;
    destination.referrerPolicy = 'no-referrer';
    destination.click();
    setPopupBlocked(false);
    closeViewer();
  }}>{ui("打开原页")}</button>{popupBlocked && <small role="status">{ui("请允许打开新标签页后重试。")}</small>}</>;
}

export type VideoDisplay = { base: 'inline' | 'mini'; full: boolean };
export type VideoModeAction = 'inline' | 'mini' | 'full' | 'exit-full';
export type MiniPosition = { x: number; y: number };

export function CanvasVideoPlayer({ site, src, originalUrl, anchor, aspect, title, display, changeDisplay, miniPosition, boardCoversCanvas, locate, close }: {
  site: string; src: string; originalUrl: string; anchor: CanvasAnchor; aspect: number; title: string;
  boardCoversCanvas: boolean; locate: (anchor: CanvasAnchor) => void;
  display: VideoDisplay; changeDisplay: (action: VideoModeAction) => void; miniPosition: RefObject<MiniPosition | null>; close: () => void;
}) {
  const ui = useResearchText();
  const [problem, setProblem] = useState<'restricted' | 'unavailable' | 'interrupted' | null>(null);
  const lastPosition = useRef<number | null>(null);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const player = useRef<HTMLIFrameElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const original = useRef<HTMLButtonElement>(null);
  let address = new URL(src);
  const youtube = site === 'YouTube';
  const minHeight = youtube ? 200 : 100;
  const startParam = youtube ? 'start' : 't';
  const shareStart = Number(address.searchParams.get(startParam));
  if (resumeAt !== null) address.searchParams.set(startParam, String(resumeAt));
  const bridgeOrigin = youtubePlayerOrigin(new URL(window.location.href));
  if (youtube) {
    const options = new URLSearchParams({ v: address.pathname.slice('/embed/'.length) });
    const start = address.searchParams.get('start');
    if (start !== null) options.set('start', start);
    address = new URL(youtubePlayerPath, bridgeOrigin);
    address.hash = options.toString();
  }
  const viewport = useViewport();
  const pane = useStore(state => state.domNode);
  const paneWidth = useStore(state => state.width);
  const paneHeight = useStore(state => state.height);
  const shell = useRef<HTMLElement>(null);
  const locateButton = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const enlargeButton = useRef<HTMLButtonElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const miniButton = useRef<HTMLButtonElement>(null);
  const [started, setStarted] = useState(false);
  const [enlargedAt, setEnlargedAt] = useState<number | null>(null);
  const [position, setPosition] = useState<MiniPosition | null>(() => miniPosition.current);
  const [inset, setInset] = useState(0);
  const [toolTop, setToolTop] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ pointer: number; dx: number; dy: number } | null>(null);
  function moveMini(event: PointerEvent<HTMLButtonElement>) {
    if (drag?.pointer === event.pointerId) setPosition({ x: event.clientX - drag.dx, y: event.clientY - drag.dy });
  }
  const previousMode = useRef<string | null>(null);
  const mode = display.full ? 'full' : display.base;
  useLayoutEffect(() => {
    const layer = shell.current?.parentElement;
    if (!pane || !layer) return;
    const tools = mode !== 'mini' || boardCoversCanvas ? [] : [...pane.closest('.canvas')!.querySelectorAll<HTMLElement>('.canvas-tool-dock, .canvas-quick-tools, .canvas-zoom-tools')];
    const measure = () => {
      const top = layer.getBoundingClientRect().top;
      setInset(top - pane.getBoundingClientRect().top);
      setToolTop(Math.min(layer.clientHeight, ...tools.filter(el => el.offsetWidth).map(el => el.getBoundingClientRect().top - top)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [pane, layer, ...tools]) observer.observe(element);
    return () => observer.disconnect();
  }, [pane, mode, paneWidth, paneHeight, boardCoversCanvas]);

  // 源视频按完整画布判定是否离屏，播放器的坐标和可用高度则从浮岛下方算起。
  const size = { width: paneWidth, height: Math.max(0, paneHeight - inset) };
  const inline = inlineVideoLayout(size, anchor, { ...viewport, y: viewport.y - inset }, aspect, minHeight, enlargedAt, !!problem);
  const { left, top, width, height, header, small } = mode === 'mini'
    ? miniVideoLayout(size, toolTop ?? paneHeight, aspect, minHeight, position)
    : mode === 'full' ? { ...inline, header: videoToolbarHeight(window.innerWidth),
        small: window.innerWidth < 200 || window.innerHeight - videoToolbarHeight(window.innerWidth) < minHeight }
    : { ...inline, top: Math.max(0, inline.top), left: Math.max(0, Math.min(size.width - inline.width, inline.left)) };
  const sourceLeft = viewport.x + anchor.x * viewport.zoom;
  const sourceTop = viewport.y + anchor.y * viewport.zoom;
  const docked = mode === 'inline' && (boardCoversCanvas || !videoIntersectsPane(
    new DOMRect(sourceLeft, sourceTop, anchor.width * viewport.zoom, anchor.height * viewport.zoom), new DOMRect(0, 0, paneWidth, paneHeight)));
  useLayoutEffect(() => {
    if (docked && shell.current?.contains(document.activeElement)) locateButton.current?.focus({ preventScroll: true });
  }, [docked]);
  function returnToVideo() {
    returning.current = true;
    locate(anchor);
    if (mode === 'mini') changeDisplay('inline');
  }
  useLayoutEffect(() => {
    if (returning.current && !docked && mode === 'inline') {
      returning.current = false;
      (enlargeButton.current ?? closeButton.current)?.focus({ preventScroll: true });
    }
  }, [docked, mode]);
  useLayoutEffect(() => {
    if (mode === 'mini' && toolTop !== null) {
      miniPosition.current = { x: left, y: top };
      if (position?.x !== left || position.y !== top) setPosition(miniPosition.current);
    }
  }, [mode, toolTop, left, top, miniPosition, position]);
  useLayoutEffect(() => { if (pane && !small) setStarted(true); }, [pane, small]);
  useLayoutEffect(() => {
    const el = shell.current;
    if (!el || mode !== 'full') return;
    // Keep the iframe in its original DOM tree. The top layer covers the entire
    // workbench, while inert siblings keep keyboard navigation inside the viewer.
    el.popover = 'manual';
    el.showPopover();
    const background: HTMLElement[] = [];
    for (let branch: HTMLElement = el; branch.parentElement && branch !== document.body; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling !== branch && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    return () => {
      for (const sibling of background) sibling.inert = false;
      el.hidePopover();
      el.removeAttribute('popover');
    };
  }, [mode, pane]);
  useLayoutEffect(() => {
    if (mode !== 'mini') setDrag(null);
    const target = docked ? locateButton : mode === 'full' || previousMode.current === 'full' ? fullButton
      : mode === 'mini' ? miniButton : enlargeButton.current ? enlargeButton : closeButton;
    previousMode.current = mode;
    target.current?.focus({ preventScroll: true });
  }, [mode, enlargedAt, pane]);
  useLayoutEffect(() => {
    if (small && document.activeElement === player.current) (enlargeButton.current ?? fullButton.current)?.focus({ preventScroll: true });
  }, [small]);
  useLayoutEffect(() => {
    if (!youtube || !player.current || !started || problem) return;
    const frame = player.current;
    // Retrying replaces only the iframe. Keep this viewing session's last
    // confirmed position until the player reports a new one or invalidates it.
    function observe(event: MessageEvent) {
      if (event.origin !== bridgeOrigin || event.source !== frame.contentWindow) return;
      const message = event.data;
      if (message?.type === 'progress' && (message.seconds === null || (Number.isSafeInteger(message.seconds) && message.seconds >= 0)))
        lastPosition.current = message.seconds;
      else if (message?.type === 'error' && typeof message.code === 'number') {
        if (message.code === 100) setProblem('unavailable');
        else if (message.code === 101 || message.code === 150) setProblem('restricted');
        else setProblem('interrupted');
      }
    }
    window.addEventListener('message', observe);
    return () => window.removeEventListener('message', observe);
  }, [bridgeOrigin, src, youtube, started, problem, pane]);
  useLayoutEffect(() => {
    if (problem) (problem === 'interrupted' ? retry : original).current?.focus({ preventScroll: true });
  }, [problem]);
  const host = pane?.closest<HTMLElement>('.workspace-main');
  if (!host) return null;
  const name = mode === 'mini' ? '小窗观看' : mode === 'full' ? '全屏观看' : '原地观看';
  const back = display.base === 'mini' ? '返回小窗' : '返回画布';
  return createPortal(<div className="canvas-video-layer" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    {docked && <nav className="canvas-video-dock" aria-label={ui("视野外视频控制")}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3Z" />
      </svg>
      <span>{boardCoversCanvas ? ui("视频在画布中") : ui("视频在视野外")}</span>
      <button type="button" ref={locateButton} onClick={returnToVideo}>{ui("定位视频")}</button>
      <button type="button" aria-label={ui("小窗观看")} onClick={() => changeDisplay('mini')}>{ui("小窗")}</button>
      <button type="button" aria-label={ui("关闭观看")} onClick={close}>{ui("关闭")}</button>
    </nav>}
    <section ref={shell} inert={docked} data-offscreen={docked || undefined} className="canvas-video-viewer nodrag nopan nowheel" data-mode={mode} data-dragging={!!drag || undefined}
    onBlurCapture={event => {
      if (docked && !event.relatedTarget) locateButton.current?.focus({ preventScroll: true });
    }}
    role={display.full ? 'dialog' : 'region'} tabIndex={display.full ? -1 : undefined} aria-modal={display.full || undefined} aria-label={ui(name) + ' ' + ui(site)}
    style={{ ...(display.full ? {} : { left, top, width, height }), gridTemplateRows: header + 'px minmax(0, 1fr)' + (mode === 'mini' ? ' ' + VIDEO_TITLE_HEIGHT + 'px' : '') }}>
    {display.full && <span className="canvas-video-focus-guard" tabIndex={0} aria-hidden="true"
      onFocus={() => (retry.current ?? closeButton.current)?.focus({ preventScroll: true })} />}
    <header data-compact={header > VIDEO_TITLE_HEIGHT || undefined}>
      <div>
        {!display.full && <button type="button" ref={miniButton} aria-label={mode === 'mini' ? ui("回到画布") : ui("小窗观看")}
          onClick={() => mode === 'mini' ? returnToVideo() : changeDisplay('mini')}>{mode === 'mini' ? ui("回到画布") : ui("小窗")}</button>}
        <button type="button" ref={fullButton} aria-label={display.full ? ui(back) : ui("全屏观看")}
          onClick={() => changeDisplay(display.full ? 'exit-full' : 'full')}>{display.full ? ui(back) : ui("全屏")}</button>
      </div>
      <div>
        {!small && !problem && <button type="button" onClick={() => setProblem('interrupted')}>{ui("播放遇到问题？")}</button>}
        <OriginalPageAction url={originalUrl} closeViewer={close} buttonRef={original} />
        <button type="button" ref={closeButton} aria-label={ui("关闭观看")} onClick={close}>{ui("关闭")}</button>
      </div>
    </header>
    <div className="canvas-video-screen">
      {started && !problem && <iframe ref={player} title={ui(site) + ' ' + ui("视频播放器")} src={address.href} referrerPolicy="strict-origin"
        inert={small} tabIndex={small ? -1 : undefined} style={small ? { visibility: 'hidden' } : undefined}
        sandbox="allow-scripts allow-same-origin allow-presentation" allow="encrypted-media" />}
      {problem ? <div className="canvas-video-recovery">
        {problem !== 'interrupted' ? <p role="status">{problem === 'unavailable'
          ? ui("YouTube 提示此视频不可用，可打开原页查看详情。")
          : ui("站点禁止在工作台嵌入此视频，请打开原页观看。")}</p> : <>
          <p role="status">{ui("播放遇到问题。")}{lastPosition.current !== null ? ui("重试将从最近确认的中断位置") + lastPosition.current + ui("秒继续。")
            : shareStart > 0 ? ui("重试将从分享起点") + shareStart + ui("秒开始。") : ui("重试将从开头开始。")}</p>
          <button type="button" ref={retry} onClick={() => {
            setResumeAt(lastPosition.current);
            setProblem(null);
            closeButton.current?.focus({ preventScroll: true });
          }}>{ui("重试播放")}</button>
        </>}
      </div> : small && <div className="canvas-video-enlarge">
        <span>{display.full ? ui("请放宽窗口后观看") : ui("放大视频，或全屏观看")}</span>
        {mode === 'inline' && inline.canEnlarge && <button type="button" ref={enlargeButton} onClick={() => setEnlargedAt(viewport.zoom)}>{ui("放大观看")}</button>}
      </div>}
    </div>
    {mode === 'mini' && <button type="button" className="canvas-video-mini-title" aria-label={ui("小窗标题，拖动或使用方向键移动")}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ pointer: event.pointerId, dx: event.clientX - left, dy: event.clientY - top });
      }}
      onPointerMove={moveMini} onPointerUp={moveMini} onLostPointerCapture={() => setDrag(null)}
      onKeyDown={event => {
        const step = event.shiftKey ? 2 : 16;
        const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        const move = delta[event.key];
        if (!move) return;
        event.preventDefault(); event.stopPropagation();
        setPosition({ x: left + move[0], y: top + move[1] });
      }}>{ui(site)} · {title}</button>}
    {display.full && <span className="canvas-video-focus-guard" tabIndex={0} aria-hidden="true"
      onFocus={() => fullButton.current?.focus({ preventScroll: true })} />}
  </section></div>, host);
}
