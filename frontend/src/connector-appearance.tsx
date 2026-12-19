import { useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_CONNECTOR_STYLE, type CanvasConnector, type ConnectorStyle } from '../../backend/src/mapping/connector-contracts';
import { useTooltips, type AppearanceControlsProps } from './workspace-appearance';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';
import { creationStyles, restoreStyle, type StyleChange, type StyleTool } from './creation-styles';
import { useMessages } from './workspace-language';
import { initialPenStyles } from './stroke-draw';

type Marker = ConnectorStyle['startMarker'];
const markers = ['none', 'open-arrow', 'triangle', 'dot', 'diamond'] as const;
const endpoints = ['startMarker', 'endMarker'] as const;

export function MarkerShape({ kind }: { kind: Marker }) {
  if (kind === 'none') return null;
  return kind === 'open-arrow' ? <polyline points="1,1 9,5 1,9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    : kind === 'dot' ? <circle cx="5" cy="5" r="4" fill="currentColor" />
    : <polygon points={kind === 'triangle' ? '1,1 9,5 1,9' : '1,5 5,1 9,5 5,9'} fill="currentColor" />;
}

function MarkerIcon({ kind, start }: { kind: Marker; start: boolean }) {
  return <svg width="32" height="16" viewBox="0 0 32 16" aria-hidden="true">
    <g transform={start ? 'translate(32 0) scale(-1 1)' : undefined}>
      <line x1="2" y1="8" x2="29" y2="8" stroke="currentColor" strokeWidth="2" />
      <g transform="translate(16 1) scale(1.4)"><MarkerShape kind={kind} /></g>
    </g>
  </svg>;
}

type CommonStyle = Pick<ConnectorStyle, 'color' | 'width' | 'opacity'>;
type PenStyle = NonNullable<WorkspaceAppearance['recentPen']>;
function StyleControls({ value, blocked, change, colorLabel, initialWidth = 2, initialOpacity = 1 }: {
  value: CommonStyle; blocked: boolean; change: (patch: Partial<PenStyle>) => void; colorLabel?: string; initialWidth?: number; initialOpacity?: number;
}) {
  const t = useMessages();
  const opacity = value.opacity ?? 1;
  return <>
    <label data-setting={colorLabel ? "strokeColor" : "lineColor"}>{colorLabel ?? t.lineColor}<input type="color" disabled={blocked} value={value.color} onChange={event => change({ color: event.target.value })} /></label>
    <label data-setting="opacity">{t.opacity}<select disabled={blocked} value={opacity} onChange={event => change({ opacity: Number(event.target.value) })}>
      {[...new Set([0, 0.25, 0.5, 0.75, 1, initialOpacity, opacity])].sort((a, b) => a - b).map(amount =>
        <option key={amount} value={amount}>{Number((amount * 100).toFixed(2))}%</option>)}
    </select></label>
    <label data-setting="lineWidth">{t.lineWidth}<select disabled={blocked} value={value.width} onChange={event => change({ width: Number(event.target.value) })}>
      {[...new Set([initialWidth, 2, 4, 8, value.width])].sort((a, b) => a - b).map(width => <option key={width} value={width}>{width} px</option>)}
    </select></label>
  </>;
}

type AppearanceProps = {
  value: ConnectorStyle | undefined; blocked: boolean; change: (patch: Partial<ConnectorStyle>) => void;
  path: CanvasConnector['path']; choose: (path: CanvasConnector['path'], origin: HTMLButtonElement) => void;
  reverse: () => void;
};

export function ConnectorAppearance({ value = DEFAULT_CONNECTOR_STYLE, blocked, change, path, choose, reverse, full }: AppearanceProps & { full: boolean }) {
  const t = useMessages();
  const [open, setOpen] = useState<typeof endpoints[number] | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const options = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (open) options.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  const tooltips = useTooltips();
  return <>
    <StyleControls value={value} blocked={blocked} change={change} />
    {full && <>
      <label data-setting="dash">{t.dash}<select disabled={blocked} value={value.dash} onChange={event => change({ dash: event.target.value as ConnectorStyle['dash'] })}>
        <option value="solid">{t.solid}</option><option value="dashed">{t.dashed}</option>
      </select></label>
      <div className="connector-style-row">
        {(['straight', 'elbow', 'curve'] as const).map(option =>
          <button data-setting={option} key={option} type="button" aria-pressed={path === option} disabled={blocked} onClick={event => choose(option, event.currentTarget)}>{t[option]}</button>)}
      </div>
      <div className="connector-markers" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null); }}
        onKeyDown={event => {
          if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(null); trigger.current?.focus(); }
        }}>
        <div className="connector-style-row">{endpoints.map(key => {
          const name = t[key];
          const caption = t.markers[value[key]];
          return <button type="button" key={key} data-setting={key} aria-label={name + t.marker} aria-description={caption}
            title={tooltips ? caption : undefined} aria-expanded={open === key} aria-disabled={blocked || undefined}
            onClick={event => {
              // Keep keyboard focus on the trigger while the selected marker is saved.
              if (blocked) return;
              trigger.current = event.currentTarget;
              setOpen(open === key ? null : key);
            }}>
            {name}<MarkerIcon kind={value[key]} start={key === 'startMarker'} />
          </button>;
        })}</div>
        {open && <div ref={options} className="connector-style-row" role="group" aria-label={t[open] + t.markerOptions}>
          {markers.map(kind => <button type="button" key={kind} aria-label={t[open] + t.markerSeparator + t.markers[kind]} title={tooltips ? t.markers[kind] : undefined}
            aria-pressed={value[open] === kind} disabled={blocked}
            onClick={() => { setOpen(null); trigger.current?.focus(); if (kind !== value[open]) change({ [open]: kind }); }}>
            <MarkerIcon kind={kind} start={open === 'startMarker'} />
          </button>)}
        </div>}
      </div>
      <button type="button" data-setting="reverse" disabled={blocked} onClick={reverse}>{t.reverse}</button>
    </>}
  </>;
}

type ToolProps = {
  tool: StyleTool; styles: ReturnType<typeof creationStyles>; blocked: boolean; full: boolean;
};

export function ToolControls({ tool, styles, blocked, full, save }: ToolProps & { save: (patch: StyleChange) => void }) {
  const t = useMessages();
  if (tool === 'connector') {
    const { path, style } = styles.connector;
    return <ConnectorAppearance value={style} path={path} blocked={blocked} full={full}
      change={patch => save({ recentConnector: { path, style: { ...style, ...patch } } })}
      choose={next => { if (next !== path) save({ recentConnector: { path: next, style } }); }}
      reverse={() => {
        if (style.startMarker !== style.endMarker) save({ recentConnector: { path,
          style: { ...style, startMarker: style.endMarker, endMarker: style.startMarker } } });
      }} />;
  }
  if (tool === 'shape') {
    const value = styles.shape;
    const style = { color: value.stroke, width: value.strokeWidth, opacity: value.opacity };
    return <>
      <label data-setting="fillColor">{t.fillColor}<input type="color" disabled={blocked} value={value.fill ?? '#ffffff'}
        onChange={event => save({ recentShape: { ...value, fill: event.target.value } })} /></label>
      <button type="button" data-setting="noFill" disabled={blocked} aria-pressed={!value.fill}
        onClick={() => {
          const { fill, ...outline } = value;
          save({ recentShape: fill ? outline : { ...outline, fill: '#ffffff' } });
        }}>{t.noFill}</button>
      <StyleControls value={style} blocked={blocked} colorLabel={t.strokeColor} initialWidth={1}
        change={({ color = style.color, width = style.width, opacity = style.opacity }) =>
          save({ recentShape: { ...value, stroke: color, strokeWidth: width, opacity } })} />
    </>;
  }
  const style = styles[tool];
  return <StyleControls value={style} blocked={blocked} initialWidth={initialPenStyles[tool].width} initialOpacity={initialPenStyles[tool].opacity}
    change={patch => save(tool === 'pen' ? { recentPen: { ...style, ...patch } } : { recentHighlighter: { ...style, ...patch } })} />;
}

export function NewToolAppearance({ compact, appearance, ...props }: ToolProps & AppearanceControlsProps & { compact: boolean }) {
  const t = useMessages();
  const tooltips = useTooltips();
  const { tool, styles } = props;
  const style = tool === 'connector' ? styles.connector.style : tool === 'shape'
    ? { color: styles.shape.stroke, width: styles.shape.strokeWidth, opacity: styles.shape.opacity } : styles[tool];
  const [expanded, setExpanded] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const canvas = panel.current!.closest('.canvas')!;
    const topbar = canvas.closest('.workspace')!.querySelector<HTMLElement>('.topbar')!;
    const observer = new ResizeObserver(() => setNarrow(canvas.clientWidth <= 540 || canvas.clientHeight - topbar.offsetHeight <= 336));
    observer.observe(canvas);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);
  const collapsible = compact || narrow;
  return <div ref={panel} className="creation-tools connector-tools connector-style-panel" role="group" aria-label={t.newTool[tool] + t.styleSuffix}>
    <div className="creation-style-header">
      {collapsible ? <button type="button" className="connector-style-summary" aria-expanded={expanded} aria-label={expanded ? t.collapseStyles : t.expandStyles}
        onClick={() => setExpanded(!expanded)}>
        <i style={{ background: style.color }} />{t.newTool[tool]}
        <small>{Number(((style.opacity ?? 1) * 100).toFixed(2))}% · {style.width} px</small>
      </button> : <strong>{t.newTool[tool]}</strong>}
      <button type="button" aria-label={t.restoreStyle} title={tooltips ? t.restoreStyle : undefined} disabled={props.blocked}
        onClick={() => appearance.save(restoreStyle(appearance.value!, tool))}>
        {/* Lucide RotateCcw，许可与 card-icons.tsx 相同。 */}
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 1 9 9 9 9 0 0 1-6.74-3.03M3 4v8h8" /></svg>
      </button>
    </div>
    {(!collapsible || expanded) && <ToolControls {...props} save={appearance.save} />}
  </div>;
}
