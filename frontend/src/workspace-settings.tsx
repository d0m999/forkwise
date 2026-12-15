import { useMessages } from './workspace-language';
import { useLayoutEffect, useState, type RefObject } from 'react';
import { AppearanceControls, AppearanceSaveError, CheckIcon, type AppearanceControlsProps } from './workspace-appearance';
import { ToolControls } from './connector-appearance';
import { changeDefaults, creationStyles, restoreStyle, type StyleTool } from './creation-styles';
import './workspace-settings.css';

function PrivacyNotice() {
  const t = useMessages();
  return <>
    <p>{t.localData}</p>
    <section>
      <h4>{t.processing}</h4>
      <p>{t.organize}</p>
      <p>{t.questions}</p>
      <p>{t.verification}</p>
    </section>
    <section>
      <h4>{t.consent}</h4>
      <p>{t.scope}</p>
      <p>{t.terms}</p>
    </section>
    <section>
      <h4>{t.retention}</h4>
      <p>{t.zdr}</p>
      <p>{t.store}<code>store: false</code>{t.monitoring}</p>
      <p className="settings-policies">
        <a href="https://openai.com/policies/services-agreement/" target="_blank" rel="noreferrer">OpenAI Services Agreement §4.2</a>
        <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noreferrer">{t.controls}</a>
      </p>
    </section>
    <section>
      <h4>{t.records}</h4>
      <p>{t.cost}</p>
    </section>
  </>;
}

function CanvasControls({ appearance: { value, issue, retry, save } }: AppearanceControlsProps) {
  const t = useMessages();
  if (issue === 'denied') return <p>{t.denied}</p>;
  if (issue === 'read') return <p role="alert">{t.readFailed} <button type="button" onClick={retry}>{t.retry}</button></p>;
  if (!value) return <p>{t.loading}</p>;
  return <>
    {(['toolLock', 'edgeAutoScroll', 'fullCardSelection', 'pasteAtCursor', 'canvasDots', 'alignmentSnap'] as const).map(key => {
      const enabled = value[key] ?? (key !== 'toolLock');
      return <button key={key} className="settings-tooltips" type="button" role="switch" aria-label={t[key]}
        aria-checked={enabled} onClick={() => save({ [key]: !enabled })}>
        {t[key]} {key === 'toolLock' && <kbd>Q</kbd>}<span>{enabled ? t.on : t.off}{enabled && <CheckIcon />}</span>
      </button>;
    })}
    <section>
      <h4>{t.inputDevice}</h4>
      <div className="theme-options" role="group" aria-label={t.inputDevice}>
        {(['auto', 'mouse', 'trackpad'] as const).map(inputDevice => {
          const selected = (value.inputDevice ?? 'auto') === inputDevice;
          return <button key={inputDevice} type="button" aria-pressed={selected}
            onClick={() => { if (!selected) save({ inputDevice }); }}>
            {t[inputDevice]}{selected && <CheckIcon />}
          </button>;
        })}
      </div>
    </section>
  </>;
}

function CreationStyleSettings({ appearance: { value, issue, retry, save } }: AppearanceControlsProps) {
  const t = useMessages();
  const [tool, setTool] = useState<StyleTool>('connector');
  if (issue === 'denied') return <p>{t.denied}</p>;
  if (issue === 'read') return <p role="alert">{t.readFailed} <button type="button" onClick={retry}>{t.retry}</button></p>;
  if (!value) return <p>{t.loading}</p>;
  return <div className="creation-style-settings">
    <p>{t.styleHelp}</p>
    <div className="theme-options" role="group" aria-label={t.creationStyles}>
      {(['connector', 'shape', 'pen', 'highlighter'] as const).map(id =>
        <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>
          {t.tools[id]}{tool === id && <CheckIcon />}
        </button>)}
    </div>
    <div className="connector-style-panel">
      <ToolControls tool={tool} full blocked={false} styles={creationStyles(value, true)}
        save={patch => save(changeDefaults(value, patch))} />
    </div>
    <button type="button" onClick={() => save(restoreStyle(value, tool))}>{t.restoreStyle}</button>
  </div>;
}

// 只登记已接通的页面。每组直接列出页面，宽窄布局共用同一份分类和选中项。
const groups = [
  { id: 'workspace', pages: [
    { id: 'privacy', Content: PrivacyNotice },
    { id: 'appearance', Content: AppearanceControls },
  ] },
  { id: 'editor', pages: [
    { id: 'canvasControls', Content: CanvasControls },
    { id: 'creationStyles', Content: CreationStyleSettings },
  ] },
] as const;
type SettingsPage = typeof groups[number]['pages'][number];
const pages = groups.flatMap<SettingsPage>(group => group.pages);

export function WorkspaceSettings({ dialog, narrow, close, quick, appearance }: AppearanceControlsProps & {
  quick: boolean;
  narrow: boolean;
  dialog: RefObject<HTMLDialogElement | null>;
  close: () => void;
}) {
  const t = useMessages();
  const [current, setCurrent] = useState(pages[0]!);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [dialog]);

  useLayoutEffect(() => {
    // 跨断点卸载原分类控件时，焦点随当前页转到新的分类控件。
    const element = dialog.current!;
    if (!element.contains(document.activeElement)) {
      element.querySelector<HTMLElement>('nav [aria-current], select')?.focus({ preventScroll: true });
    }
  }, [dialog, narrow]);

  function requestClose() {
    dialog.current?.close();
    close();
  }

  return <dialog ref={dialog} className="workspace-settings" data-quick={quick || undefined} data-project-navigation aria-labelledby="settings-title"
    onCancel={event => { event.preventDefault(); requestClose(); }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, select:enabled, input:enabled, a[href], [tabindex="0"]')]
        .filter(node => node.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }}>
    <header>
      <h2 id="settings-title">{quick ? t.preferences : t.settings}</h2>
      <button type="button" onClick={requestClose}>{t.close}</button>
      <AppearanceSaveError appearance={appearance} />
    </header>
    {quick ? <div className="quick-appearance">
      <AppearanceControls appearance={appearance} />
      {appearance.value && appearance.issue !== 'denied' && <CanvasControls appearance={appearance} />}
    </div> : <>
      {!narrow ? <nav aria-label={t.categories}>
        {groups.map(group => <section key={group.id}>
          <h3>{t[group.id]}</h3>
          {group.pages.map(page => <button key={page.id} type="button" aria-current={page === current ? 'page' : undefined}
            onClick={() => setCurrent(page)}>{t[page.id]}{page === current && <CheckIcon />}</button>)}
        </section>)}
      </nav> : <select aria-label={t.categories} value={current.id}
        onChange={event => setCurrent(pages.find(page => page.id === event.target.value)!)}>
        {groups.map(group => <optgroup key={group.id} label={t[group.id]}>
          {group.pages.map(page => <option key={page.id} value={page.id}>{t[page.id]}</option>)}
        </optgroup>)}
      </select>}
      <article key={current.id} tabIndex={0} aria-labelledby="settings-page">
        <h3 id="settings-page">{t[current.id]}</h3>
        <current.Content appearance={appearance} />
      </article>
    </>}
  </dialog>;
}
