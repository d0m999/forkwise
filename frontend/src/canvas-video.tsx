import { useRef, useState, type FormEvent } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import type { CanvasVideo } from '../../backend/src/mapping/video-contracts';
import { parseVideoUrl } from '../../backend/src/mapping/video-link';
import { CanvasToolButton } from './canvas-tool-button';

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

type VideoData = { value: CanvasVideo; blocked: boolean; choose: () => void };

export function CanvasVideoNode({ data, selected }: NodeProps<Node<VideoData>>) {
  const { originalUrl, site } = data.value.content;
  return (
    <button type="button" className="canvas-video-placeholder nodrag nopan" aria-pressed={selected}
      aria-label={site + '视频链接'} disabled={data.blocked} onClick={event => {
        event.stopPropagation();
        data.choose();
      }}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="m10 9 5 3-5 3Z" />
      </svg>
      <strong>{site}</strong>
      <span className="canvas-video-url" title={originalUrl}>{originalUrl}</span>
      <small>标题和封面暂未获取</small>
    </button>
  );
}

export function videoNodes(videos: CanvasVideo[], choose: (id: string) => void, blocked: boolean): Node<VideoData>[] {
  return videos.map(value => {
    const { x, y, width, height } = value.item.pose;
    return {
      id: value.item.id,
      type: 'canvasVideo',
      position: { x, y },
      initialWidth: width,
      initialHeight: height,
      style: { width, height, pointerEvents: blocked ? 'none' : undefined },
      draggable: false,
      selectable: false,
      connectable: false,
      data: { value, blocked, choose: () => choose(value.item.id) },
    };
  });
}
