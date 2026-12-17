import { useResearchText } from './research-language';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import type { CanvasImage } from '../../backend/src/mapping/image-contracts';
import { api, isWorkspaceUnauthorized, MappingError, missingImageSizeMessage } from './api';
import { imageHandles, useImageResize } from './image-resize';
import type { ImageGeometry } from './image-geometry';
import { ImageSurface } from './image-surface';
import { ImageActions } from './image-actions';
import { ImageCrop } from './image-crop';
import { CanvasImageViewer } from './canvas-image-viewer';
import type { ImageAsset } from '../../backend/src/mapping/media';
import { GifToggle } from './gif-toggle';
import type { LayerMenuProps } from './layer-menu';

export type ImageNodeGeometry = Pick<ImageGeometry, "poses" | "cropping" | "pending" | "start" | "finish" | "preview" | "adjust" | "operate" | "beginCrop" | "finishCrop" | "cancel">;
type ImageData = { onExportUnauthorized?: () => void; value: CanvasImage; exporting: boolean; projectId: string; choose: (extend: boolean) => void; move: (dx: number, dy: number) => void; blocked: boolean; resizable: boolean; geometry: ImageNodeGeometry;
  annotation?: ReactNode; removeFromGroup?: (() => void) | undefined; layer?: LayerMenuProps | undefined };
export function CanvasImageNode(props: NodeProps<Node<ImageData>>) {
  return <CanvasImageContent key={JSON.stringify([props.data.projectId, props.data.value.content.assetId])} {...props} />;
}
function CanvasImageContent({ data, selected }: NodeProps<Node<ImageData>>) {
  const ui = useResearchText();
  const anchor = useRef<HTMLDivElement>(null);
  const resize = useImageResize(data.value, anchor, data.geometry, data.blocked || data.geometry.pending);
  const [requested, setRequested] = useState(false);
  useLayoutEffect(() => {
    if (requested) return;
    if (data.exporting || selected) { setRequested(true); return; }
    const surface = anchor.current;
    if (!surface) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); setRequested(true); }
    }, { root: surface.closest('.react-flow'), rootMargin: '256px' });
    observer.observe(surface);
    return () => observer.disconnect();
  }, [requested, data.exporting, selected]);
  const [asset, setAsset] = useState<ImageAsset | null>(null), [assetError, setAssetError] = useState<string | null>(null), [viewer, setViewer] = useState<CanvasImage | null>(null);
  const [metadataAttempt, setMetadataAttempt] = useState(0), [contentAttempt, setContentAttempt] = useState(0);
  const [contentFailed, setContentFailed] = useState(false);
  // A new export can retry failed reads or replace reads that outlasted the previous export.
  useLayoutEffect(() => {
    if (!data.exporting) return;
    if (requested && !asset) { setAssetError(null); setMetadataAttempt(attempt => attempt + 1); }
    const image = anchor.current?.querySelector('img');
    const gifNeedsRetry = anchor.current?.querySelector('[data-gif-frame="error"], [data-gif-frame="pending"]');
    if (contentFailed || (image && !image.complete) || gifNeedsRetry) {
      setContentFailed(false);
      setContentAttempt(attempt => attempt + 1);
    }
  }, [data.exporting]);
  const [playbackPreferences] = useState(() => new Map<string, boolean>()), wasViewing = useRef(false);
  useLayoutEffect(() => {
    if (!viewer && wasViewing.current) anchor.current?.focus({ preventScroll: true });
    wasViewing.current = !!viewer;
  }, [viewer]);
  useEffect(() => {
    if (!requested) return;
    const request = new AbortController();
    void api.imageAsset(data.projectId, data.value.content.assetId, request.signal).then(asset => {
      if (!request.signal.aborted) { setAsset(asset); setAssetError(null); }
    }).catch((error: unknown) => {
      if (request.signal.aborted) return;
      if (isWorkspaceUnauthorized(error)) data.onExportUnauthorized?.();
      setAsset(null);
      setAssetError(error instanceof MappingError && error.code === 'MEDIA_NOT_PERSISTED'
        ? '图片原件缺失'
        : error instanceof MappingError && error.code === 'ASSET_CORRUPT'
          ? '图片原件字节损坏'
          : missingImageSizeMessage(error) ?? '图片原件读取失败');
    });
    return () => request.abort();
  }, [requested, data.projectId, data.value.content.assetId, metadataAttempt]);
  const cropping = data.geometry.cropping?.projectId === data.projectId && data.geometry.cropping.value.id === data.value.id ? data.geometry.cropping : null;
  const wasCropping = useRef(false);
  useLayoutEffect(() => {
    if (!cropping && wasCropping.current) anchor.current?.focus({ preventScroll: true });
    wasCropping.current = !!cropping;
  }, [cropping]);
  function view() { if (!data.blocked && !data.geometry.pending && asset) setViewer(structuredClone(data.value)); }
  return <><div data-gif-scope="" inert={viewer || cropping ? true : undefined} style={{ position: 'relative', width: '100%', height: '100%', visibility: cropping ? 'hidden' : undefined }}>
  <div ref={anchor} data-canvas-image={assetError || contentFailed ? "error" : !asset ? "pending" : asset.mime === "image/gif" ? "gif" : "image"} role="img" aria-label={asset?.name ?? ui("独立图片")} aria-disabled={data.blocked || data.geometry.pending} className="canvas-image-object nopan" tabIndex={data.blocked ? -1 : 0}
    onFocus={() => setRequested(true)}
    onClick={event => { event.stopPropagation(); if (!data.blocked) { event.currentTarget.focus({ preventScroll: true }); data.choose(event.shiftKey); } }}
    onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); view(); }}
    onKeyDown={event => {
      if (data.blocked || data.geometry.pending || event.nativeEvent.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); data.choose(event.shiftKey); }
      const delta = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
      if (selected && delta) { event.preventDefault(); event.stopPropagation(); data.move(delta[0]!, delta[1]!); }
      if (selected && data.resizable && event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); data.geometry.operate(data.value, 'delete'); }
    }}
    style={{ width: '100%', height: '100%', outline: selected ? 'var(--body-focus-outline-width) solid var(--canvas-selection-color)' : undefined, outlineOffset: 'var(--image-selection-offset)' }}>
    {asset && <ImageSurface key={contentAttempt} requestAttempt={contentAttempt} onError={() => setContentFailed(true)} projectId={data.projectId} value={data.value} width={data.value.item.pose.width} height={data.value.item.pose.height}
      animation={asset.mime === 'image/gif' ? { naturalWidth: asset.width, naturalHeight: asset.height, preferences: playbackPreferences, key: data.value.id,
        onExportUnauthorized: data.onExportUnauthorized, inactive: !!viewer || !!cropping } : undefined} />}
  </div>{(assetError || contentFailed) && <p role="alert">{ui(assetError ?? "图片原件加载失败")}</p>}{asset?.mime === 'image/gif' && <GifToggle className="canvas-gif-control nodrag nopan" />}</div>
  {selected && data.resizable && !cropping && Object.entries(imageHandles).map(([handle, label]) => <button key={handle}
    className="image-resize nodrag nopan" aria-label={ui("调整图片尺寸：") + ui(label)} aria-disabled={data.blocked || data.geometry.pending}
    onPointerDown={event => resize.begin(event, handle as keyof typeof imageHandles)} onKeyDown={event => resize.key(event, handle as keyof typeof imageHandles)}
    onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    style={{ position: 'absolute', left: handle.includes('w') ? 0 : handle.includes('e') ? '100%' : '50%', top: handle.includes('n') ? 0 : handle.includes('s') ? '100%' : '50%',
      transform: 'translate(-50%, -50%)', width: 'var(--image-handle-size)', height: 'var(--image-handle-size)', padding: 0, zIndex: 10, background: 'var(--card-color-ffffff)', border: 'var(--text-tool-stroke) solid var(--canvas-selection-color)',
      cursor: handle.length === 1 ? handle === 'n' || handle === 's' ? 'ns-resize' : 'ew-resize' : handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize' }} />)}
    {selected && data.resizable && !cropping && <ImageActions anchor={anchor} pose={data.value.item.pose} blocked={data.blocked || data.geometry.pending || !!viewer} view={view} crop={() => { if (asset) data.geometry.beginCrop(data.value); }}
      restore={data.value.content.crop.x !== 0 || data.value.content.crop.y !== 0 || data.value.content.crop.width !== 1 || data.value.content.crop.height !== 1 ? () => data.geometry.operate(data.value, 'restore') : undefined}
      rotate={direction => data.geometry.operate(data.value, direction)} remove={() => data.geometry.operate(data.value, 'delete')} removeFromGroup={data.removeFromGroup} layer={data.layer} annotation={data.annotation} />}
    {cropping && asset && <ImageCrop key={cropping.value.versionId} projectId={cropping.projectId} value={cropping.value} asset={asset} playbackPreferences={playbackPreferences} blocked={data.geometry.pending} complete={data.geometry.finishCrop} cancel={data.geometry.cancel} />}
    {viewer && asset && <CanvasImageViewer projectId={data.projectId} value={viewer} asset={asset} playbackPreferences={playbackPreferences} onClose={() => setViewer(null)} />}</>;
}
export function imageNodes(images: CanvasImage[], projectId: string, selection: string[], choose: (id: string, extend: boolean) => void, blocked: boolean, geometry: ImageNodeGeometry, move: (value: CanvasImage, dx: number, dy: number) => void, singleItemId: string | null, memberAction: (itemId: string) => (() => void) | undefined, annotationAction: (itemId: string) => ReactNode, layer?: LayerMenuProps | undefined, exporting = false): Node<ImageData>[] {
  return images.map(saved => { const original = geometry.cropping?.projectId === projectId && geometry.cropping.value.id === saved.id ? geometry.cropping.value : saved; const value = { ...original, item: { ...original.item, pose: geometry.poses[original.item.id] ?? original.item.pose } }; return ({ id: value.item.id, type: 'canvasImage', position: value.item.pose,
    initialWidth: value.item.pose.width, initialHeight: value.item.pose.height,
    style: { width: value.item.pose.width, height: value.item.pose.height }, draggable: !blocked && !geometry.pending && !geometry.cropping,
    selected: selection.includes(value.item.id), data: { value, projectId, exporting, choose: extend => choose(value.item.id, extend), move: (dx, dy) => move(value, dx, dy), blocked, resizable: singleItemId === value.item.id, geometry, removeFromGroup: memberAction(value.item.id), annotation: annotationAction(value.item.id), layer } }); });
}
