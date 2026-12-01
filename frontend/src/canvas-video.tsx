import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useStore, useViewport, type Node, type NodeProps } from '@xyflow/react';
import type { CanvasVideo, MetadataField } from '../../backend/src/mapping/video-contracts';
import { bilibiliOriginalPage, videoEmbedUrl, videoOriginalSite } from '../../backend/src/mapping/video-link';
import { CanvasToolButton } from './canvas-tool-button';
import { LayerMenu, type LayerMenuProps } from './layer-menu';
import { useNearbyCanvasControls } from './nearby-canvas-controls';
import { VIDEO_TITLE_HEIGHT, videoCorners, type useVideoResize } from './video-resize';
import { api } from './api';
import { youtubePlayerOrigin, youtubePlayerPath } from '../../backend/src/mapping/video-player-origin';
import { extractVideoShare, type VideoShare } from './video-share';

const unsupportedLink = '请粘贴 YouTube 或哔哩哔哩的视频直链、B 站短链，或两站的原生分享文案。';

function OriginalPageAction({ url, closeViewer, className, buttonRef }: {
  url: string; closeViewer: (() => void) | undefined; className?: string; buttonRef?: Ref<HTMLButtonElement>;
}) {
  const [popupBlocked, setPopupBlocked] = useState(false);
  if (!closeViewer) return <a href={url} className={className} target="_blank" rel="noopener noreferrer"
    onClick={event => event.stopPropagation()}>打开原页</a>;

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
    closeViewer();
  }}>打开原页</button>{popupBlocked && <small role="status">请允许打开新标签页后重试。</small>}</>;
}

export function AddVideoLink({ add, disabled, closeViewer }: {
  add: (share: VideoShare) => Promise<boolean>; disabled: boolean; closeViewer: (() => void) | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);

  const originalPage = error === unsupportedLink ? bilibiliOriginalPage(input.trim()) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || waiting) return;
    const share = extractVideoShare(input);
    if (!share) {
      setError(unsupportedLink);
      return;
    }
    setError('');
    setWaiting(true);
    try {
      if (await add(share)) dialog.current?.close();
      else setError('暂时无法添加，请完成当前操作后重试。');
    } finally {
      setWaiting(false);
    }
  }

  return <>
    <CanvasToolButton label="添加视频链接" aria-haspopup="dialog" disabled={disabled} onClick={() => {
      setInput('');
      setError('');
      dialog.current?.showModal();
    }} />
    <dialog className="card-reference-dialog" ref={dialog} aria-labelledby="add-video-title"
      onCancel={event => { if (waiting) event.preventDefault(); }}
      onKeyDown={event => event.stopPropagation()}>
      <form onSubmit={event => void submit(event)}>
        <h2 id="add-video-title">添加视频链接</h2>
        <label htmlFor="canvas-video-url">视频链接</label>
        <textarea id="canvas-video-url" autoFocus required rows={2} readOnly={waiting} value={input}
          onChange={event => { setInput(event.target.value); setError(''); }} />
        {error && <p role="alert">{originalPage ? <>请在哔哩哔哩原页观看。 <OriginalPageAction url={originalPage} closeViewer={closeViewer} /></> : error}</p>}
        <footer>
          <button type="button" disabled={waiting} onClick={() => dialog.current?.close()}>取消</button>
          <button type="submit" disabled={waiting || disabled || !input.trim()}>添加</button>
        </footer>
      </form>
    </dialog>
  </>;
}

type RequestStatus = 'running' | 'failed';
type LinkRequest = { projectId: string; versionId: string; controller: AbortController; status: RequestStatus };

export function useShortLinkRequests(projectId: string | undefined, videos: CanvasVideo[] | undefined) {
  const active = useRef(new Map<string, LinkRequest>());
  const [, redraw] = useState(0);
  useEffect(() => {
    for (const [id, request] of active.current) {
      if (request.projectId === projectId && videos?.some(v => v.id === id && v.versionId === request.versionId)) continue;
      request.controller.abort();
      active.current.delete(id);
    }
  }, [projectId, videos]);
  useEffect(() => () => { for (const request of active.current.values()) request.controller.abort(); }, []);
  function start(projectId: string, video: CanvasVideo | undefined) {
    if (video?.content.shortLink?.state !== 'pending') return;
    const { id, versionId } = video;
    active.current.get(id)?.controller.abort();
    const request: LinkRequest = { projectId, versionId, status: 'running', controller: new AbortController() };
    active.current.set(id, request);
    redraw(n => n + 1);
    void api.resolveVideo(projectId, id, versionId, request.controller.signal).catch(() => {
      if (request.controller.signal.aborted || active.current.get(id) !== request) return;
      request.status = 'failed';
      redraw(n => n + 1);
    });
  }
  function status(video: CanvasVideo) {
    const request = active.current.get(video.id);
    return request?.projectId === projectId && request?.versionId === video.versionId ? request.status : undefined;
  }
  return { start, status };
}

type MetadataRead = { projectId: string; id: string; versionId: string; controller: AbortController; pending: boolean; preview?: string; resultVersion?: string };

export function useVideoMetadata(projectId: string | undefined, videos: CanvasVideo[] | undefined) {
  const reads = useRef(new Map<string, MetadataRead>());
  const [, redraw] = useState(0);
  function start(projectId: string, video: CanvasVideo, field: MetadataField) {
    const previous = reads.current.get(video.id);
    previous?.controller.abort();
    const read: MetadataRead = { projectId, id: video.id, versionId: video.versionId, controller: new AbortController(), pending: true,
      ...(previous?.projectId === projectId && previous.resultVersion === video.versionId ? { preview: previous.preview } : {}) };
    reads.current.set(video.id, read);
    redraw(n => n + 1);
    void api.videoMetadata(projectId, video.id, video.versionId, field, read.controller.signal).then(response => {
      if (response.versionId) read.resultVersion = response.versionId;
      if (response.preview) read.preview = 'data:' + response.preview.mime + ';base64,' + response.preview.base64;
    }).catch(() => {}).finally(() => {
      if (reads.current.get(video.id) !== read) return;
      read.pending = false;
      redraw(n => n + 1);
    });
  }
  useEffect(() => {
    for (const [id, read] of reads.current) {
      if (read.projectId === projectId && videos?.some(v => v.id === id)) continue;
      read.controller.abort();
      reads.current.delete(id);
    }
    if (projectId) for (const video of videos ?? []) {
      const { contentId, metadataAttempted, site, shortLink } = video.content;
      if (contentId && !metadataAttempted && (!shortLink || shortLink.state === 'confirmed') && ['YouTube', '哔哩哔哩'].includes(site) &&
          reads.current.get(video.id)?.versionId !== video.versionId) start(projectId, video, 'missing');
    }
  }, [projectId, videos]);
  useEffect(() => () => { for (const read of reads.current.values()) read.controller.abort(); reads.current.clear(); }, []);
  function current(video: CanvasVideo) {
    const read = reads.current.get(video.id);
    return read?.projectId === projectId && (read?.versionId === video.versionId || read?.resultVersion === video.versionId) ? read : undefined;
  }
  return { start, current };
}

const reasonText = {
  'non-video': '此链接指向非视频页面', unavailable: '原链接已失效', restricted: '站点限制访问',
  timeout: '站点响应超时', destination: '短链跳转到不支持的地址', limit: '站点响应超出识别上限', unknown: '暂时无法确认视频',
};

type VideoNodeActions = {
  projectId: string;
  exporting: boolean;
  viewingId: string | undefined;
  watch: (id: string, trigger: HTMLButtonElement) => void;
  closeViewer: () => void;
  metadata: ReturnType<typeof useVideoMetadata>;
  requestStatus: (video: CanvasVideo) => RequestStatus | undefined;
  retry: (value: CanvasVideo) => void;
  choose: (id: string, extend: boolean) => void;
  remove: (id: string) => void;
  resize: ReturnType<typeof useVideoResize>;
  singleItemId: string | null;
  layer: LayerMenuProps | undefined;
  blocked: boolean;
};
type VideoData = VideoNodeActions & { value: CanvasVideo };

type CanvasAnchor = { x: number; y: number; width: number; height: number };

function InlineVideoPlayer({ site, src, originalUrl, needsSpace, anchor, close }: {
  site: string; src: string; originalUrl: string; needsSpace: boolean; anchor: CanvasAnchor; close: () => void;
}) {
  const [enlarged, setEnlarged] = useState(false);
  const [problem, setProblem] = useState<'restricted' | 'interrupted' | null>(null);
  const lastPosition = useRef<number | null>(null);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const player = useRef<HTMLIFrameElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const original = useRef<HTMLButtonElement>(null);
  let address = new URL(src);
  const youtube = site === 'YouTube';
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
  const closeButton = useRef<HTMLButtonElement>(null);
  const enlargeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { (enlargeButton.current ?? closeButton.current)?.focus({ preventScroll: true }); }, [enlarged]);
  const prompt = needsSpace && !enlarged;
  useLayoutEffect(() => {
    if (!youtube || !player.current || prompt || problem) return;
    const frame = player.current;
    // Retrying replaces only the iframe. Keep this viewing session's last
    // confirmed position until the player reports a new one or invalidates it.
    function observe(event: MessageEvent) {
      if (event.origin !== bridgeOrigin || event.source !== frame.contentWindow) return;
      const message = event.data;
      if (message?.type === 'progress' && (message.seconds === null || (Number.isSafeInteger(message.seconds) && message.seconds >= 0)))
        lastPosition.current = message.seconds;
      else if (message?.type === 'error' && typeof message.restricted === 'boolean')
        setProblem(message.restricted ? 'restricted' : 'interrupted');
    }
    window.addEventListener('message', observe);
    return () => window.removeEventListener('message', observe);
  }, [bridgeOrigin, src, youtube, prompt, problem, pane]);
  useLayoutEffect(() => {
    if (problem) (problem === 'restricted' ? original : retry).current?.focus({ preventScroll: true });
  }, [problem]);
  if (!pane) return null;
  const x = anchor.x * viewport.zoom + viewport.x, y = anchor.y * viewport.zoom + viewport.y;
  const sourceWidth = anchor.width * viewport.zoom, sourceHeight = anchor.height * viewport.zoom;
  const width = Math.min(paneWidth, Math.max(enlarged ? 356 : 180, sourceWidth));
  const height = Math.min(paneHeight, Math.max(enlarged ? 200 + VIDEO_TITLE_HEIGHT : 105, sourceHeight));
  const centerX = x + (sourceWidth - width) / 2, centerY = y + (sourceHeight - height) / 2;
  const visible = centerX < paneWidth && centerY < paneHeight && centerX + width > 0 && centerY + height > 0;
  const left = visible ? Math.max(0, Math.min(centerX, paneWidth - width)) : centerX;
  const top = visible ? Math.max(0, Math.min(centerY, paneHeight - height)) : centerY;
  const fits = paneWidth >= 200 && paneHeight >= 200 + VIDEO_TITLE_HEIGHT;
  return createPortal(<section className="canvas-video-viewer nodrag nopan nowheel" aria-label={'原地观看 ' + site}
    style={{ left, top, width, height }}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    <header>
      <span>{site}</span>
      {!prompt && !problem && <button type="button" onClick={() => setProblem('interrupted')}>播放遇到问题？</button>}
      <OriginalPageAction url={originalUrl} closeViewer={close} buttonRef={original} />
      <button type="button" ref={closeButton} onClick={close}>关闭观看</button>
    </header>
    {prompt ? <div className="canvas-video-enlarge"><span>{fits ? '当前画面太小' : '请放宽画布后观看'}</span>
      {fits && <button type="button" ref={enlargeButton} onClick={() => setEnlarged(true)}>放大观看</button>}</div>
      : problem ? <div className="canvas-video-recovery">
        {problem === 'restricted' ? <p role="status">站点禁止在工作台嵌入此视频，请打开原页观看。</p> : <>
          <p role="status">播放遇到问题。{lastPosition.current !== null ? '重试将从最近确认的中断位置 ' + lastPosition.current + ' 秒继续。'
            : shareStart > 0 ? '重试将从分享起点 ' + shareStart + ' 秒开始。' : '重试将从开头开始。'}</p>
          <button type="button" ref={retry} onClick={() => {
            setResumeAt(lastPosition.current);
            setProblem(null);
            closeButton.current?.focus({ preventScroll: true });
          }}>重试播放</button>
        </>}
      </div> : <iframe ref={player} title={site + ' 视频播放器'} src={address.href} referrerPolicy="strict-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation" allow="encrypted-media" />}
  </section>, pane);
}

export function CanvasVideoNode({ data, selected, positionAbsoluteX, positionAbsoluteY, width, height }: NodeProps<Node<VideoData>>) {
  const { originalUrl, site, shortLink } = data.value.content;
  const { coverAssetId, aspect, contentId } = data.value.content;
  const src = videoEmbedUrl(data.value.content);
  const originalPage = !src && !shortLink && videoOriginalSite(originalUrl);
  const ambiguousPlayer = !src && !!bilibiliOriginalPage(originalUrl);
  const title = ambiguousPlayer ? null : data.value.content.title;
  const watching = !!src && data.viewingId === data.value.id;
  const [needsSpace, setNeedsSpace] = useState(false);
  const read = data.metadata.current(data.value);
  const [broken, setBroken] = useState('');
  const stored = coverAssetId ? `/api/mapping/projects/${encodeURIComponent(data.projectId)}/assets/${encodeURIComponent(coverAssetId)}/content` : undefined;
  const picture = stored ?? (!data.exporting ? read?.preview : undefined);
  const showPicture = !ambiguousPlayer && picture && picture !== broken;
  const supported = !ambiguousPlayer && !!contentId && ['YouTube', '哔哩哔哩'].includes(site) && (!shortLink || shortLink.state === 'confirmed');
  const requestStatus = data.requestStatus(data.value);
  const fallback = shortLink?.state === 'original-page' ? shortLink : null;
  const [explained, setExplained] = useState(false);
  const label = site + '视频链接';
  const anchor = useRef<HTMLButtonElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const showTools = !watching && selected && data.singleItemId === data.value.item.id;
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setPortal(showTools ? anchor.current?.closest<HTMLElement>('.canvas') ?? null : null); }, [showTools]);
  const { positions, placePopup } = useNearbyCanvasControls(anchor, toolbar, undefined, showTools && !!portal);
  function openViewer() {
    const trigger = anchor.current;
    const pane = trigger?.closest<HTMLElement>('.react-flow');
    if (!trigger || !pane || !src) return;
    const bounds = trigger.getBoundingClientRect();
    setNeedsSpace(Math.min(bounds.width, pane.clientWidth) < 200 ||
      Math.min(bounds.height, pane.clientHeight) < 200 + VIDEO_TITLE_HEIGHT);
    data.choose(data.value.item.id, false);
    data.watch(data.value.id, trigger);
  }
  return <>
    <button ref={anchor} type="button" className="canvas-video-placeholder nopan" aria-pressed={selected}
      aria-label={label} aria-description={src ? '双击封面或标题，或按 Enter 原地观看' : undefined}
      disabled={data.blocked} tabIndex={watching ? -1 : undefined}
      onKeyDown={event => {
        if (src && event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) openViewer();
        }
      }}
      onDoubleClick={event => {
        event.stopPropagation();
        if (src) openViewer();
        else if (shortLink?.state === 'pending' && requestStatus === 'running') setExplained(true);
      }} onClick={event => {
        event.stopPropagation();
        data.choose(data.value.item.id, event.shiftKey);
      }} style={{ gridTemplateRows: `${VIDEO_TITLE_HEIGHT}px minmax(0, 1fr)` }}>
      <span className="canvas-video-title">
        <strong>{site}</strong>
        <span className="canvas-video-url" title={originalUrl}>{title ?? originalUrl}</span>
      </span>
      <span className="canvas-video-picture nodrag">
        {showPicture ? <>
          <img className="canvas-video-cover" src={picture} alt={title ? title + '的封面' : '视频封面'}
            onError={() => setBroken(picture)} title={stored ? '已保存封面' : '仅本次预览，离线和导出使用占位'} />
          {shortLink?.state === 'confirmed' && !data.exporting && <small className="canvas-video-watch-hint">已确认视频，双击打开观看</small>}
        </> : <>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="m10 9 5 3-5 3Z" />
          </svg>
          <small aria-live="polite">{data.exporting ? '暂无已保存封面' : shortLink?.state === 'pending' ? (requestStatus === 'failed' ? '识别未完成，请重新识别'
            : requestStatus !== 'running' ? '待识别链接，可手动识别' : explained ? '正在识别链接，确认后请再次双击观看' : '正在识别链接')
            : originalPage ? `请在${originalPage}原页观看` : fallback ? reasonText[fallback.reason] : shortLink?.state === 'confirmed' ? '已确认视频，双击打开观看' : title ? '暂无已保存封面' : '标题和封面暂未获取'}</small>
        </>}
      </span>
    </button>
    {watching && <InlineVideoPlayer key={src} site={site} src={src} originalUrl={originalUrl} needsSpace={needsSpace} close={data.closeViewer}
      anchor={{ x: positionAbsoluteX, y: positionAbsoluteY, width: width ?? data.value.item.pose.width,
        height: height ?? data.value.item.pose.height }} />}
    {(fallback || originalPage) && <OriginalPageAction className="canvas-short-original nodrag nopan" url={originalUrl} closeViewer={data.viewingId ? data.closeViewer : undefined} />}
    {showTools && Object.entries(videoCorners).map(([corner, cornerLabel]) =>
      <button type="button" key={corner} className="video-resize image-resize nodrag nopan"
        aria-label={'调整视频尺寸：' + cornerLabel} aria-disabled={data.blocked}
        onPointerDown={event => { if (!data.blocked) data.resize.start(event, data.value, corner as keyof typeof videoCorners); }}
        onPointerMove={data.resize.move} onPointerUp={data.resize.finish} onLostPointerCapture={data.resize.cancel}
        onClick={event => event.stopPropagation()}
        style={{ left: corner.endsWith('w') ? 0 : '100%', top: corner.startsWith('n') ? 0 : '100%',
          cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize' }} />)}
    {showTools && portal && createPortal(<div ref={toolbar} role="toolbar" aria-label="视频操作"
      className="canvas-group-tools card-floating nodrag nopan"
      style={{ ...positions?.toolbar, maxWidth: positions?.maxWidth, visibility: positions ? undefined : 'hidden' }}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <button type="button" disabled={data.blocked} onClick={() => data.remove(data.value.item.id)}>删除视频</button>
      {shortLink && shortLink.state !== 'confirmed' && <button type="button" disabled={data.blocked}
        onClick={() => data.retry(data.value)}>重新识别</button>}
      {supported && ([['title', '标题', title], ['cover', '封面', coverAssetId], ['aspect', '比例', aspect]] as const).map(([field, label, value]) =>
        !value && (field !== 'aspect' || site !== 'YouTube') && <button key={field} type="button" disabled={data.blocked} aria-busy={read?.pending}
          onClick={() => data.metadata.start(data.projectId, data.value, field)}>重试{label}</button>)}
      {data.layer && <LayerMenu {...data.layer} placePopup={placePopup} />}
    </div>, portal)}
  </>;
}

export function videoNodes(videos: CanvasVideo[], actions: VideoNodeActions): Node<VideoData>[] {
  return videos.map(value => {
    const { x, y, width, height } = actions.resize.preview?.itemId === value.item.id
      ? actions.resize.preview.pose : value.item.pose;
    return {
      id: value.item.id,
      type: 'canvasVideo',
      position: { x, y },
      initialWidth: width,
      initialHeight: height,
      style: { width, height, pointerEvents: actions.blocked ? 'none' : undefined },
      dragHandle: '.canvas-video-title',
      draggable: !actions.blocked,
      connectable: false,
      data: { ...actions, value },
    };
  });
}
