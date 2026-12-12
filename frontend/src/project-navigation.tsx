import { useLayoutEffect, useRef } from 'react';
import type { Project } from './api';
import { NewProjectIcon } from './new-project';
import { WorkspaceBackup, type WorkspaceBackupProps } from './workspace-backup';

export function ProjectNavigation({ projects, activeProjectId, pinned, onPin, onClose, onSelect,
  disabled, creationUnavailable, empty, onCreate, guide, backup }: {
  projects: Project[];
  activeProjectId: string | undefined;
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
      {projects.map(project => (
        <button type="button" key={project.id} data-project-id={project.id} aria-disabled={disabled || undefined}
          aria-current={project.id === activeProjectId}
          onClick={event => { if (!disabled) onSelect(project.id, event.currentTarget); }}>
          <span className="project-name" title={project.name}>{project.name}</span>
          <small>{project.id.slice(0, 6)}</small>
        </button>
      ))}
    </div>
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
  </aside>;
}
