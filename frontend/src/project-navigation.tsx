import { useLayoutEffect, useRef, useState } from 'react';
import type { Project } from './api';
import { NewProjectIcon } from './new-project';
import { WorkspaceBackup, type WorkspaceBackupProps } from './workspace-backup';

export function ProjectNavigation({ projects, activeProjectId, switchMessage, pinned, onPin, onClose, onSelect,
  disabled, creationUnavailable, empty, onCreate, guide, backup }: {
  projects: Project[];
  activeProjectId: string | undefined;
  switchMessage: string;
  pinned: boolean;
  onPin: () => void;
  onClose: () => void;
  onSelect: (id: string, row: HTMLButtonElement) => void;
  disabled: boolean;
  creationUnavailable: boolean;
  empty: boolean;
  onCreate: (source: HTMLButtonElement) => void;
  guide: { disabled: boolean; open: (source: HTMLButtonElement) => void } | undefined;
  backup: WorkspaceBackupProps | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const active = projects.find(project => project.id === activeProjectId);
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
    const nav = nameRow?.closest('aside');
    if (!panel || !tip || !label || !nameRow || !nav) return;
    // 浮层只滚动列表。全名提示独立定位，首尾行也不会被滚动区裁掉。
    const position = () => {
      const row = nameRow.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      tip.hidden = label.scrollWidth <= label.clientWidth || row.bottom <= bounds.top || row.top >= bounds.bottom;
      if (tip.hidden) return;
      const right = nav.getBoundingClientRect().right;
      tip.style.setProperty('--nav-edge', `${right}px`);
      tip.toggleAttribute('data-beside', innerWidth - right >= 160);
      if (tip.offsetHeight > innerHeight) tip.removeAttribute('data-beside');
      const height = tip.getBoundingClientRect().height;
      const top = tip.hasAttribute('data-beside') ? Math.min(row.top, innerHeight - height)
        : row.bottom + height <= innerHeight ? row.bottom : row.top - height;
      tip.style.top = `${Math.max(0, top)}px`;
    };
    const dismiss = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node)) setNameRow(null);
    };
    position();
    panel.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    window.addEventListener('pointermove', dismiss);
    return () => {
      panel.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
      window.removeEventListener('pointermove', dismiss);
    };
  }, [nameRow, fullName, activeProjectId]);
  useLayoutEffect(() => {
    const panel = list.current;
    const current = panel?.querySelector('[aria-current="true"]');
    if (!panel || !current) return;
    // The list can end on a half pixel. clientHeight rounds that edge up.
    const bounds = panel.getBoundingClientRect();
    const top = bounds.top + panel.clientTop;
    const bottom = bounds.bottom - panel.clientTop;
    const row = current.getBoundingClientRect();
    if (row.top < top) panel.scrollTop -= Math.ceil(top - row.top);
    else if (row.bottom > bottom) panel.scrollTop += Math.ceil(row.bottom - bottom);
  }, [active?.id, active?.name]);

  return <aside className="project-nav" id="project-navigation" aria-label="项目导航"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
        event.keyCode === 229 || (event.target as Element).closest('dialog')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <div className="nav-heading">
      <h2>研究项目</h2>
      <button type="button" aria-pressed={pinned} onClick={onPin}>保持展开</button>
    </div>
    <div className="project-nav-list" role="group" aria-label="项目列表" ref={list}>
      {empty && <p>还没有研究项目</p>}
      {projects.map(project => {
        const current = project.id === activeProjectId;
        let length = 6;
        while (length < project.id.length && projects.some(other =>
          other.id !== project.id && other.id.startsWith(project.id.slice(0, length)))) length++;
        return <button type="button" key={project.id} data-project-id={project.id} aria-disabled={disabled || undefined}
          aria-current={current}
          onMouseEnter={event => setNameRow(event.currentTarget)} onMouseLeave={() => setNameRow(null)}
          onFocus={event => setNameRow(event.currentTarget)} onBlur={() => setNameRow(null)}
          onClick={event => { if (!disabled) onSelect(project.id, event.currentTarget); }}>
          <span className="project-name">{project.name}</span>
          {current && <span className="project-current">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m20 6-11 11-5-5" />
            </svg>
            <span>当前</span>
          </span>}
          <small>{project.id.slice(0, length)}</small>
        </button>;
      })}
    </div>
    {fullName && <span role="tooltip" ref={tooltip} className="project-nav-hint">{fullName}</span>}
    <footer className="project-nav-footer">
      <button type="button" className="project-nav-create" aria-haspopup="dialog" disabled={disabled}
        aria-disabled={creationUnavailable || undefined} data-primary={empty || undefined}
        onClick={event => { if (!creationUnavailable) onCreate(event.currentTarget); }}>
        <NewProjectIcon />
        新建研究
      </button>
      {(guide || backup) && <section className="project-nav-workspace" aria-labelledby="project-nav-workspace">
        <h3 id="project-nav-workspace">工作台</h3>
        {guide && <button type="button" aria-haspopup="dialog" data-workspace-guide aria-disabled={guide.disabled}
          title={guide.disabled ? '结束当前操作后可查看引导' : undefined}
          onMouseDown={event => event.preventDefault()} onClick={event => guide.open(event.currentTarget)}>画布引导</button>}
        {backup && <WorkspaceBackup {...backup} />}
      </section>}
    </footer>
    {switchMessage && <div className="project-switch-error" role="alert">{switchMessage}</div>}
  </aside>;
}
