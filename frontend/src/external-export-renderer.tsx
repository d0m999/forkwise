import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Background, ReactFlow, ReactFlowProvider, ViewportPortal, type Node, type NodeProps } from '@xyflow/react';
import {
  EXPORT_CLAIM_PATH, EXPORT_COMPLETE_PATH, MAX_EXPORT_DIMENSION, MAX_EXPORT_PIXELS, MAX_EXPORT_PNG_BYTES,
  type RenderAssignment, type SharedExportCompletion,
} from '../../backend/src/mapping/external-export-contracts';
import { endpointBounds, sidePoint } from '../../backend/src/mapping/container-endpoints';
import type { CanvasImage } from '../../backend/src/mapping/image-contracts';
import { DEFAULT_APPEARANCE } from '../../backend/src/mapping/presentation-values';
import { VIDEO_TITLE_HEIGHT } from '../../backend/src/mapping/video-contracts';
import { MappingError, requestWorkspaceApproval, workspaceApprovalHeaders } from './api';
import { CanvasExportSizeError, renderCanvasPng, type CanvasExportVisual } from './canvas-export';
import { orderCanvas } from './canvas-order';
import { CanvasConnector } from './canvas-connector';
import { connectorControlsLayer } from './connector-targets';
import type { LabelEditor } from './connector-label';
import { CanvasShapeNode, shapeNodes } from './canvas-shape';
import { CanvasStrokeNode, strokeNodes } from './canvas-stroke';
import { CanvasTextNode, type TextData } from './canvas-text';
import { ImageSurface } from './image-surface';
import type { CardData } from './main';

const noop = () => {};
const none = () => undefined;
const reject = () => false;
const labelEditor: LabelEditor = {
  session: null, error: '', working: false, begin: noop, change: noop, boundary: noop, compose: noop, finish: noop,
  history: async () => {}, locked: true, blocked: true, move: async () => false, conflict: null, resolve: async () => false, stash: reject,
};
const shapeGeometry = {
  startTransform: reject, previewTransform: noop, finishTransform: noop, enqueueTransform: noop, pending: false, cancel: noop,
};
type Thought = (props: NodeProps<Node<CardData>>) => React.ReactNode;
type Scene = RenderAssignment['scene'];
type Completion = SharedExportCompletion['result'];
type ImageData = { image: CanvasImage; source: string };
type VideoData = { video: Scene['videos'][number]; source?: string | undefined };

function ExportImage({ data }: NodeProps<Node<ImageData>>) {
  const { image, source } = data;
  return <div className="canvas-image-object" style={{ width: '100%', height: '100%' }}>
    <ImageSurface source={source} value={image} width={image.item.pose.width} height={image.item.pose.height} />
  </div>;
}

function ExportVideo({ data }: NodeProps<Node<VideoData>>) {
  const { content } = data.video;
  return <div className="canvas-video-placeholder" style={{ gridTemplateRows: `${VIDEO_TITLE_HEIGHT}px minmax(0, 1fr)` }}>
    <span className="canvas-video-title"><strong>{content.site}</strong>
      <span className="canvas-video-url">{content.title ?? '视频'}</span>
    </span>
    <span className="canvas-video-picture">{data.source
      ? <img className="canvas-video-cover" src={data.source} alt="" />
      : <small>暂无已保存封面</small>}
    </span>
  </div>;
}

function canvasNode<Data extends Record<string, unknown>>(item: Scene['cards'][number]['item'], type: string, data: Data): Node<Data> {
  const { x, y, width, height } = item.pose;
  return { id: item.id, type, position: { x, y }, initialWidth: width, initialHeight: height, style: { width, height }, data };
}

export function SelectionExportRenderer({ thought }: { thought: Thought }) {
  const [job, setJob] = useState<RenderAssignment | null>(null);
  useEffect(() => {
    if (job || !Object.keys(workspaceApprovalHeaders()).length) return;
    const lifecycle = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const assigned = await requestWorkspaceApproval<RenderAssignment | null>(EXPORT_CLAIM_PATH, 'POST',
          undefined, lifecycle.signal);
        if (lifecycle.signal.aborted) return;
        if (assigned) { setJob(assigned); return; }
      } catch (error) {
        if (error instanceof MappingError && (error.status === 401 || error.status === 403)) return;
      }
      if (!lifecycle.signal.aborted) timer = setTimeout(poll, 1500);
    }
    void poll();
    return () => { lifecycle.abort(); clearTimeout(timer); };
  }, [job]);
  if (!job) return null;
  return <ReactFlowProvider>
    <ExportScene key={job.lease} job={job} thought={thought} finish={async (result, signal) => {
      try {
        await requestWorkspaceApproval(EXPORT_COMPLETE_PATH, 'POST',
          { projectId: job.projectId, taskId: job.taskId, lease: job.lease, result }, signal);
      } catch {
        // A lost connection releases the lease on expiry. The original request can be read again.
      } finally {
        if (!signal.aborted) setJob(null);
      }
    }} />
  </ReactFlowProvider>;
}

function ExportScene({ job, thought, finish }: {
  job: RenderAssignment; thought: Thought; finish: (result: Completion, signal: AbortSignal) => Promise<void>;
}) {
  const section = useRef<HTMLElement>(null);
  const [visual, setVisual] = useState<CanvasExportVisual | null>(null);
  const { scene } = job;
  const nodeTypes = useMemo(() => ({ thought, canvasImage: ExportImage, canvasVideo: ExportVideo,
    canvasShape: CanvasShapeNode, canvasStroke: CanvasStrokeNode, canvasText: CanvasTextNode }), [thought]);
  const nodes = useMemo(() => {
    const media = new Map(job.media.map(asset => [asset.id, `data:${asset.mime};base64,${asset.base64}`]));
    return orderCanvas([
      ...scene.cards.map(card => canvasNode<CardData>(card.item, 'thought', {
        showMenu: false, verificationAvailable: false, onChatSource: noop, onExternalCandidateSource: noop,
        tags: scene.tags ?? [], card, previewBody: card.body, editing: false, title: card.title,
        onTitle: noop, onFinish: noop, onEdit: noop, onBody: noop, onCopyReference: noop, onAI: noop, onOpenAttachment: noop,
        onRemoveAttachment: noop, onAddAttachment: noop, attachmentTargets: [], attachmentWriteBlocked: true, onCopyAttachment: noop,
        onCanvasChoice: noop, onChatContextMenu: noop, onDelete: noop, onAppearance: noop,
        appearanceValue: card.appearance ?? DEFAULT_APPEARANCE, onMeasure: noop, measurable: false, onComposition: noop,
        onMove: noop, strokeSelected: false, movingDisabled: true, historyBlocked: false, resizable: false, onResize: noop, onResizeKey: noop,
      })),
      ...(scene.texts ?? []).map(value => canvasNode<TextData>(value.item, 'canvasText', {
        value, editing: false, ending: false, measurable: false, singleSelection: false, measure: noop, change: noop, format: noop,
        finish: noop, edit: noop, copy: noop, transform: noop, compose: noop, moveDisabled: true, move: noop, focus: noop,
      })),
      ...shapeNodes(scene.shapes ?? [], [], noop, true, noop, false, noop, noop, {}, shapeGeometry, true, null, none, none),
      ...strokeNodes(scene.strokes ?? [], [], noop, noop, true, null, none, none, reject),
      ...(scene.images ?? []).map(image => canvasNode<ImageData>(image.item, 'canvasImage', { image, source: media.get(image.content.assetId)! })),
      ...scene.videos.map(video => canvasNode<VideoData>(video.item, 'canvasVideo', { video,
        source: video.content.coverAssetId ? media.get(video.content.coverAssetId) : undefined })),
    ], scene, [], { temporaryRaise: false });
  }, [job, scene]);

  useEffect(() => {
    const lifecycle = new AbortController();
    const current = () => !lifecycle.signal.aborted;
    async function render(): Promise<Completion> {
      for (let frame = 0; frame < 2; frame++)
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const root = section.current?.querySelector<HTMLElement>('.react-flow');
      if (!root) return { status: 'failed', code: 'EXPORT_RENDER_FAILED' };
      try {
        await Promise.all([...root.querySelectorAll('img')].map(image => image.decode()));
      } catch {
        return { status: 'failed', code: 'EXPORT_MEDIA_UNAVAILABLE' };
      }
      try {
        const blob = await renderCanvasPng(root, setVisual, current, {
          limits: { dimension: MAX_EXPORT_DIMENSION, pixels: MAX_EXPORT_PIXELS }, embeddedMediaOnly: true,
        });
        if (blob.size > MAX_EXPORT_PNG_BYTES) return { status: 'failed', code: 'EXPORT_SIZE_LIMIT' };
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]!);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        return { status: 'ready', base64 };
      } catch (error) {
        return { status: 'failed', code: error instanceof CanvasExportSizeError ? 'EXPORT_SIZE_LIMIT' : 'EXPORT_RENDER_FAILED' };
      }
    }
    void render().then(result => { if (current()) void finish(result, lifecycle.signal); });
    return () => lifecycle.abort();
  }, [finish]);

  return <section ref={section} className="canvas" style={{ inset: 0 }} data-exporting={visual ? 'true' : undefined}>
    <ReactFlow nodes={nodes} nodeTypes={nodeTypes} defaultViewport={{ x: 0, y: 0, zoom: 1 }}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} panOnDrag={false} zoomOnScroll={false}
      style={{ '--export-viewport-transform': visual?.transform, '--connector-controls-layer': connectorControlsLayer(nodes) } as CSSProperties}>
      <Background gap={24} size={1.5} color="var(--canvas-grid-color)" />
      <ViewportPortal>
        {scene.frames?.map(frame => <div key={frame.id} className="canvas-frame"
          style={{ left: frame.pose.x, top: frame.pose.y, width: frame.pose.width, height: frame.pose.height, backgroundColor: frame.background ?? 'transparent' }}>
          <div className="canvas-frame-header"><div className="canvas-frame-name">{frame.name}</div></div>
        </div>)}
        {scene.groups?.filter(group => group.memberItemIds.length).map(group => <div key={group.id} className="canvas-group-outline"
          style={{ left: group.bounds.x, top: group.bounds.y, width: group.bounds.width, height: group.bounds.height }} />)}
        {scene.connectors?.map(line => <CanvasConnector key={line.id} value={line} selected={false} choose={noop} drag={noop}
          focus={false} focused={noop} labelEditor={labelEditor} resolve={endpoint => {
            if (endpoint.kind === 'free') return endpoint.point;
            const box = endpointBounds(scene, endpoint);
            return box ? sidePoint(box, endpoint.side) : null;
          }} />)}
      </ViewportPortal>
    </ReactFlow>
  </section>;
}
