import { useMessages, WorkspaceLanguage } from './workspace-language';
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Project } from './api';
import { LanguageOptions, type AppearanceControlsProps } from './workspace-appearance';
import { projectShortId } from './project-tabs';
import { NewProjectIcon } from './new-project';

type WorkspaceAction = { disabled: boolean; open: (source: HTMLButtonElement) => void };

function revealInPanel(panel: HTMLDivElement, current: HTMLButtonElement) {
  // 列表底边可能落在半像素处，clientHeight 会向上取整。
  const bounds = panel.getBoundingClientRect();
  const top = bounds.top + panel.clientTop;
  const bottom = bounds.bottom - panel.clientTop;
  const row = current.getBoundingClientRect();
  if (row.top < top) panel.scrollTop -= Math.ceil(top - row.top);
  else if (row.bottom > bottom) panel.scrollTop += Math.ceil(row.bottom - bottom);
}

export function ProjectNavigation({ projects, activeProjectId, switchMessage, pinned, onPin, onClose, onSelect,
  mobile, onMobileActive, disabled, creationUnavailable, preserveFocus, empty, onCreate, settings, guide, backup, enterFocus, appearance, appearanceError }: AppearanceControlsProps & {
  projects: Project[];
  activeProjectId: string | undefined;
  switchMessage: string;
  pinned: boolean;
  mobile: boolean;
  onMobileActive: () => void;
  onPin: () => void;
  onClose: (returnFocus: boolean) => void;
  onSelect: (id: string, row: HTMLButtonElement) => void;
  disabled: boolean;
  creationUnavailable: boolean;
  preserveFocus: boolean;
  empty: boolean;
  onCreate: (source: HTMLButtonElement) => void;
  appearanceError: ReactNode;
  enterFocus: (() => void) | undefined;
  settings: WorkspaceAction | undefined;
  guide: WorkspaceAction | undefined;
  backup: WorkspaceAction | undefined;
}) {
  const t = useMessages();
  const english = useContext(WorkspaceLanguage) === 'en';
  const navigation = useRef<HTMLDivElement>(null);
  function revealRow(panel: HTMLDivElement, current: HTMLButtonElement) {
    revealInPanel(panel, current);
    // 矮窗的导航本身也能滚动。列表滚完后按焦点行的新位置调整外层。
    if (current === document.activeElement && navigation.current) revealInPanel(navigation.current, current);
  }
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const languageButton = useRef<HTMLButtonElement>(null);
  function closeLanguages() {
    if (document.activeElement?.closest('.project-nav .language-options')) {
      languageButton.current?.focus({ preventScroll: true });
    }
    setLanguagesOpen(false);
  }
  useLayoutEffect(() => {
    if (languagesOpen && appearance.issue === 'denied') closeLanguages();
  }, [languagesOpen, appearance.issue]);
  const create = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const active = projects.find(project => project.id === activeProjectId);
  const [focusedId, setFocusedId] = useState<string>();
  const tabStop = projects.find(project => project.id === focusedId) ?? active ?? projects[0];
  useLayoutEffect(() => {
    const nav = navigation.current!;
    if (!mobile) return;
    const background: HTMLElement[] = [];
    // 包含挂在 body 的画布工具。原生对话框由 showModal() 管理。
    for (let branch: HTMLElement = nav; branch.parentElement && branch !== document.body; branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling instanceof HTMLElement && sibling !== branch && !(sibling instanceof HTMLDialogElement) && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    return () => { for (const sibling of background) sibling.inert = false; };
  }, [mobile]);
  useLayoutEffect(() => {
    const nav = navigation.current!;
    const activate = () => {
      if (document.querySelector('dialog:modal')) return;
      if (mobile) onMobileActive();
      if (nav.contains(document.activeElement)) return;
      // 鼠标查看非模态导航时，保留编辑焦点、引导返回位置和正在交接的页签焦点。
      if (!mobile && preserveFocus && !document.activeElement?.matches('[aria-controls="project-navigation"], .project-overflow')) return;
      const row = list.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]');
      const close = mobile ? nav.querySelector<HTMLButtonElement>('.nav-heading button')
        : document.querySelector<HTMLButtonElement>('[aria-controls="project-navigation"]');
      (row ?? (!disabled && !creationUnavailable ? create.current : close))?.focus({ preventScroll: true });
    };
    // 缩到手机时，已打开的原生对话框仍在最上层。它可能先卸载再派发 close。
    const dialog = mobile && document.querySelector('dialog:modal');
    if (!dialog) return activate();
    dialog.addEventListener('close', activate, { once: true });
    return () => dialog.removeEventListener('close', activate);
  }, [mobile]);
  const [nameRow, setNameRow] = useState<HTMLButtonElement | null>(null);
  const fullName = projects.find(project => project.id === nameRow?.dataset.projectId)?.name;
  const tooltip = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (switchMessage) setNameRow(null);
  }, [switchMessage]);
  useLayoutEffect(() => {
    const panel = list.current;
    const tip = tooltip.current;
    const label = nameRow?.querySelector<HTMLElement>('.project-name');
    const nav = navigation.current;
    if (!panel || !tip || !label || !nameRow || !nav) return;
    // 全名提示独立定位，仅跟随列表和导航内仍可见的项目行。
    const position = () => {
      const row = nameRow.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const outer = nav.getBoundingClientRect();
      const visibleTop = Math.max(bounds.top, outer.top + nav.clientTop);
      const visibleBottom = Math.min(bounds.bottom, outer.bottom - nav.clientTop);
      tip.hidden = label.scrollWidth <= label.clientWidth || row.bottom <= visibleTop || row.top >= visibleBottom;
      if (tip.hidden) return;
      const right = outer.right;
      tip.style.setProperty('--nav-edge', `${right}px`);
      tip.toggleAttribute('data-beside', innerWidth - right >= 160);
      if (tip.offsetHeight > innerHeight) tip.removeAttribute('data-beside');
      const height = tip.getBoundingClientRect().height;
      const lastBottom = panel.lastElementChild!.getBoundingClientRect().bottom;
      const top = tip.hasAttribute('data-beside') ? Math.min(row.top, innerHeight - height)
        : lastBottom + height <= visibleBottom ? lastBottom
        : row.bottom + height <= innerHeight ? row.bottom : row.top - height;
      tip.style.top = `${Math.max(0, top)}px`;
    };
    const dismiss = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node)) setNameRow(null);
    };
    position();
    panel.addEventListener('scroll', position);
    nav.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    window.addEventListener('pointermove', dismiss);
    return () => {
      panel.removeEventListener('scroll', position);
      nav.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
      window.removeEventListener('pointermove', dismiss);
    };
  }, [nameRow, fullName, activeProjectId, mobile, projects.length]);
  useLayoutEffect(() => {
    const panel = list.current;
    const current = panel?.querySelector<HTMLButtonElement>('button[tabindex="0"]');
    if (!panel || !current) return;
    revealRow(panel, current);
    const observer = new ResizeObserver(() => {
      if (current === document.activeElement) revealRow(panel, current);
    });
    observer.observe(panel);
    if (navigation.current) observer.observe(navigation.current);
    return () => observer.disconnect();
  }, [tabStop?.id, tabStop?.name, mobile, switchMessage]);

  return <div ref={navigation} className="project-nav" id="project-navigation" data-project-navigation aria-label={t.navigation}
    role={mobile ? 'dialog' : 'complementary'} aria-modal={mobile || undefined} tabIndex={mobile ? -1 : undefined}
    onFocus={event => {
      if (!event.target.closest('[data-language], .language-options')) setLanguagesOpen(false);
    }}
    onPointerDown={event => {
      if (languagesOpen && !(event.target as Element).closest('[data-language], .language-options')) closeLanguages();
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        (event.target as Element).closest('dialog')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (languagesOpen) {
          setLanguagesOpen(false);
          languageButton.current?.focus({ preventScroll: true });
        } else onClose(true);
      } else if (event.key === 'Tab' && mobile) {
        const stops = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
          .filter(button => button.tabIndex >= 0 && !button.closest('dialog'));
        const first = stops[0], last = stops.at(-1);
        if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      } else if (event.key === 'Tab' && !pinned) {
        // 让浏览器先选中相邻控件。打开子对话框、鼠标移焦均不触发此收起。
        const nav = event.currentTarget;
        requestAnimationFrame(() => {
          if (nav.isConnected && !nav.contains(document.activeElement) && !document.querySelector('dialog:modal')) onClose(false);
        });
      }
    }}>
    <div className="nav-heading">
      <h2 aria-label={t.projects}><span>{t.projects}</span>{english && <span className="nav-short">Projects</span>}</h2>
      {mobile ? <button type="button" aria-label={t.closeNavigation} onClick={() => onClose(true)}>{t.close}</button>
        : <button type="button" aria-pressed={pinned} onClick={onPin}>{t.keepOpen}</button>}
    </div>
    {appearanceError}
    <div className="project-nav-list" role="group" aria-label={t.list} ref={list} onKeyDown={event => {
      const key = event.key;
      if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home' && key !== 'End') return;
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const rows = [...event.currentTarget.querySelectorAll('button')];
      const index = rows.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      const next = key === 'Home' ? 0 : key === 'End' ? rows.length - 1
        : (index + (key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
      if (next === index) revealRow(event.currentTarget, rows[index]!);
      else rows[next]?.focus();
    }}>
      {empty && <p>{t.empty}</p>}
      {projects.map(project => {
        const current = project.id === activeProjectId;
        return <button type="button" key={project.id} data-project-id={project.id} aria-disabled={disabled || undefined}
          aria-current={current} tabIndex={project === tabStop ? 0 : -1}
          onMouseEnter={event => setNameRow(event.currentTarget)} onMouseLeave={() => setNameRow(null)}
          onFocus={event => {
            // 导航内 Shift+Tab 返回同一行时只校正外层，弹窗关闭时的临时还焦保留列表滚动位置。
            const nav = navigation.current;
            if (project === tabStop && nav?.contains(event.relatedTarget) && nav.scrollHeight > nav.clientHeight) {
              revealInPanel(nav, event.currentTarget);
            }
            setFocusedId(project.id);
            setNameRow(event.currentTarget);
          }} onBlur={() => setNameRow(null)}
          onClick={event => { if (!disabled) onSelect(project.id, event.currentTarget); }}>
          <span className="project-name">{project.name}</span>
          {current && <span className="project-current">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m20 6-11 11-5-5" />
            </svg>
            <span>{t.current}</span>
          </span>}
          <small>{projectShortId(project.id, projects)}</small>
        </button>;
      })}
    </div>
    {fullName && <span role="tooltip" ref={tooltip} className="project-nav-hint">{fullName}</span>}
    <footer className="project-nav-footer">
      <button ref={create} type="button" className="project-nav-create" aria-label={t.newProject} aria-haspopup="dialog" disabled={disabled}
        aria-disabled={creationUnavailable || undefined} data-primary={empty || undefined}
        onClick={event => { if (!creationUnavailable) onCreate(event.currentTarget); }}>
        <NewProjectIcon />
        <span>{t.newProject}</span>
      </button>
      {(settings || guide || backup || enterFocus) && <section className="project-nav-workspace" aria-labelledby="project-nav-workspace">
        <h3 id="project-nav-workspace">{t.workspace}</h3>
        {settings && <button type="button" aria-haspopup="dialog" aria-disabled={settings.disabled} data-workspace-settings
          title={settings.disabled ? t.beforeSettings : undefined}
          onMouseDown={event => event.preventDefault()} onClick={event => { if (!settings.disabled) settings.open(event.currentTarget); }}>
          {t.settings}
        </button>}
        {settings && <button type="button" aria-haspopup="dialog" aria-disabled={settings.disabled} data-workspace-settings data-quick-preferences aria-label={t.preferences}
          title={settings.disabled ? t.beforePreferences : undefined}
          onMouseDown={event => event.preventDefault()} onClick={event => { if (!settings.disabled) settings.open(event.currentTarget); }}>
          <span>{t.preferences}</span>{english && <span className="nav-short">Prefs</span>}
        </button>}
        {settings && <button type="button" ref={languageButton} data-language aria-expanded={languagesOpen}
          aria-disabled={!appearance.value || appearance.issue === 'denied'}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (languagesOpen) closeLanguages();
            else if (appearance.value && appearance.issue !== 'denied') setLanguagesOpen(true);
          }}>
          {t.language}
        </button>}
        {settings && languagesOpen && <LanguageOptions save={appearance.save} />}
        {enterFocus && <button type="button" aria-label={t.focusMode} data-enter-focus
          onMouseDown={event => event.preventDefault()} onClick={enterFocus}>
          <span>{t.focusMode}</span>{english && <span className="nav-short">Focus</span>}
        </button>}
        {guide && <button type="button" aria-haspopup="dialog" data-workspace-guide aria-label={t.guide} aria-disabled={guide.disabled}
          title={guide.disabled ? t.beforeGuide : undefined}
          onMouseDown={event => event.preventDefault()} onClick={event => guide.open(event.currentTarget)}><span>{t.guide}</span>{english && <span className="nav-short">Guide</span>}</button>}
        {backup && <button type="button" aria-haspopup="dialog" aria-disabled={backup.disabled} data-workspace-backup aria-label={t.backup}
          title={backup.disabled ? t.beforeBackup : undefined}
          onMouseDown={event => event.preventDefault()} onClick={event => { if (!backup.disabled) backup.open(event.currentTarget); }}>
          <span>{t.backup}</span>{english && <span className="nav-short">Backup</span>}
        </button>}
      </section>}
    </footer>
    {switchMessage && <div className="project-switch-error" role="alert">{switchMessage}</div>}
  </div>;
}
