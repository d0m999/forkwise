import { useRef } from 'react';
import { initialAppearance, type WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';
import { changeDefaults, creationStyles, restoreStyle, type StyleTool } from './creation-styles';
import type { AppearanceControlsProps } from './workspace-appearance';
import { browserLanguage, useMessages } from './workspace-language';

type Page = 'writingBoard' | 'appearance' | 'canvasControls' | 'creationStyles';
type Change = { name: string; current: string; initial: string; tool?: StyleTool };

export function SettingsReset({ page, appearance: { value, save } }: AppearanceControlsProps & { page: Page }) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  if (!value) return null;
  const changes: Change[] = [];
  const patch: Partial<WorkspaceAppearance> = {};
  const toggle = (v: boolean) => v ? t.on : t.off;
  const px = (v: number) => v + ' px';
  function setting<K extends keyof WorkspaceAppearance>(key: K, name: string, initial: NonNullable<WorkspaceAppearance[K]>,
    format: (v: NonNullable<WorkspaceAppearance[K]>) => string) {
    const current = value![key] ?? initial;
    if (current === initial) return;
    changes.push({ name, current: format(current), initial: format(initial) });
    patch[key] = initial;
  }
  if (page === 'writingBoard') {
    setting('bodyFont', t.bodyFont, 'system', font => t.fontNames[font]);
    setting('bodySize', t.bodySize, 16, px);
    setting('bodyLineHeight', t.bodyLineHeight, 28, px);
    setting('boardWidth', t.boardWidth, 'standard', width => width === 'full' ? t.fullWidth : t.standardWidth);
    setting('codeNumbers', t.codeNumbers, false, toggle);
    setting('codeSize', t.codeSize, 14, px);
    setting('codeTab', t.codeTab, 2, count => count + ' ' + t.spaces);
  } else if (page === 'appearance') {
    setting('theme', t.theme, initialAppearance.theme, theme => t[theme]);
    setting('mode', t.mode, initialAppearance.mode, mode => t[mode]);
    if (value.language) {
      const languages = { 'zh-CN': '简体中文', en: 'English' };
      changes.push({ name: t.interfaceLanguage, current: languages[value.language],
        initial: t.browserDefault + ' (' + languages[browserLanguage()] + ')' });
      patch.language = undefined;
    }
    setting('tooltips', t.tooltips, initialAppearance.tooltips, toggle);
    setting('reduceMotion', t.reduceMotion, 'system', mode => t[mode]);
  } else if (page === 'canvasControls') {
    setting('toolLock', t.toolLock, false, toggle);
    for (const key of ['edgeAutoScroll', 'fullCardSelection', 'pasteAtCursor', 'canvasDots', 'alignmentSnap'] as const)
      setting(key, t[key], true, toggle);
    setting('inputDevice', t.inputDevice, 'auto', device => t[device]);
  } else {
    // 颜色不区分十六进制大小写。比较默认值时统一表示，最近样式保留原文。
    const saved = creationStyles(value, true);
    const comparable = {
      ...value,
      defaultConnector: { ...saved.connector, style: { ...saved.connector.style, color: saved.connector.style.color.toLowerCase() } },
      defaultShape: { ...saved.shape, stroke: saved.shape.stroke.toLowerCase() },
      defaultPen: { ...saved.pen, color: saved.pen.color.toLowerCase() },
      defaultHighlighter: { ...saved.highlighter, color: saved.highlighter.color.toLowerCase() },
    };
    const defaults = creationStyles(comparable, true);
    const percent = new Intl.NumberFormat('en', { style: 'percent', maximumSignificantDigits: 21 });
    const product = creationStyles(initialAppearance, true);
    for (const tool of ['connector', 'shape', 'pen', 'highlighter'] as const) {
      const start = changes.length;
      function property(name: string, current: string, initial: string) {
        if (current !== initial) changes.push({ name, current, initial, tool });
      }
      const before = tool === 'connector' ? defaults.connector.style : defaults[tool];
      const after = tool === 'connector' ? product.connector.style : product[tool];
      if ((before.opacity ?? 1) !== (after.opacity ?? 1)) changes.push({
        name: t.opacity, current: percent.format(before.opacity ?? 1), initial: percent.format(after.opacity ?? 1), tool,
      });
      if ('stroke' in before && 'stroke' in after) {
        property(t.strokeColor, before.stroke, after.stroke);
        property(t.fillColor, before.fill ?? t.noFill, after.fill ?? t.noFill);
        property(t.lineWidth, px(before.strokeWidth), px(after.strokeWidth));
      } else if ('color' in before && 'color' in after) {
        property(t.lineColor, before.color, after.color);
        property(t.lineWidth, px(before.width), px(after.width));
      }
      const next = restoreStyle(initialAppearance, tool);
      if (next.recentConnector) {
        const { style, path } = defaults.connector;
        const initial = next.recentConnector.style;
        property(t.pathStyle, t[path], t[next.recentConnector.path]);
        property(t.dash, t[style.dash], t[initial.dash]);
        property(t.startMarker, t.markers[style.startMarker], t.markers[initial.startMarker]);
        property(t.endMarker, t.markers[style.endMarker], t.markers[initial.endMarker]);
        // 显式 100% 和省略透明度等价。保持表示一致，避免覆盖画布最近的透明度。
        if (style.opacity === 1) next.recentConnector = { ...next.recentConnector, style: { ...initial, opacity: 1 } };
      }
      if (changes.length > start) Object.assign(patch, changeDefaults(comparable, next));
    }
  }
  const tools = [...new Set(changes.map(c => c.tool).filter(tool => tool !== undefined))];
  return <div className="page-reset">
    <button type="button" disabled={!changes.length} aria-haspopup="dialog" onClick={() => dialog.current!.showModal()}>{t.resetPage}</button>
    <dialog ref={dialog} aria-labelledby="reset-title" onCancel={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key !== 'Tab') return;
        const buttons = event.currentTarget.querySelectorAll('button');
        const first = buttons[0]!, last = buttons[buttons.length - 1]!;
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}>
      <div className="reset-heading">
        <h3 id="reset-title">{t.resetPage} · {t[page]}</h3>
        <button type="button" onClick={() => dialog.current!.close()}>{t.close}</button>
      </div>
      <div className="reset-changes">
        {tools.length > 0 && <p>{t.affectedTools} · {tools.map(tool => t.tools[tool]).join(' / ')}</p>}
        <table>
          <thead><tr><th>{t[page]}</th><th>{t.currentValue}</th><th>{t.initialValue}</th></tr></thead>
          <tbody>{changes.map(({ name, current, initial, tool }) =>
            <tr key={(tool ?? '') + name}><th scope="row">{tool && t.tools[tool] + ' · '}{name}</th><td>{current}</td><td>{initial}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="reset-actions">
        <button type="button" onClick={() => dialog.current!.close()}>{t.cancel}</button>
        <button type="button" disabled={!changes.length} onClick={() => {
          dialog.current!.close();
          dialog.current!.closest('article')?.focus({ preventScroll: true });
          save(patch);
        }}>{t.confirmReset}</button>
      </div>
    </dialog>
  </div>;
}
