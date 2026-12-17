import { useResearchText } from './research-language';
import { MarkerShape } from './connector-appearance';
import { useTooltips } from './workspace-appearance';
import { memo, useId, useLayoutEffect, useMemo, useRef, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { DEFAULT_CONNECTOR_STYLE, type CanvasConnector as Connector, type ConnectorEndpoint, type ConnectorStyle } from '../../backend/src/mapping/connector-contracts';
import type { ConnectorDraft } from './connector-create';
import { freeLineGeometry, type ConnectorPoint } from './connector-geometry';
import type { ConnectorTarget } from './connector-targets';
import { ConnectorLabel, type LabelEditor } from './connector-label';

export function ConnectorEntries({ values, direct, choose, preview }: { values: ConnectorTarget[]; direct: boolean;
  choose: (value: ConnectorTarget, element: HTMLElement) => void; preview: (value: ConnectorTarget) => void }) {
  const ui = useResearchText();
  const tooltips = useTooltips();
  const names = { top: '上', right: '右', bottom: '下', left: '左' };
  return <>{values.map(value => <button key={JSON.stringify([value.targetKind ?? 'item', value.itemId, value.side])} type="button"
    className="connector-entry nodrag nopan" aria-label={ui('{0}连线起点：{1}', value.label, ui(names[value.side]))}
    title={tooltips ? ui("从这里拖动连线") : undefined}
    data-direct-entry={direct || undefined}
    data-connector-kind={value.targetKind ?? 'item'} data-connector-item={value.itemId} data-connector-side={value.side}
    onFocus={() => preview(value)} onClick={event => { if (event.detail === 0) choose(value, event.currentTarget); }}
    onKeyDown={event => { if (event.nativeEvent.isComposing || event.keyCode === 229) { event.preventDefault(); event.stopPropagation(); } }}
    style={{ left: value.point.x, top: value.point.y }} />)}</>;
}

type ConnectorProps = {
  value: Connector; selected: boolean; choose: (extend: boolean) => void; resolve: (endpoint: ConnectorEndpoint) => ConnectorPoint | null;
  drag: (event: PointerEvent<SVGSVGElement>) => void;
  focus: boolean; focused: () => void;
  labelEditor: LabelEditor;
  onPositionPreview?: (id: string, active: boolean) => void;
};
type EditorState = Pick<LabelEditor, 'session' | 'error' | 'working' | 'locked' | 'blocked' | 'conflict'>;
type DrawingActions = Pick<ConnectorProps, 'choose' | 'drag'> & {
  onPositionPreview: (id: string, active: boolean) => void;
  editor: Omit<LabelEditor, keyof EditorState>;
};

export function CanvasConnector(props: ConnectorProps) {
  const { value, selected, resolve, focus, focused, labelEditor } = props;
  const element = useRef<SVGSVGElement>(null);
  // A reused drawing still dispatches events to the latest committed canvas.
  const committed = useRef(props);
  useLayoutEffect(() => { committed.current = props; });
  useLayoutEffect(() => { if (focus && selected && element.current) { element.current.focus(); focused(); } }, [focus, selected, focused]);
  const actions = useMemo<DrawingActions>(() => ({
    choose: extend => committed.current.choose(extend),
    drag: event => committed.current.drag(event),
    onPositionPreview: (id, active) => committed.current.onPositionPreview?.(id, active),
    editor: {
      begin: origin => committed.current.labelEditor.begin(origin),
      change: text => committed.current.labelEditor.change(text),
      boundary: () => committed.current.labelEditor.boundary(),
      compose: active => committed.current.labelEditor.compose(active),
      finish: () => committed.current.labelEditor.finish(),
      history: direction => committed.current.labelEditor.history(direction),
      move: (original, position) => committed.current.labelEditor.move(original, position),
      resolve: choice => committed.current.labelEditor.resolve(choice),
      stash: () => committed.current.labelEditor.stash(),
    },
  }), []);
  const start = resolve(value.start), end = resolve(value.end);
  const session = labelEditor.session?.value.id === value.id ? labelEditor.session : null;
  return <ConnectorDrawing value={value} selected={selected} element={element} actions={actions}
    startX={start?.x} startY={start?.y} endX={end?.x} endY={end?.y} session={session}
    error={session ? labelEditor.error : ''} working={!!session && labelEditor.working}
    locked={!!session && labelEditor.locked} conflict={session ? labelEditor.conflict : null}
    blocked={!!value.label && labelEditor.blocked} />;
}

type DrawingProps = Pick<ConnectorProps, 'value' | 'selected'> & EditorState & {
  element: RefObject<SVGSVGElement | null>; actions: DrawingActions;
  startX: number | undefined; startY: number | undefined;
  endX: number | undefined; endY: number | undefined;
};
const ConnectorDrawing = memo(function ConnectorDrawing({
  value, selected, element, actions, startX, startY, endX, endY, ...editorState
}: DrawingProps) {
  const path = useRef<SVGPathElement>(null);
  if (startX === undefined || startY === undefined || endX === undefined || endY === undefined) return null;
  const start = { x: startX, y: startY }, end = { x: endX, y: endY };
  const { choose, drag, onPositionPreview } = actions;
  const labelEditor = { ...actions.editor, ...editorState };
  const line = freeLineGeometry(start, end, value.path);
  const style = value.style ?? DEFAULT_CONNECTOR_STYLE;
  const ui = useResearchText();
  return <><svg ref={element} role="button" aria-label={ui("普通连线")} aria-pressed={selected} tabIndex={0} data-connector-id={value.id}
    className="canvas-connector nodrag nopan" width={line.width} height={line.height} style={{ left: line.x, top: line.y, '--line-color': style.color } as CSSProperties}
    onPointerDown={drag} onClick={event => { event.stopPropagation(); choose(event.shiftKey); }}
    onDoubleClick={event => { event.stopPropagation(); if (!value.label) labelEditor.begin(event.currentTarget); }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); choose(event.shiftKey); }
    }}>
    <ConnectorStroke path={path} geometry={line.path} style={style} />
  </svg><ConnectorLabel value={value} path={path} origin={line} geometry={line.path} editor={labelEditor} choose={choose} onPositionPreview={onPositionPreview} /></>;
});

function ConnectorStroke({ path, geometry, style }: {
  path?: RefObject<SVGPathElement | null>; geometry: string; style: ConnectorStyle;
}) {
  const markerId = useId();
  function marker(side: 'start' | 'end', kind: ConnectorStyle['startMarker']) {
    if (kind === 'none') return null;
    return <marker id={`${markerId}-${side}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
      <MarkerShape kind={kind} />
    </marker>;
  }
  return <>
    <defs>{marker('start', style.startMarker)}{marker('end', style.endMarker)}</defs>
    <path ref={path} d={geometry} opacity={style.opacity} fill="none" stroke="currentColor" style={{ strokeWidth: style.width, strokeDasharray: style.dash === 'dashed' ? `${style.width * 2} ${style.width * 2}` : 'none' }}
      markerStart={style.startMarker === 'none' ? undefined : `url(#${markerId}-start)`}
      markerEnd={style.endMarker === 'none' ? undefined : `url(#${markerId}-end)`} />
  </>;
}

export function ConnectorPreview({ draft, snap }: { draft: ConnectorDraft | null; snap?: ConnectorTarget | undefined }) {
  const ui = useResearchText();
  if (!draft) return null;
  const line = freeLineGeometry(draft.start, draft.end, draft.path);
  return <>
    <svg role="img" aria-label={ui("连线预览")} className="canvas-connector connector-preview"
      width={line.width} height={line.height} style={{ left: line.x, top: line.y, '--line-color': draft.style.color } as CSSProperties}>
      <ConnectorStroke geometry={line.path} style={draft.style} />
    </svg>
    {snap && <span className="connector-snap-target" aria-hidden="true" data-connector-kind={snap.targetKind ?? 'item'}
      data-connector-item={snap.itemId} data-connector-side={snap.side} style={{ left: draft.end.x, top: draft.end.y }}>
      <span>{snap.label}</span>
    </span>}
  </>;
}
