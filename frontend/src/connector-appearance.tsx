import { useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_CONNECTOR_STYLE, type CanvasConnector, type ConnectorStyle } from '../../backend/src/mapping/connector-contracts';
import { useTooltips } from './workspace-appearance';

type Marker = ConnectorStyle['startMarker'];
const markers = [['none', '无标记'], ['open-arrow', '开放箭头'], ['triangle', '三角箭头'], ['dot', '圆点'], ['diamond', '菱形']] as const;
const endpoints = [['startMarker', '起点'], ['endMarker', '终点']] as const;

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

type AppearanceProps = {
  value: ConnectorStyle | undefined; blocked: boolean; change: (patch: Partial<ConnectorStyle>) => void;
  path: CanvasConnector['path']; choose: (path: CanvasConnector['path'], origin: HTMLButtonElement) => void;
  reverse: () => void;
};

export function ConnectorAppearance({ value = DEFAULT_CONNECTOR_STYLE, blocked, change, path, choose, reverse, full }: AppearanceProps & { full: boolean }) {
  const [open, setOpen] = useState<typeof endpoints[number] | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const options = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (open) options.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  const tooltips = useTooltips();
  const opacity = value.opacity ?? 1;
  return <>
    <label>线条颜色<input type="color" disabled={blocked} value={value.color} onChange={event => change({ color: event.target.value })} /></label>
    <label>不透明度<select disabled={blocked} value={opacity} onChange={event => change({ opacity: Number(event.target.value) })}>
      {[...new Set([0, 0.25, 0.5, 0.75, 1, opacity])].sort((a, b) => a - b).map(amount =>
        <option key={amount} value={amount}>{Number((amount * 100).toFixed(2))}%</option>)}
    </select></label>
    <label>线宽<select disabled={blocked} value={value.width} onChange={event => change({ width: Number(event.target.value) })}>
      {[...new Set([2, 4, 8, value.width])].sort((a, b) => a - b).map(width => <option key={width} value={width}>{width} px</option>)}
    </select></label>
    {full && <>
      <label>线型<select disabled={blocked} value={value.dash} onChange={event => change({ dash: event.target.value as ConnectorStyle['dash'] })}>
        <option value="solid">实线</option><option value="dashed">虚线</option>
      </select></label>
      <div className="connector-style-row">
        {([['straight', '直线'], ['elbow', '折线'], ['curve', '曲线']] as const).map(([option, name]) =>
          <button key={option} type="button" aria-pressed={path === option} disabled={blocked} onClick={event => choose(option, event.currentTarget)}>{name}</button>)}
      </div>
      <div className="connector-markers" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null); }}
        onKeyDown={event => {
          if (open && event.key === 'Escape') { event.stopPropagation(); setOpen(null); trigger.current?.focus(); }
        }}>
        <div className="connector-style-row">{endpoints.map(endpoint => {
          const [key, name] = endpoint;
          const caption = markers.find(([kind]) => kind === value[key])?.[1];
          return <button type="button" key={key} aria-label={name + '标记'} aria-description={caption}
            title={tooltips ? caption : undefined} aria-expanded={open === endpoint} aria-disabled={blocked || undefined}
            onClick={event => {
              // Keep keyboard focus on the trigger while the selected marker is saved.
              if (blocked) return;
              trigger.current = event.currentTarget;
              setOpen(open === endpoint ? null : endpoint);
            }}>
            {name}<MarkerIcon kind={value[key]} start={key === 'startMarker'} />
          </button>;
        })}</div>
        {open && <div ref={options} className="connector-style-row" role="group" aria-label={open[1] + '标记选项'}>
          {markers.map(([kind, name]) => <button type="button" key={kind} aria-label={open[1] + name} title={tooltips ? name : undefined}
            aria-pressed={value[open[0]] === kind} disabled={blocked}
            onClick={() => { setOpen(null); trigger.current?.focus(); if (kind !== value[open[0]]) change({ [open[0]]: kind }); }}>
            <MarkerIcon kind={kind} start={open[0] === 'startMarker'} />
          </button>)}
        </div>}
      </div>
      <button type="button" disabled={blocked} onClick={reverse}>反转方向</button>
    </>}
  </>;
}

export function NewConnectorAppearance({ compact, ...props }: AppearanceProps & { compact: boolean; full: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const canvas = panel.current!.closest('.canvas')!;
    const observer = new ResizeObserver(() => setNarrow(canvas.clientWidth <= 540 || canvas.clientHeight <= 336));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  const style = props.value ?? DEFAULT_CONNECTOR_STYLE;
  return <div ref={panel} className="creation-tools connector-tools connector-style-panel" role="group" aria-label="新建连线样式">
    {(compact || narrow) && <button type="button" className="connector-style-summary" aria-expanded={expanded} aria-label={expanded ? '收起常用样式' : '展开常用样式'}
      onClick={() => setExpanded(!expanded)}>
      <i style={{ background: style.color }} />{Number(((style.opacity ?? 1) * 100).toFixed(2))}% · {style.width} px
    </button>}
    {(!(compact || narrow) || expanded) && <ConnectorAppearance {...props} />}
  </div>;
}
