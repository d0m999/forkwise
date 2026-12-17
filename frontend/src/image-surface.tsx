import { useResearchText } from './research-language';
import { useEffect, useRef, type CSSProperties } from 'react';
import type { CanvasImage } from '../../backend/src/mapping/image-contracts';
import { animateBodyImage } from './animated-body-image';
type Animation = { naturalWidth: number; naturalHeight: number; preferences: Map<string, boolean>; key: string; inactive?: boolean; onExportUnauthorized?: (() => void) | undefined };
export function ImageSurface({ projectId, source, value, width, height, style, onError, animation, requestAttempt = 0 }: {
  value: CanvasImage; width: number; height: number; style?: CSSProperties; onError?: () => void;
  animation?: Animation | undefined;
} & ({ projectId: string; source?: never; requestAttempt?: number } | { projectId?: never; source: string; requestAttempt?: never })) {
  const ui = useResearchText();
  const quarter = value.item.pose.rotation, odd = quarter === 90 || quarter === 270;
  const w = odd ? height : width, h = odd ? width : height, crop = value.content.crop;
  const url = source ?? `/api/mapping/projects/${encodeURIComponent(projectId!)}` +
    `/assets/${encodeURIComponent(value.content.assetId)}/content` +
    (requestAttempt ? `?attempt=${requestAttempt}` : '');
  const canvas = useRef<HTMLCanvasElement>(null), controller = useRef<ReturnType<typeof animateBodyImage> | null>(null);
  useEffect(() => {
    if (!canvas.current || !animation) return;
    // 回调只属于发起原件读取的那次导出。进入或退出导出都不重装正在播放的动图。
    const current = animateBodyImage(canvas.current, animation.preferences, animation.key, animation.onExportUnauthorized);
    controller.current = current;
    return () => { current.close(); if (controller.current === current) controller.current = null; };
  }, [url, animation?.key, animation?.preferences]);
  useEffect(() => { controller.current?.refresh(ui); }, [animation?.inactive, ui, url, animation?.key, animation?.preferences]);
  const mediaStyle: CSSProperties = { display: 'block', position: 'absolute', maxWidth: 'none', maxHeight: 'none',
    width: w / crop.width, height: h / crop.height, left: -crop.x * w / crop.width, top: -crop.y * h / crop.height };
  return <div className="canvas-image-surface" style={{ position: 'relative', width, height, overflow: 'hidden', flex: 'none', ...style }}>
    <div style={{ position: 'absolute', left: '50%', top: '50%', width: w, height: h, overflow: 'hidden', transform: `translate(-50%, -50%) rotate(${quarter}deg)` }}>
      {animation ? <canvas ref={canvas} data-gif-url={url} aria-hidden="true" width={animation.naturalWidth} height={animation.naturalHeight} style={mediaStyle} />
        : <img src={url} alt="" aria-hidden="true" draggable={false} onError={onError} style={mediaStyle} />}
    </div>
  </div>;
}
