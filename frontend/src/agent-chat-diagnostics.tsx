import { useChatText } from './chat-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function DiagnosticValue({ label, value, disabled, beforeCopy }: {
  label: string; value: string; disabled?: boolean; beforeCopy?: () => boolean;
}) {
  const ui = useChatText();
  const code = useRef<HTMLElement>(null);
  const copying = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const [feedback, setFeedback] = useState<'copied' | 'manual'>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    if (copying.current || beforeCopy?.() === false) return;
    const selectionTarget = code.current;
    const focused = document.activeElement;
    copying.current = true;
    window.clearTimeout(timer.current);
    setFeedback(undefined);
    try {
      await navigator.clipboard.writeText(value);
      if (code.current !== selectionTarget) return;
      setFeedback('copied');
      timer.current = window.setTimeout(() => setFeedback(undefined), 2_000);
    } catch {
      if (!selectionTarget || code.current !== selectionTarget) return;
      setFeedback('manual');
      if (document.activeElement === focused) {
        selectionTarget.focus();
        const range = document.createRange();
        range.selectNodeContents(selectionTarget);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    } finally {
      copying.current = false;
    }
  }

  return <div className="agent-chat-diagnostic-value">
    <code tabIndex={-1} ref={code}>{value}</code>
    <button type="button" aria-label={ui("复制{0}", label)} disabled={disabled} onClick={() => void copy()}>
      {feedback === 'copied' ? ui("已复制") : ui("复制")}
    </button>
    <span role="status" className={feedback === 'manual' ? 'agent-chat-copy-hint' : 'agent-chat-live-status'}>
      {feedback === 'copied' && ui("已复制")}
      {feedback === 'manual' && ui("无法访问剪贴板。请按 Ctrl/Cmd+C 复制。")}
    </span>
  </div>;
}

export function DiagnosticField({ label, value }: { label: string; value: string | number }) {
  return <div>
    <dt>{label}</dt>
    <dd><DiagnosticValue key={value} label={label} value={String(value)} /></dd>
  </div>;
}

export function DiagnosticDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const summary = useRef<HTMLElement>(null);
  return <details className="agent-chat-diagnostic-disclosure" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.open) return;
    event.preventDefault();
    const selection = window.getSelection();
    if (selection?.anchorNode && event.currentTarget.contains(selection.anchorNode)) selection.removeAllRanges();
    summary.current?.focus();
    event.currentTarget.open = false;
  }}>
    <summary ref={summary}>{label}</summary>
    {children}
  </details>;
}
