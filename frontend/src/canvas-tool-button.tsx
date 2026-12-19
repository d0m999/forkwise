import { useMessages } from './workspace-language';
import { useResearchText } from './research-language';
import { ControlButton, Controls, useReactFlow, useStore } from '@xyflow/react';
import { useTooltips } from './workspace-appearance';
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from 'react';

// Lucide outlines. See prototype/open-canvas-r2-20261011/vendor/LICENSE-lucide.txt.
const icons = {
  选择: <path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z" />,
  移动: <>
    <path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
    <path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" />
    <path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" />
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
  </>,
  卡片: <>
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M8 12h8" />
    <path d="M12 8v8" />
  </>,
  文字: <>
    <path d="M12 4v16" />
    <path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" />
    <path d="M9 20h6" />
  </>,
  形状: <>
    <path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <circle cx="17.5" cy="17.5" r="3.5" />
  </>,
  连线: <>
    <path d="M13 5H19V11" />
    <path d="M19 5L5 19" />
  </>,
  画笔: <>
    <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
    <path d="m15 5 4 4" />
  </>,
  图片: <>
    <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
  </>,
  添加视频链接: <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z" />
  </>,
  分区: <>
    <line x1="22" x2="2" y1="6" y2="6" />
    <line x1="22" x2="2" y1="18" y2="18" />
    <line x1="6" x2="6" y1="2" y2="22" />
    <line x1="18" x2="18" y1="2" y2="22" />
  </>,
  对齐吸附: <>
    <path d="m12 15 4 4" />
    <path d="M2.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.029-6.029a1 1 0 1 1 3 3l-6.029 6.029a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.365-6.367A1 1 0 0 0 8.716 4.282z" />
    <path d="m5 8 4 4" />
  </>,
  撤销: <path d="M3 7h11a7 7 0 0 1 0 14M3 7l6-6M3 7l6 6" />,
  重做: <path d="M21 7H10a7 7 0 0 0 0 14M21 7l-6-6M21 7l-6 6" />,
  删除: <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />,
  创建副本: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1M12 15.5h7m-3.5-3.5v7" /></>,
  更多操作: <>{[5, 12, 19].map(x => <circle key={x} cx={x} cy="12" r="1.25" fill="currentColor" />)}</>,
};

type ToolButtonProps = ComponentPropsWithRef<'button'> & {
  label: keyof typeof icons;
  hint?: string;
  toolLock?: boolean | undefined;
};

// 固定提示不受横滚容器裁剪，按钮滚出时只隐藏提示，保留键盘焦点。
function observeHintTarget(hint: HTMLSpanElement | null) {
  if (!hint) return;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) hint.hidden = !entry.isIntersecting;
  });
  observer.observe(hint.parentElement!);
  return () => observer.disconnect();
}

export function CanvasToolButton({ label, hint = label, toolLock, ...props }: ToolButtonProps) {
  const ui = useResearchText();
  const tooltips = useTooltips();
  const t = useMessages();
  const mod = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl';
  const shortcut: Partial<Record<keyof typeof icons, string>> = {
    移动: t.spaceKey, 撤销: mod + ' + Z', 重做: mod + ' + Shift + Z', 删除: 'Delete', 创建副本: mod + ' + D',
  };
  const lockHint = toolLock === undefined ? undefined : t.toolLock + ' ' + (toolLock ? t.on : t.off) + ' · Q';
  return (
    <button aria-description={lockHint} type="button" className="canvas-tool-button" aria-label={ui(label)}
      data-mode-tool={label === '选择' || label === '移动' || undefined} {...props}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {icons[label]}
      </svg>
      {tooltips && <span ref={observeHintTarget} role="tooltip" className="canvas-tool-hint">
        {ui(hint)}{shortcut[label] && ' · ' + shortcut[label]}{lockHint && ' · ' + lockHint}
      </span>}
    </button>
  );
}

// React Flow 的默认按钮共用 title 和 aria-label。用同一套视口操作独立控制提示。
export function CanvasZoomTools() {
  const ui = useResearchText();
  const tooltips = useTooltips();
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const atMax = useStore(state => state.transform[2] >= state.maxZoom);
  const atMin = useStore(state => state.transform[2] <= state.minZoom);
  const controls = [
    { key: 'zoomin', name: '放大', path: 'M5 12h14M12 5v14', run: zoomIn, disabled: atMax },
    { key: 'zoomout', name: '缩小', path: 'M5 12h14', run: zoomOut, disabled: atMin },
    { key: 'fitview', name: '适应画布', path: 'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3', run: fitView, disabled: false },
  ];
  return <Controls className="canvas-zoom-tools" position="bottom-left" orientation="horizontal" aria-label={ui("画布视图")}
    showInteractive={false} showZoom={false} showFitView={false}>
    {controls.map(({ key, name, path, run, disabled }) => <ControlButton key={key}
      className={'react-flow__controls-' + key} aria-label={ui(name)} title={tooltips ? ui(name) : undefined}
      disabled={disabled} onClick={() => { void run(); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path fill="none" d={path} /></svg>
    </ControlButton>)}
  </Controls>;
}

export function CanvasPresetTool<T extends string>({ label, menuLabel, options, active, disabled, choose, toolLock, pens }: {
  label: '形状' | '画笔';
  toolLock?: boolean;
  menuLabel: string;
  options: Record<T, string>;
  pens?: { current: T | null; styles: Record<T, { color: string }> };
  active: boolean;
  disabled: boolean;
  choose: (value: T) => void;
}) {
  const ui = useResearchText();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const group = root.current!;
    const button = trigger.current!;
    // The dock is the positioning parent even when the button wraps onto a second row.
    const position = () => group.style.setProperty('--preset-center', `${button.offsetLeft + button.offsetWidth / 2}px`);
    position();
    const observer = new ResizeObserver(position);
    observer.observe(group.parentElement!);
    const outside = (event: PointerEvent) => {
      if (!group.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);

  function closeAndFocus() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div ref={root} className="canvas-tool-presets"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (!open || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      closeAndFocus();
    }}>
    <CanvasToolButton label={label} toolLock={toolLock} ref={trigger} disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      aria-pressed={active} onClick={() => setOpen(value => !value)} />
    <div role="menu" aria-label={ui(menuLabel)} className="canvas-preset-menu" inert={!open} aria-hidden={!open}>
      <div className="canvas-preset-items">
        {(Object.entries(options) as [T, string][]).map(([value, name]) =>
          <button type="button" key={value} role="menuitem" disabled={disabled}
            aria-current={pens?.current === value || undefined}
            onClick={() => { closeAndFocus(); choose(value); }}>
            {pens ? <span className="pen-option">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {value === 'pen' ? icons.画笔 : <path d="m9 11-6 6v3h9l3-3 M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />}
              </svg>
              {ui(name)}
              <span className="pen-swatch" aria-hidden="true" style={{ backgroundColor: pens.styles[value].color }} />
            </span> : <span>{ui(name)}</span>}
          </button>)}
      </div>
    </div>
  </div>;
}
