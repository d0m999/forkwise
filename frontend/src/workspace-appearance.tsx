import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useMessages, WorkspaceLanguage } from './workspace-language';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';

const endpoint = '/api/workspace/appearance';
const themes = ['apricot', 'mist', 'pine'] as const;
const modes = ['system', 'light', 'dark'] as const;
export const Tooltips = createContext(true);
export function useTooltips() {
  return useContext(Tooltips);
}

function focusDialogControl(active: Element) {
  active.closest('dialog')?.querySelector<HTMLElement>(
    'input:not(:disabled), button:not(:disabled):not(.dialog-language button)',
  )?.focus({ preventScroll: true });
}

export function useAppearance(ready: boolean, onUnauthorized: () => void) {
  const [value, setValue] = useState<WorkspaceAppearance>();
  const confirmed = useRef<WorkspaceAppearance | undefined>(undefined);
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
        if (!controller.signal.aborted) {
          confirmed.current = saved;
          setValue(saved);
        }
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

  // 读回偏好前不启动过渡或动图，以免先播放再暂停。
  const reduceMotion = value?.reduceMotion === 'always' || (!value && !issue);
  useLayoutEffect(() => {
    const system = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      document.documentElement.toggleAttribute('data-reduced-motion', reduceMotion || system.matches);
    };
    update();
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, [reduceMotion]);

  async function flush() {
    const next = pending.current;
    if (!Object.keys(next).length) return;
    pending.current = {};
    try {
      const response = await fetch(endpoint, { method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(
          Object.hasOwn(next, 'language') && next.language === undefined ? { ...next, language: 'browser' } : next,
        ) });
      if (response.status === 401) return onUnauthorized();
      const denied = response.status === 403;
      if (!response.ok && !denied) throw new Error();
      // 只在即将移除的按钮仍有焦点时还焦，等待响应期间用户可能已经转到其他控件。
      const active = document.activeElement;
      if (denied && active?.closest('.page-reset')) {
        active.closest<HTMLDialogElement>('.page-reset dialog')?.close();
        active.closest('.workspace-settings')?.querySelector<HTMLButtonElement>('header > button')?.focus();
      } else if (denied && active?.closest('.board-reading, [data-board-settings]')) {
        active.closest('.body-editor')?.querySelector<HTMLElement>('.board-scroll')?.focus({ preventScroll: true });
      } else if (active?.closest('.dialog-language') && (active.matches('.appearance-save-error button') ||
          (denied && active.matches('.language-options button')))) {
        focusDialogControl(active);
      } else if (active && (active.matches('.appearance-save-error button') ||
          (denied && active.matches('.workspace-settings :is(.language-options button, .theme-options button, .settings-tooltips, .creation-style-settings *, .reading-controls select)')))) {
        const target = active.closest('.workspace-settings')?.querySelector<HTMLButtonElement>('header > button')
          ?? active.closest('.project-nav')?.querySelector<HTMLButtonElement>('[data-quick-preferences]')
          ?? document.querySelector<HTMLButtonElement>('.workspace-brand');
        target?.focus({ preventScroll: true });
      }
      if (denied) {
        pending.current = {};
        setValue(confirmed.current);
        return setIssue('denied');
      }
      // 保存期间可能又有新选择，只确认本次实际发送的字段。
      confirmed.current = { ...confirmed.current!, ...next };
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
    else {
      const active = document.activeElement;
      if (active?.matches('.dialog-language button')) focusDialogControl(active);
      setIssue(undefined);
      setAttempt(previous => previous + 1);
    }
  } };
}

export type AppearanceControlsProps = { appearance: ReturnType<typeof useAppearance> };

// Lucide Check，许可与 card-icons.tsx 相同。
export function CheckIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>;
}

export function AppearanceSaveError({ appearance }: AppearanceControlsProps) {
  const t = useMessages();
  if (appearance.issue === 'denied' && appearance.value) {
    return <div className="appearance-save-error" role="alert" data-project-navigation>{t.saveDenied}</div>;
  }
  if (appearance.issue !== 'write') return null;
  return <div className="appearance-save-error" role="alert" data-project-navigation>
    {t.unsaved}
    <button type="button" onClick={appearance.retry}>{t.retryAppearance}</button>
  </div>;
}

export function LanguageOptions({ save }: Pick<AppearanceControlsProps['appearance'], 'save'>) {
  const active = useContext(WorkspaceLanguage);
  const t = useMessages();
  return <div className="language-options" role="group" aria-label={t.interfaceLanguage}>
    {(['zh-CN', 'en'] as const).map(language => <button key={language} type="button" lang={language}
      aria-pressed={active === language} onMouseDown={event => event.preventDefault()} onClick={() => save({ language })}>
      {active === language && <CheckIcon />}{language === 'en' ? 'English' : '简体中文'}
    </button>)}
  </div>;
}

// showModal 会让外面的语言菜单失效，弹窗与导航共用保存队列和失败重试。
export const DialogAppearance = createContext<AppearanceControlsProps['appearance'] | null>(null);

export function DialogLanguage() {
  const appearance = useContext(DialogAppearance);
  const t = useMessages();
  if (!appearance) return null;
  return <section className="dialog-language" data-project-navigation>
    {appearance.issue === 'read' ? <p role="alert">{t.readFailed} <button type="button" onClick={appearance.retry}>{t.retry}</button></p>
      : appearance.issue === 'denied' && !appearance.value ? <p>{t.denied}</p>
      : appearance.value && appearance.issue !== 'denied' && <LanguageOptions save={appearance.save} />}
    <AppearanceSaveError appearance={appearance} />
  </section>;
}

export function AppearanceControls({ appearance: { value, issue, save, retry } }: AppearanceControlsProps) {
  const t = useMessages();
  if (issue === 'denied') return <p>{t.denied}</p>;
  return <>
    {value && <>
      <section data-setting="theme">
        <h4>{t.theme}</h4>
        <div className="theme-options" role="group" aria-label={t.theme}>
          {themes.map(id => <button key={id} type="button" data-skin={id} aria-pressed={value.theme === id}
            onClick={() => { if (value.theme !== id) save({ theme: id }); }}>
            <span aria-hidden="true" />{t[id]}{value.theme === id && <CheckIcon />}
          </button>)}
        </div>
      </section>
      <section data-setting="mode">
        <h4>{t.mode}</h4>
        <div className="theme-options" role="group" aria-label={t.mode}>
          {modes.map(id => <button key={id} type="button" data-mode={id} aria-pressed={value.mode === id}
            onClick={() => { if (value.mode !== id) save({ mode: id }); }}>
            {t[id]}{value.mode === id && <CheckIcon />}
          </button>)}
        </div>
      </section>
      <section data-setting="interfaceLanguage">
        <h4>{t.interfaceLanguage}</h4>
        <LanguageOptions save={save} />
      </section>
      <button data-setting="tooltips" className="settings-tooltips" type="button" role="switch" aria-label={t.tooltips} aria-checked={value.tooltips}
        onClick={() => save({ tooltips: !value.tooltips })}>
        {t.tooltips}<span>{value.tooltips ? t.on : t.off}{value.tooltips && <CheckIcon />}</span>
      </button>
      <section data-setting="reduceMotion">
        <h4>{t.accessibility}</h4>
        <div className="reading-controls">
          <label>{t.reduceMotion}
            <select value={value.reduceMotion ?? 'system'}
              onChange={event => save({ reduceMotion: event.target.value as WorkspaceAppearance['reduceMotion'] })}>
              <option value="system">{t.system}</option>
              <option value="always">{t.always}</option>
            </select>
          </label>
        </div>
      </section>
    </>}
    {issue === 'read' ? <p role="alert">{t.readFailed} <button type="button" onClick={retry}>{t.retry}</button></p>
      : !value && <p>{t.loading}</p>}
  </>;
}
