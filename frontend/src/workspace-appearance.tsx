import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';

const endpoint = '/api/workspace/appearance';
const themes = [
  { id: 'apricot', name: '杏橙暖白' },
  { id: 'mist', name: '雾蓝灰' },
  { id: 'pine', name: '松绿深墨' },
] as const;
const modes = [
  { id: 'system', name: '跟随系统' },
  { id: 'light', name: '浅色' },
  { id: 'dark', name: '深色' },
] as const;
export const Tooltips = createContext(true);
export function useTooltips() {
  return useContext(Tooltips);
}

export function useAppearance(ready: boolean, onUnauthorized: () => void) {
  const [value, setValue] = useState<WorkspaceAppearance>();
  const [issue, setIssue] = useState<'read' | 'write' | 'denied'>();
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<Partial<WorkspaceAppearance>>({});
  const writes = useRef(Promise.resolve());
  const unauthorized = useEffectEvent(onUnauthorized);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) return unauthorized();
        if (response.status === 403) return setIssue('denied');
        if (!response.ok) throw new Error();
        const saved: WorkspaceAppearance = await response.json();
        if (!controller.signal.aborted) setValue(saved);
      } catch {
        if (!controller.signal.aborted) setIssue('read');
      }
    })();
    return () => controller.abort();
  }, [ready, attempt]);

  useLayoutEffect(() => {
    // 包括渲染在工作台容器外的浮层。
    document.documentElement.dataset.theme = value?.theme ?? 'apricot';
    document.documentElement.toggleAttribute('data-hide-tooltips', value?.tooltips === false);
  }, [value]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (value?.mode !== 'system') {
      root.dataset.colorScheme = value?.mode ?? 'light';
      return;
    }
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => { root.dataset.colorScheme = system.matches ? 'dark' : 'light'; };
    update();
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, [value?.mode]);

  async function flush() {
    const next = pending.current;
    if (!Object.keys(next).length) return;
    pending.current = {};
    try {
      const response = await fetch(endpoint, { method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
      if (response.status === 401) return onUnauthorized();
      if (response.status === 403) return setIssue('denied');
      if (!response.ok) throw new Error();
      // 只在重试按钮仍有焦点时还焦，等待响应期间用户可能已经转到其他控件。
      const active = document.activeElement;
      if (active?.matches('.appearance-save-error button')) {
        const target = active.closest('.workspace-settings')?.querySelector<HTMLButtonElement>('header > button')
          ?? active.closest('.project-nav')?.querySelector<HTMLButtonElement>('[data-quick-preferences]')
          ?? document.querySelector<HTMLButtonElement>('.workspace-brand');
        target?.focus({ preventScroll: true });
      }
      setIssue(undefined);
    } catch {
      pending.current = { ...next, ...pending.current };
      setIssue('write');
    }
  }

  // 关闭标签页时，先前的请求可能还没返回，不能等它返回后才发送最新选择。
  const finish = useEffectEvent(flush);
  useEffect(() => {
    if (!ready || issue === 'denied') return;
    const hide = () => { void finish(); };
    window.addEventListener('pagehide', hide);
    return () => window.removeEventListener('pagehide', hide);
  }, [ready, issue]);

  function save(patch: Partial<WorkspaceAppearance>) {
    setValue(current => current && { ...current, ...patch });
    pending.current = { ...pending.current, ...patch };
    writes.current = writes.current.then(flush);
  }

  return { value, save, issue, retry() {
    if (issue === 'write') writes.current = writes.current.then(flush);
    else { setIssue(undefined); setAttempt(previous => previous + 1); }
  } };
}

export type AppearanceControlsProps = { appearance: ReturnType<typeof useAppearance> };

// Lucide Check，许可与 card-icons.tsx 相同。
export function CheckIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>;
}

export function AppearanceSaveError({ appearance }: AppearanceControlsProps) {
  if (appearance.issue !== 'write') return null;
  return <div className="appearance-save-error" role="alert" data-project-navigation>
    外观更改尚未保存
    <button type="button" onClick={appearance.retry}>重试保存外观</button>
  </div>;
}

export function AppearanceControls({ appearance: { value, issue, save, retry } }: AppearanceControlsProps) {
  if (issue === 'denied') return <p>仅工作台所有者可以调整外观。</p>;
  return <>
    {value && <>
      <section>
        <h4>主题皮肤</h4>
        <div className="theme-options" role="group" aria-label="主题皮肤">
          {themes.map(({ id, name }) => <button key={id} type="button" data-skin={id} aria-pressed={value.theme === id}
            onClick={() => { if (value.theme !== id) save({ theme: id }); }}>
            <span aria-hidden="true" />{name}{value.theme === id && <CheckIcon />}
          </button>)}
        </div>
      </section>
      <section>
        <h4>明暗模式</h4>
        <div className="theme-options" role="group" aria-label="明暗模式">
          {modes.map(({ id, name }) => <button key={id} type="button" data-mode={id} aria-pressed={value.mode === id}
            onClick={() => { if (value.mode !== id) save({ mode: id }); }}>
            {name}{value.mode === id && <CheckIcon />}
          </button>)}
        </div>
      </section>
      <button className="settings-tooltips" type="button" role="switch" aria-label="工具提示" aria-checked={value.tooltips}
        onClick={() => save({ tooltips: !value.tooltips })}>
        工具提示<span>{value.tooltips ? '开启' : '关闭'}{value.tooltips && <CheckIcon />}</span>
      </button>
    </>}
    {issue === 'read' ? <p role="alert">读取外观设置失败 <button type="button" onClick={retry}>重试</button></p>
      : !value && <p>正在读取外观设置…</p>}
  </>;
}
