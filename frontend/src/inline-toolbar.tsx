import { useResearchText } from './research-language';
import { useEffect, useState } from 'react';
import {
  HIGHLIGHTS,
  TEXT_COLORS,
  safeLink,
  type InlineMark,
} from '../../backend/src/mapping/general-blocks';

export function InlineToolbar({
  onFormat,
  onCancel,
  left,
  top,
  linkInitially = false,
  onLink,
}: {
  onFormat: (type: InlineMark['type'], value?: string) => void;
  onCancel: () => void;
  left: number;
  top: number;
  linkInitially?: boolean;
  onLink?: () => void;
}) {
  const ui = useResearchText();
  const [panel, setPanel] = useState<'more' | 'color' | 'link' | null>(
    linkInitially ? 'link' : null,
  );
  const [url, setUrl] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    if (linkInitially) setPanel('link');
  }, [linkInitially]);
  const names: Record<string, string> = {
    default: '默认',
    gray: '灰色',
    red: '红色',
    orange: '橙色',
    green: '绿色',
    blue: '蓝色',
    purple: '紫色',
    yellow: '黄色',
    pink: '粉色',
  };
  const apply = (type: InlineMark['type'], value?: string) => {
    onFormat(type, value);
    setPanel(null);
  };
  return (
    <div
      className="inline-toolbar"
      role="toolbar"
      aria-label={ui("文字格式")}
      style={{ left, top, maxWidth: `calc(100vw - ${left}px - 8px)` }}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          if (panel) setPanel(null);
          else onCancel();
        }
      }}
    >
      <button type="button" onClick={() => apply('bold')}>
        {ui("加粗")}
      </button>
      <button type="button" onClick={() => apply('italic')}>
        {ui("斜体")}
      </button>
      <button type="button" onClick={() => (onLink ? onLink() : setPanel('link'))}>
        {ui("链接")}
      </button>
      <button
        type="button"
        aria-label={ui("文字颜色")}
        onClick={() => setPanel(panel === 'color' ? null : 'color')}
      >
        {ui("颜色")}
      </button>
      <button
        type="button"
        aria-label={ui("格式更多")}
        onClick={() => setPanel(panel === 'more' ? null : 'more')}
      >
        {ui("更多")}
      </button>
      {panel === 'more' && (
        <div className="format-panel">
          <button type="button" onClick={() => apply('underline')}>
            {ui("下划线")}
          </button>
          <button type="button" onClick={() => apply('strikethrough')}>
            {ui("删除线")}
          </button>
          <button type="button" onClick={() => apply('code')}>
            {ui("行内代码")}
          </button>
          {HIGHLIGHTS.map((color) => (
            <button
              type="button"
              key={color}
              className={`highlight-${color}`}
              onClick={() => apply('highlight', color)}
            >
              {ui(names[color]!)}{ui("高亮")}
            </button>
          ))}
        </div>
      )}
      {panel === 'color' && (
        <div className="format-panel">
          {TEXT_COLORS.map((color) => (
            <button
              type="button"
              key={color}
              className={`textColor-${color}`}
              onClick={() => apply('textColor', color)}
            >
              {ui(names[color]!)}{ui("文字")}
            </button>
          ))}
        </div>
      )}
      {panel === 'link' && (
        <form
          className="format-panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (!safeLink(url)) {
              setError('请输入 http、https 或 mailto 链接');
              return;
            }
            apply('link', url);
          }}
        >
          <label>
            {ui("链接地址")}
            <input
              autoFocus
              aria-label={ui("链接地址")}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <button type="submit">{ui("应用链接")}</button>
          <button
            type="button"
            onClick={() => {
              setPanel(null);
              onCancel();
            }}
          >
            {ui("取消链接")}
          </button>
          {error && <p role="alert">{ui(error)}</p>}
        </form>
      )}
    </div>
  );
}
