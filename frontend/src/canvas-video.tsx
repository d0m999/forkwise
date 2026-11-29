import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Node, NodeProps } from '@xyflow/react';
import type { CanvasVideo } from '../../backend/src/mapping/video-contracts';
import { parseVideoUrl } from '../../backend/src/mapping/video-link';
import { CanvasToolButton } from './canvas-tool-button';
import { LayerMenu, type LayerMenuProps } from './layer-menu';
import { useNearbyCanvasControls } from './nearby-canvas-controls';
import { VIDEO_TITLE_HEIGHT, videoCorners, type useVideoResize } from './video-resize';

export function AddVideoLink({ add, disabled }: { add: (url: string) => Promise<boolean>; disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || waiting) return;
    const url = input.trim();
    if (!parseVideoUrl(url)) {
      setError('请输入一个有效的 HTTP(S) 视频链接。');
      return;
    }
    setError('');
    setWaiting(true);
    try {
      if (await add(url)) dialog.current?.close();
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
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={waiting} onClick={() => dialog.current?.close()}>取消</button>
          <button type="submit" disabled={waiting || disabled || !input.trim()}>添加</button>
        </footer>
      </form>
    </dialog>
  </>;
}

type VideoNodeActions = {
  choose: (id: string, extend: boolean) => void;
  remove: (id: string) => void;
  resize: ReturnType<typeof useVideoResize>;
  singleItemId: string | null;
  layer: LayerMenuProps | undefined;
  blocked: boolean;
};
type VideoData = VideoNodeActions & { value: CanvasVideo };

export function CanvasVideoNode({ data, selected }: NodeProps<Node<VideoData>>) {
  const { originalUrl, site } = data.value.content;
  const anchor = useRef<HTMLButtonElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const showTools = selected && data.singleItemId === data.value.item.id;
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setPortal(showTools ? anchor.current?.closest<HTMLElement>('.canvas') ?? null : null); }, [showTools]);
  const { positions, placePopup } = useNearbyCanvasControls(anchor, toolbar, undefined, showTools && !!portal);
  return <>
    <button ref={anchor} type="button" className="canvas-video-placeholder nopan" aria-pressed={selected}
      aria-label={site + '视频链接'} disabled={data.blocked} onClick={event => {
        event.stopPropagation();
        data.choose(data.value.item.id, event.shiftKey);
      }} style={{ gridTemplateRows: `${VIDEO_TITLE_HEIGHT}px minmax(0, 1fr)` }}>
      <span className="canvas-video-title">
        <strong>{site}</strong>
        <span className="canvas-video-url" title={originalUrl}>{originalUrl}</span>
      </span>
      <span className="canvas-video-picture nodrag">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m10 9 5 3-5 3Z" />
        </svg>
        <small>标题和封面暂未获取</small>
      </span>
    </button>
    {showTools && data.value.item.pose.height > VIDEO_TITLE_HEIGHT && Object.entries(videoCorners).map(([corner, label]) =>
      <button type="button" key={corner} className="video-resize image-resize nodrag nopan"
        aria-label={'调整视频尺寸：' + label} aria-disabled={data.blocked}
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
