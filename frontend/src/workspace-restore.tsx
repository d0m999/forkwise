import { WorkspaceActivation } from './workspace-activation';
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Background, Controls, ReactFlow, ReactFlowProvider, ViewportPortal, type Node, type NodeProps } from '@xyflow/react';
import type { Card, MediaAsset, ProjectHistory, ProjectState } from '../../backend/src/mapping/contracts';
import { bodyText } from '../../backend/src/mapping/body-text';
import { endpointBounds, sidePoint } from '../../backend/src/mapping/container-endpoints';
import { validImage } from '../../backend/src/mapping/media-blocks';
import { MappingError } from './api';
import { CanvasConnector } from './canvas-connector';
import { orderCanvas } from './canvas-order';
import { CanvasShapeNode, shapeNodes } from './canvas-shape';
import { CanvasStrokeNode, strokeNodes } from './canvas-stroke';
import type { LabelEditor } from './connector-label';
import { ImageSurface } from './image-surface';
import { downloadBlob } from './download';
import { workspaceError } from './workspace-error';
import { WorkspaceLanguage } from './workspace-language';
import { WorkspaceRetrieve } from './workspace-restore-retrieve';
import type { BackupProps, BackupPreview } from './workspace-backup';
import './workspace-restore.css';

type Snapshot = ProjectState & { history: ProjectHistory; media: MediaAsset[] };
export type ReviewProps = Pick<BackupProps, 'blocked' | 'onRetrieved' | 'onUnauthorized' | 'reviewing'> & {
  createdAt: string;
  projects: BackupPreview['projects'];
  request: (path: string, signal: AbortSignal, body?: object) => Promise<Response>;
  close: () => void;
};

const historyNames = new Map<string, [string, string]>([
  ['thought.create', ['新建卡片', 'Created card']], ['thought.delete', ['删除卡片', 'Deleted card']],
  ['thought.title', ['修改标题', 'Changed title']], ['body.edit', ['编辑正文', 'Edited body']],
  ['card.attachment.add', ['添加附件', 'Added attachment']], ['card.attachment.remove', ['移除附件', 'Removed attachment']],
  ['pose.move', ['移动卡片', 'Moved card']], ['pose.batch', ['批量移动', 'Moved objects']],
]);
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
const nodeTypes = {
  review: ({ data }: NodeProps<Node<{ content: ReactNode }>>) => data.content,
  canvasShape: CanvasShapeNode,
  canvasStroke: CanvasStrokeNode,
};

function ReviewCanvas({ scene, select, en }: { scene: Snapshot; select: (card: Card) => void; en: boolean }) {
  const nodes = useMemo(() => {
    const media = new Map(scene.media.map(asset => [asset.id, `data:${asset.mime};base64,${asset.base64}`]));
    function node(item: Card['item'], content: ReactNode): Node {
      const { x, y, width, height } = item.pose;
      return { id: item.id, type: 'review', position: { x, y }, initialWidth: width, initialHeight: height,
        style: { width, height }, data: { content } };
    }
    return orderCanvas([
      ...scene.cards.map(card => node(card.item, <button type="button" className="review-card nopan"
        aria-label={card.title || (en ? 'Untitled card' : '未命名卡片')} onClick={() => select(card)}>
        <strong>{card.title || (en ? 'Untitled card' : '未命名卡片')}</strong>
        <span>{bodyText(card.body).slice(0, 240)}</span>
      </button>)),
      ...(scene.texts ?? []).map(text => node(text.item, <span style={{ whiteSpace: 'pre-wrap' }}>
        {text.content.runs.map(run => run.text).join('')}</span>)),
      ...shapeNodes(scene.shapes ?? [], [], noop, true, noop, false, noop, noop, {}, shapeGeometry, true, null, none, none),
      ...strokeNodes(scene.strokes ?? [], [], noop, noop, true, null, none, none, reject),
      ...(scene.images ?? []).map(image => node(image.item, media.has(image.content.assetId) &&
        <ImageSurface value={image} source={media.get(image.content.assetId)!} width={image.item.pose.width} height={image.item.pose.height} />)),
      ...(scene.videos ?? []).map(video => node(video.item, <span>{video.content.site} · {video.content.title}</span>)),
    ], scene, [], { temporaryRaise: false });
  }, [scene, select, en]);

  return <div className="review-canvas" aria-label={en ? 'Copy canvas' : '副本画布'}>
    <ReactFlowProvider>
      <ReactFlow nodes={nodes} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1 }}
        ariaLabelConfig={en ? {} : { 'controls.ariaLabel': '画布视野', 'controls.zoomIn.ariaLabel': '放大',
          'controls.zoomOut.ariaLabel': '缩小', 'controls.fitView.ariaLabel': '适应画布' }}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false}
        deleteKeyCode={null} selectionKeyCode={null} panActivationKeyCode={null} disableKeyboardA11y>
        <Background gap={24} size={1.5} color="var(--canvas-grid-color)" />
        <Controls showInteractive={false} />
        <ViewportPortal>
          <div inert>
            {scene.frames?.map(frame => <div key={frame.id} className="canvas-frame"
              style={{ left: frame.pose.x, top: frame.pose.y, width: frame.pose.width, height: frame.pose.height,
                backgroundColor: frame.background ?? 'transparent' }}>{frame.name}</div>)}
            {scene.connectors?.map(line => <CanvasConnector key={line.id} value={line} selected={false} choose={noop} drag={noop}
              focus={false} focused={noop} labelEditor={labelEditor} resolve={endpoint => {
                if (endpoint.kind === 'free') return endpoint.point;
                const box = endpointBounds(scene, endpoint);
                return box ? sidePoint(box, endpoint.side) : null;
              }} />)}
          </div>
        </ViewportPortal>
      </ReactFlow>
    </ReactFlowProvider>
  </div>;
}

export function WorkspaceRestore({ blocked, projects, createdAt, request, reviewing, close, onUnauthorized, onRetrieved }: ReviewProps) {
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(projects[0]?.id);
  const [scene, setScene] = useState<Snapshot>();
  const [activating, setActivating] = useState(false);
  const [retrieving, setRetrieving] = useState(false);
  const [card, select] = useState<Card>();
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const toggle = useEffectEvent(reviewing);
  useLayoutEffect(() => {
    const element = dialog.current!;
    toggle(true);
    element.showModal();
    return () => {
      active.current?.abort();
      element.close();
      toggle(false);
    };
  }, []);
  function failed(failure: unknown) {
    if (failure instanceof MappingError && failure.status === 401) return onUnauthorized();
    setError(workspaceError(failure instanceof Error ? failure : '本机备份服务暂时不可用，请重试。', language));
    setScene(undefined);
    select(undefined);
  }
  const load = useEffectEvent(async (projectId: string, signal: AbortSignal) => {
    try {
      const response = await request('project/' + encodeURIComponent(projectId), signal);
      const snapshot = await response.json() as Snapshot;
      if (signal.aborted) return;
      setScene(snapshot);
      select(snapshot.cards[0]);
    } catch (failure) {
      if (!signal.aborted) failed(failure);
    }
  });
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    active.current = controller;
    void load(id, controller.signal);
    return () => controller.abort();
  }, [id]);

  async function download(cardId: string, assetId: string, name: string) {
    const signal = active.current!.signal;
    try {
      const path = [id!, cardId, assetId].map(encodeURIComponent).join('/');
      const blob = await (await request('asset/' + path, signal)).blob();
      if (!signal.aborted) downloadBlob(blob, name);
    } catch (failure) {
      if (!signal.aborted) failed(failure);
    }
  }

  function leave() {
    dialog.current?.close();
    close();
  }
  const title = en ? 'Restored copy · Read only' : '恢复副本 · 只读';
  return createPortal(<dialog ref={dialog} className="workspace-restore" data-project-navigation aria-label={title}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (!retrieving && !activating) leave();
    }}
    onKeyDown={event => {
      event.stopPropagation();
      if (!retrieving && (event.ctrlKey || event.metaKey) && ['z', 'y', 's', 'v', 'x'].includes(event.key.toLowerCase())) event.preventDefault();
    }}>
    <header>
      <strong>{title}</strong>
      <time dateTime={createdAt}>{new Date(createdAt).toLocaleString(en ? 'en' : 'zh-CN')}</time>
      <button type="button" onClick={() => setActivating(true)}>{en ? 'Switch entire workspace' : '切换整个工作台'}</button>
      <button type="button" onClick={leave}>{en ? 'Return to workspace' : '返回原工作台'}</button>
    </header>
    {id ? <div className="review-selection"><label>{en ? 'Project' : '研究'}
      <select value={id} onChange={event => {
        if (event.target.value === id) return;
        active.current?.abort();
        setScene(undefined);
        select(undefined);
        setError('');
        setId(event.target.value);
      }}>
        {projects.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}
      </select>
    </label>
      <button type="button" disabled={!scene} onClick={() => setRetrieving(true)}>{en ? 'Retrieve as new project' : '取回为新研究'}</button>
    </div> : <p>{en ? 'No saved projects' : '副本中没有研究'}</p>}
    {error ? <p role="alert">{error}</p> : scene && <div className="review-content">
      <ReviewCanvas scene={scene} select={select} en={en} />
      <aside>
        {card && <>
          <label>{en ? 'Card' : '卡片'}
            <select value={card.id} onChange={event => select(scene.cards.find(item => item.id === event.target.value))}>
              {scene.cards.map(item => <option key={item.id} value={item.id}>{item.title || (en ? 'Untitled card' : '未命名卡片')}</option>)}
            </select>
          </label>
          <h3>{card.title || (en ? 'Untitled card' : '未命名卡片')}</h3>
          <p className="review-body">{bodyText(card.body)}</p>
          {card.body.blocks.map(block => validImage(block) && <button key={block.id} type="button"
            onClick={() => void download(card.id, String(block.assetId), String(block.name))}>{String(block.name)}</button>)}
          {card.attachments?.items.map(item => <button key={item.id} type="button"
            onClick={() => void download(card.id, item.assetId, item.name)}>{item.name}</button>)}
        </>}
        <h3>{en ? 'Action history' : '操作历史'}</h3>
        <p>{en ? 'Revision' : '版本'} {scene.project.revision}</p>
        {(['undo', 'redo'] as const).map(direction => <div key={direction}>
          <strong>{direction === 'undo' ? en ? 'Applied' : '已执行' : en ? 'Undone' : '已撤销'}</strong>
          <ol>{scene.history[direction].slice().reverse().map(action => <li key={action.id}>{historyNames.get(action.label)?.[en ? 1 : 0] ?? action.label} · {action.target.title}</li>)}</ol>
        </div>)}
      </aside>
    </div>}
    {activating && <WorkspaceActivation request={request} onUnauthorized={onUnauthorized} blocked={blocked} close={() => setActivating(false)} />}
    {retrieving && <WorkspaceRetrieve project={projects.find(item => item.id === id)!} createdAt={createdAt}
      request={request} onRetrieved={onRetrieved} onUnauthorized={onUnauthorized} close={() => setRetrieving(false)} />}
  </dialog>, document.body);
}
