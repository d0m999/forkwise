import { useResearchText } from './research-language';
import { ControlButton, Controls, useReactFlow, useStore } from '@xyflow/react';
import { useTooltips } from './workspace-appearance';
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from 'react';

// Outlines from the R2 prototype. See its vendor/LICENSE-lucide.txt.
const icons = {
  选择: <path d="m4 3 7.07 17 2.51-6.42L20 11.07 4 3Z" />,
  移动: <path d="M18 11V7a2 2 0 0 0-4 0v4M14 10V5a2 2 0 0 0-4 0v6M10 10.5V7a2 2 0 0 0-4 0v9a6 6 0 0 0 6 6h2a6 6 0 0 0 6-6v-3a2 2 0 0 0-4 0" />,
  卡片: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18m-12 6h6m-3-3v6" /></>,
  文字: <path d="M4 7V4h16v3M9 20h6M12 4v16" />,
  形状: <rect x="4" y="4" width="16" height="16" rx="2" />,
  连线: <path d="M4 20 20 4m-9 0h9v9" />,
  画笔: <path d="m16 3 5 5L8 21H3v-5L16 3Zm-2 2 5 5" />,
  图片: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
  添加视频链接: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3Z" /></>,
  分区: <path d="M4 2v20M20 2v20M2 4h20M2 20h20" />,
  对齐吸附: <><path d="M6 3v18m12-18v18M1 8h3m-3 8h3m16-8h3m-3 8h3" /><rect x="9" y="8" width="6" height="8" rx="1" /></>,
  撤销: <path d="M3 7h11a7 7 0 0 1 0 14M3 7l6-6M3 7l6 6" />,
  重做: <path d="M21 7H10a7 7 0 0 0 0 14M21 7l-6-6M21 7l-6 6" />,
  删除: <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />,
  创建副本: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1M12 15.5h7m-3.5-3.5v7" /></>,
  更多操作: <>{[5, 12, 19].map(x => <circle key={x} cx={x} cy="12" r="1.25" fill="currentColor" />)}</>,
  复制: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
};

type ToolButtonProps = ComponentPropsWithRef<'button'> & {
  label: keyof typeof icons;
  hint?: string;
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

export function CanvasToolButton({ label, hint = label, children, ...props }: ToolButtonProps) {
  const ui = useResearchText();
  const tooltips = useTooltips();
  return (
    <button type="button" className="canvas-tool-button" aria-label={ui(label)}
      data-mode-tool={label === '选择' || label === '移动' || undefined} {...props}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {icons[label]}
      </svg>
      {children}
      {tooltips && <span ref={observeHintTarget} role="tooltip" className="canvas-tool-hint">{ui(hint)}</span>}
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

export function CanvasPresetTool<T extends string>({ label, menuLabel, options, active, disabled, choose }: {
  label: '形状' | '画笔';
  menuLabel: string;
  options: Record<T, string>;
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
    <CanvasToolButton label={label} ref={trigger} disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      aria-pressed={active} onClick={() => setOpen(value => !value)} />
    <div role="menu" aria-label={ui(menuLabel)} className="canvas-preset-menu" inert={!open} aria-hidden={!open}>
      <div className="canvas-preset-items">
        {(Object.entries(options) as [T, string][]).map(([value, name]) =>
          <button type="button" key={value} role="menuitem" disabled={disabled}
            onClick={() => { closeAndFocus(); choose(value); }}><span>{ui(name)}</span></button>)}
      </div>
    </div>
  </div>;
}
