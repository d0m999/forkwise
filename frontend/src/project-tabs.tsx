import { useMessages } from './workspace-language';
import { useTooltips } from './workspace-appearance';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Project } from './api';

export function projectShortId(id: string, projects: Project[]) {
  let length = 6;
  while (length < id.length && projects.some(other =>
    other.id !== id && other.id.startsWith(id.slice(0, length)))) length++;
  return id.slice(0, length);
}

export function ProjectTabs({ projects, activeProjectId, disabled, compact, containerRef, onSelect, onMore }: {
  projects: Project[];
  activeProjectId: string | undefined;
  disabled: boolean;
  compact: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  onSelect: (projectId: string) => void;
  onMore: () => void;
}) {
  const t = useMessages();
  const tooltips = useTooltips();
  const measure = useRef<HTMLDivElement>(null);
  const overflow = useRef<HTMLButtonElement>(null);
  const projectSignature = projects.map(project => `${project.id}\n${project.name}`).join('\0');
  const [focusedTabId, setFocusedTabId] = useState<string>();
  const [visibleIds, setVisibleIds] = useState<string[]>(() => projects.map(project => project.id));
  const overflowCount = projects.length - visibleIds.length;
  const visible = new Set(visibleIds);
  const tabStopId = focusedTabId && visible.has(focusedTabId) ? focusedTabId :
    visible.has(activeProjectId ?? '') ? activeProjectId : visibleIds[0];

  useLayoutEffect(() => {
    const tabs = containerRef.current;
    const ruler = measure.current;
    if (!tabs || !ruler) return;
    const calculate = () => {
      const widths = new Map([...ruler.querySelectorAll<HTMLElement>('[data-project-id]')]
        .map(item => [item.dataset.projectId!, item.getBoundingClientRect().width]));
      const gap = parseFloat(getComputedStyle(tabs).columnGap) || 0;
      const overflowWidth = overflow.current ? overflow.current.getBoundingClientRect().width +
        (parseFloat(getComputedStyle(tabs.parentElement!).columnGap) || 0) : 0;
      const allTabsWidth = [...widths.values()].reduce((total, width) => total + width, 0) + gap * Math.max(0, projects.length - 1);
      // 页签和间距可能合计为小数。clientWidth 取整后会反复增删溢出按钮。
      const tabWidth = tabs.getBoundingClientRect().width;
      const fullWidth = tabWidth + overflowWidth;
      const available = allTabsWidth <= fullWidth ? fullWidth : tabWidth;
      const active = projects.find(project => project.id === activeProjectId);
      const ids: string[] = [];
      let used = 0;
      if (active) {
        ids.push(active.id);
        used = widths.get(active.id) ?? 0;
      }
      if (!compact) {
        for (const project of projects) {
          if (project.id === activeProjectId) continue;
          const width = widths.get(project.id) ?? 0;
          if (used > 0 && used + gap + width > available) continue;
          if (used === 0 && width > available) continue;
          ids.push(project.id);
          used += (used > 0 ? gap : 0) + width;
        }
      }
      const next = projects.filter(project => ids.includes(project.id)).map(project => project.id);
      const focused = document.activeElement as HTMLElement | null;
      setVisibleIds(current => current.length === next.length && current.every((id, index) => id === next[index]) ? current : next);
      if (focused?.dataset.projectId && tabs.contains(focused) && !next.includes(focused.dataset.projectId)) {
        requestAnimationFrame(() => {
          if (focused.isConnected || document.activeElement !== document.body) return;
          const activeTab = tabs.querySelector<HTMLElement>('[aria-selected="true"]') ?? tabs.querySelector<HTMLElement>('[role="tab"]');
          activeTab?.focus({ preventScroll: true });
        });
      }
    };
    calculate();
    const observer = new ResizeObserver(calculate);
    observer.observe(tabs);
    observer.observe(ruler);
    return () => observer.disconnect();
  }, [projectSignature, activeProjectId, compact, containerRef]);

  return <>
    <div className="project-tabs" ref={containerRef} role="tablist" aria-label={t.projects} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTabId(undefined);
    }} onKeyDown={event => {
      const key = event.key;
      if (key !== 'Home' && key !== 'End' && key !== 'ArrowLeft' && key !== 'ArrowRight') return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.defaultPrevented || disabled) return;
      const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      const current = tabs.indexOf(event.target as HTMLButtonElement);
      if (current === -1) return;
      const next = { Home: 0, End: tabs.length - 1, ArrowLeft: (current + tabs.length - 1) % tabs.length, ArrowRight: (current + 1) % tabs.length }[key];
      event.preventDefault();
      tabs[next]?.focus({ preventScroll: true });
    }}>
      {projects.filter(project => visible.has(project.id)).map(project => {
        const selected = project.id === activeProjectId;
        const duplicate = projects.some(other => other.id !== project.id && other.name === project.name);
        return <button role="tab" key={project.id} data-project-id={project.id}
          aria-selected={selected} aria-controls="project-canvas" aria-disabled={disabled || undefined}
          tabIndex={project.id === tabStopId ? 0 : -1} onFocus={() => setFocusedTabId(project.id)}
          onClick={() => { if (!disabled) onSelect(project.id); }}
          title={duplicate ? `${project.name} · ${project.id}` : project.name}>
          <span className="project-name">{project.name}</span>
          {duplicate && <small>{projectShortId(project.id, projects)}</small>}
        </button>;
      })}
    </div>
    <div className="project-tab-measure" ref={measure} aria-hidden="true">
      {projects.map(project => {
        const duplicate = projects.some(other => other.id !== project.id && other.name === project.name);
        return <button key={project.id} data-project-id={project.id} aria-selected={project.id === activeProjectId} tabIndex={-1}>
          <span className="project-name">{project.name}</span>{duplicate && <small>{projectShortId(project.id, projects)}</small>}
        </button>;
      })}
    </div>
    {overflowCount > 0 && <button ref={overflow} type="button" className="project-overflow" aria-label={`${t.moreProjects} ${overflowCount}`} title={tooltips ? `${t.moreProjects} ${overflowCount}` : undefined}
      onClick={onMore}><span className="topbar-full-label">{t.moreProjects} {overflowCount}</span><span className="topbar-short-label">{t.more}</span></button>}
  </>;
}
