import { WorkspaceBackup, type BackupProps } from './workspace-backup';
import { SettingsReset } from './settings-reset';
import { BoardSettings } from './board-typography';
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
      <h4 data-setting="processing" tabIndex={-1}>{t.processing}</h4>
      <p>{t.organize}</p>
      <p>{t.questions}</p>
      <p>{t.verification}</p>
    </section>
    <section>
      <h4 data-setting="consent" tabIndex={-1}>{t.consent}</h4>
      <p>{t.scope}</p>
      <p>{t.terms}</p>
    </section>
    <section>
      <h4 data-setting="retention" tabIndex={-1}>{t.retention}</h4>
      <p>{t.zdr}</p>
      <p>{t.store}<code>store: false</code>{t.monitoring}</p>
      <p className="settings-policies">
        <a href="https://openai.com/policies/services-agreement/" target="_blank" rel="noreferrer">OpenAI Services Agreement §4.2</a>
        <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noreferrer">{t.controls}</a>
      </p>
    </section>
    <section>
      <h4 data-setting="records" tabIndex={-1}>{t.records}</h4>
      <p>{t.cost}</p>
    </section>
  </>;
}

const switches = ['toolLock', 'edgeAutoScroll', 'fullCardSelection', 'pasteAtCursor', 'canvasDots', 'alignmentSnap'] as const;
const styleTools = ['connector', 'shape', 'pen', 'highlighter'] as const;

function CanvasControls({ appearance: { value, issue, retry, save } }: AppearanceControlsProps) {
  const t = useMessages();
  if (issue === 'denied') return <p>{t.denied}</p>;
  if (issue === 'read') return <p role="alert">{t.readFailed} <button type="button" onClick={retry}>{t.retry}</button></p>;
  if (!value) return <p>{t.loading}</p>;
  return <>
    {switches.map(key => {
      const enabled = value[key] ?? (key !== 'toolLock');
      return <button key={key} data-setting={key} className="settings-tooltips" type="button" role="switch" aria-label={t[key]}
        aria-checked={enabled} onClick={() => save({ [key]: !enabled })}>
        {t[key]} {key === 'toolLock' && <kbd>Q</kbd>}<span>{enabled ? t.on : t.off}{enabled && <CheckIcon />}</span>
      </button>;
    })}
    <section data-setting="inputDevice">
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

function CreationStyleSettings({ appearance: { value, issue, retry, save }, tool, setTool }: AppearanceControlsProps & {
  tool: StyleTool;
  setTool: (tool: StyleTool) => void;
}) {
  const t = useMessages();
  if (issue === 'denied') return <p>{t.denied}</p>;
  if (issue === 'read') return <p role="alert">{t.readFailed} <button type="button" onClick={retry}>{t.retry}</button></p>;
  if (!value) return <p>{t.loading}</p>;
  return <div className="creation-style-settings">
    <p>{t.styleHelp}</p>
    <div className="theme-options" role="group" aria-label={t.creationStyles}>
      {styleTools.map(id =>
        <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>
          {t.tools[id]}{tool === id && <CheckIcon />}
        </button>)}
    </div>
    <div className="connector-style-panel">
      <ToolControls tool={tool} full blocked={false} styles={creationStyles(value, true)}
        save={patch => save(changeDefaults(value, patch))} />
    </div>
    <button type="button" data-setting="restoreStyle" onClick={() => save(restoreStyle(value, tool))}>{t.restoreStyle}</button>
  </div>;
}

function shortcutRows(t: ReturnType<typeof useMessages>, term: string) {
  const mod = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl';
  const names = t.shortcutNames;
  const rows = [
    { key: 'lock', name: t.toolLock, keys: 'Q', context: t.canvasIdle },
    { key: 'pan', name: names.pan, keys: t.spaceKey, context: t.dragCanvas },
    { key: 'group', name: names.group, keys: mod + ' + G', context: t.multiSelection },
    { key: 'ungroup', name: names.ungroup, keys: mod + ' + Shift + G', context: t.selectedGroup },
    { key: 'find', name: names.find, keys: mod + ' + F', context: t.boardFocus },
    { key: 'search', name: t.search, keys: mod + ' + K', context: t.outsideInput },
    { key: 'undo', name: names.undo, keys: mod + ' + Z', context: t.canvasIdle },
    { key: 'redo', name: names.redo, keys: mod + ' + Shift + Z', context: t.canvasIdle },
    { key: 'copy', name: t.copy, keys: mod + ' + C', context: t.selectedObjects },
    { key: 'cut', name: names.cut, keys: mod + ' + X', context: t.selectedObjects },
    { key: 'duplicate', name: names.duplicate, keys: mod + ' + D', context: t.selectedObjects },
    { key: 'bold', name: names.bold, keys: mod + ' + B', context: t.boardText },
    { key: 'italic', name: names.italic, keys: mod + ' + I', context: t.boardText },
    { key: 'underline', name: names.underline, keys: mod + ' + U', context: t.boardText },
    { key: 'link', name: names.link, keys: mod + ' + K', context: t.boardText },
  ];
  const normalize = (keys: string) => keys.toLowerCase().replace(/[+\s]/g, '')
    .replace(/command|cmd|control|ctrl|meta|⌘/g, '⌘').replace('⇧', 'shift').replace('空格', 'space');
  const key = normalize(term);
  return rows.filter(row => row.name.toLowerCase().includes(term) ||
    (key && normalize(row.keys).includes(key)));
}

function Shortcuts({ filter, setFilter }: { filter: string; setFilter: (value: string) => void }) {
  const t = useMessages();
  const rows = shortcutRows(t, filter.trim().toLowerCase());
  return <>
    <input type="search" placeholder={t.searchShortcuts} aria-label={t.searchShortcuts}
      value={filter} onChange={event => setFilter(event.target.value)} />
    {!rows.length ? <p role="status">{t.noShortcuts}</p> :
      <table className="settings-shortcuts" aria-label={t.shortcuts}>
        <tbody>{rows.map(row => <tr key={row.key} data-setting={row.key} tabIndex={-1}>
          <th scope="row">{row.name}</th><td><kbd>{row.keys}</kbd></td><td>{row.context}</td>
        </tr>)}</tbody>
      </table>}
  </>;
}

// 只登记已接通的页面。每组直接列出页面，宽窄布局共用同一份分类和选中项。
const codeItems = ['codeNumbers', 'codeSize', 'codeTab'] as const;
const groups = [
  { id: 'workspace', pages: [
    { id: 'privacy', Content: PrivacyNotice, items: ['processing', 'consent', 'retention', 'records'] },
    { id: 'shortcuts' },
    { id: 'backup', items: ['backup'] },
    { id: 'appearance', Content: AppearanceControls, items: ['theme', 'mode', 'interfaceLanguage', 'tooltips', 'reduceMotion'] },
  ] },
  { id: 'editor', pages: [
    { id: 'writingBoard', Content: BoardSettings, items: ['bodyFont', 'bodySize', 'bodyLineHeight', 'boardWidth', ...codeItems] },
    { id: 'canvasControls', Content: CanvasControls, items: [...switches, 'inputDevice'] },
    { id: 'creationStyles', Content: CreationStyleSettings },
  ] },
] as const;
type SettingsPage = typeof groups[number]['pages'][number];
const pages = groups.flatMap<SettingsPage>(group => group.pages);

type SettingResult = { page: SettingsPage; key: string; name: string; path: string; tool?: StyleTool };

function searchSettings(t: ReturnType<typeof useMessages>, term: string, available: boolean) {
  const results: SettingResult[] = [];
  const shortcuts: SettingResult[] = [];
  if (!term) return results;
  for (const group of groups) for (const page of group.pages) {
    const path = t[group.id] + ' › ' + t[page.id];
    if (page.id === 'shortcuts') {
      for (const row of shortcutRows(t, path.toLowerCase().includes(term) ? '' : term)) {
        shortcuts.push({ page, key: row.key, name: row.name + ' · ' + row.keys, path });
      }
      continue;
    }
    if (!available && page.id !== 'privacy' && page.id !== 'backup') continue;
    if (page.id !== 'creationStyles') {
      for (const key of page.items) results.push({ page, key, name: t[key],
        path: page.id === 'writingBoard' ? path + ' › ' + (codeItems.some(item => item === key) ? t.codeBlocks : t.reading) : path });
      continue;
    }
    for (const tool of styleTools) {
      const specific = tool === 'connector'
        ? ['lineColor', 'dash', 'straight', 'elbow', 'curve', 'startMarker', 'endMarker', 'reverse'] as const
        : tool === 'shape' ? ['fillColor', 'noFill', 'strokeColor'] as const : ['lineColor'] as const;
      for (const key of [...specific, 'opacity', 'lineWidth', 'restoreStyle'] as const) {
        const name = key === 'startMarker' || key === 'endMarker' ? t[key] + t.marker : t[key];
        results.push({ page, key, name, path: path + ' › ' + t.tools[tool], tool });
      }
    }
  }
  const settings = results.filter(item => (item.name + ' ' + item.path).toLowerCase().includes(term));
  // 同名时保留原设置项的回车定位，按键查找优先于名称中的局部匹配。
  return [...settings.filter(item => item.name.toLowerCase() === term), ...shortcuts,
    ...settings.filter(item => item.name.toLowerCase() !== term)];
}

export function WorkspaceSettings({ dialog, narrow, close, quick, initialPage, backup, appearance }: AppearanceControlsProps & {
  quick: boolean;
  initialPage: 'privacy' | 'writingBoard' | 'backup';
  backup: BackupProps;
  narrow: boolean;
  dialog: RefObject<HTMLDialogElement | null>;
  close: () => void;
}) {
  const t = useMessages();
  const [current, setCurrent] = useState<SettingsPage>(() => pages.find(page => page.id === initialPage)!);
  const [backupBusy, setBackupBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState('');
  const [tool, setTool] = useState<StyleTool>('connector');
  const term = query.trim().toLowerCase();
  const available = !!appearance.value && appearance.issue !== 'denied' && appearance.issue !== 'read';
  const results = searchSettings(t, term, available);

  function navigate(page: SettingsPage, result?: SettingResult) {
    if (page !== current || result?.tool) setTool(result?.tool ?? 'connector');
    if (page !== current || result) setFilter('');
    setCurrent(page);
    setQuery('');
    setTarget(result?.key ?? '');
  }

  useLayoutEffect(() => {
    if (!target) return;
    const row = dialog.current?.querySelector<HTMLElement>(`article [data-setting="${target}"]`);
    if (!row) return;
    row.classList.add('setting-match');
    (row.querySelector<HTMLElement>('button, select, input') ?? row).focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
    return () => row.classList.remove('setting-match');
  }, [dialog, target]);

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
    if (backupBusy) return;
    dialog.current?.close();
    close();
  }

  return <dialog ref={dialog} className="workspace-settings" data-quick={quick || undefined} data-project-navigation aria-labelledby="settings-title"
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      requestClose();
    }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== 'Tab') return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, select:enabled, input:enabled, a[href], [tabindex="0"]')]
        .filter(node => node.getClientRects().length && !node.closest('[inert]'));
      const first = stops[0], last = stops.at(-1);
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }}>
    <header>
      <h2 id="settings-title">{quick ? t.preferences : t.settings}</h2>
      <button type="button" aria-disabled={backupBusy || undefined} onClick={requestClose}>{t.close}</button>
      {current.id !== 'backup' && <AppearanceSaveError appearance={appearance} />}
    </header>
    {quick ? <div className="quick-appearance">
      <AppearanceControls appearance={appearance} />
      {appearance.value && appearance.issue !== 'denied' && <CanvasControls appearance={appearance} />}
    </div> : <>
      <nav inert={backupBusy} aria-label={t.categories} onKeyDown={event => {
        if (!term || event.nativeEvent.isComposing || event.keyCode === 229) return;
        const input = event.currentTarget.querySelector('input')!;
        if (event.key === 'Escape') {
          event.preventDefault();
          setQuery('');
          input.focus();
        } else if (event.key === 'Enter' && event.target === input && results[0]) {
          event.preventDefault();
          navigate(results[0].page, results[0]);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const stops: HTMLElement[] = [input, ...event.currentTarget.querySelectorAll('button')];
          const next = stops.indexOf(event.target as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1);
          stops[(next + stops.length) % stops.length]?.focus();
        }
      }}>
        <input type="search" placeholder={t.searchSettings} aria-label={t.searchSettings}
          value={query} onChange={event => { setTarget(''); setQuery(event.target.value); }} />
        {term ? <div className="settings-results">
          {!results.length && <p role="status">{t.noSettings}</p>}
          {results.map(result => <button key={result.page.id + ':' + result.tool + ':' + result.key}
            type="button" onClick={() => navigate(result.page, result)}>
            {result.name}<small>{result.path}</small>
          </button>)}
        </div> : !narrow ? <div>
          {groups.map(group => <section key={group.id}>
            <h3>{t[group.id]}</h3>
            {group.pages.map(page => <button key={page.id} type="button" aria-current={page === current ? 'page' : undefined}
              onClick={() => navigate(page)}>{t[page.id]}{page === current && <CheckIcon />}</button>)}
          </section>)}
        </div> : <select aria-label={t.categories} value={current.id}
          onChange={event => navigate(pages.find(page => page.id === event.target.value)!)}>
          {groups.map(group => <optgroup key={group.id} label={t[group.id]}>
            {group.pages.map(page => <option key={page.id} value={page.id}>{t[page.id]}</option>)}
          </optgroup>)}
        </select>}
      </nav>
      <article key={current.id} tabIndex={0} aria-labelledby="settings-page">
        <h3 id="settings-page" data-setting={current.id === 'backup' ? 'backup' : undefined}
          tabIndex={current.id === 'backup' ? -1 : undefined}>{t[current.id]}</h3>
        {current.id === 'shortcuts'
          ? <Shortcuts filter={filter} setFilter={value => { setTarget(''); setFilter(value); }} />
          : current.id === 'backup' ? <WorkspaceBackup {...backup} onBusy={setBackupBusy} returnToWorkspace={requestClose} />
          : <current.Content appearance={appearance} tool={tool} setTool={id => { setTarget(''); setTool(id); }} />}
        {available && current.id !== 'privacy' && current.id !== 'shortcuts' && current.id !== 'backup' &&
          <SettingsReset page={current.id} appearance={appearance} />}
      </article>
    </>}
  </dialog>;
}
