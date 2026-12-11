import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api, type Project } from './api';
import { downloadBlob, exportFilename } from './download';
import { ImportPackage } from './import-package';
import type { ProjectDirectoryValue } from './project-directory-control';

type ExportKind = 'markdown' | 'image' | 'package';

const mebibytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const EXPORT_STEPS: Record<ExportKind, {
  label: string;
  busy: string;
  done: string;
  failed: string;
  extension: 'md' | 'png' | 'zip';
  load: (project: Project, image: () => Promise<Blob>) => Promise<{ blob: Blob; notice?: string }>;
}> = {
  markdown: {
    label: '下载可读摘要（Markdown）',
    busy: '正在生成可读摘要…',
    done: '可读摘要下载已开始',
    failed: '摘要生成失败，请重试；项目未修改',
    extension: 'md',
    load: async (project) => ({ blob: await api.readableSummary(project.id, project.revision) }),
  },
  image: {
    label: '下载画布图像（PNG）',
    busy: '正在生成画布图像…',
    done: '画布图像下载已开始',
    failed: '画布图像生成失败，请重试；项目未修改',
    extension: 'png',
    load: async (_project, image) => ({ blob: await image() }),
  },
  package: {
    label: '下载完整项目包（ZIP）',
    busy: '正在生成完整项目包…',
    done: '完整项目包下载已开始',
    failed: '完整项目包生成失败，请重试；项目未修改',
    extension: 'zip',
    load: async (project) => {
      const { blob, restorable, limit } = await api.fullPackage(project.id, project.revision);
      if (restorable) return { blob };
      return {
        blob,
        notice: `完整项目包 ${mebibytes(blob.size)}，超过本入口约 ${mebibytes(limit)} 的恢复上限；这份包能下载，但不能在这里导入恢复。`,
      };
    },
  },
};

export function ProjectMenu({ project, disabled, exportDisabled, report, image, open, onOpenChange,
  trigger, onRename, importDisabled, onImported, directory, directoryDisabled }: {
  project: Project | undefined;
  disabled: boolean;
  exportDisabled: boolean;
  report: (message: string, failed?: boolean) => void;
  image: () => Promise<Blob>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  onRename: () => void;
  importDisabled: boolean;
  onImported: (projectId: string, notice?: string) => Promise<void>;
  directory: ProjectDirectoryValue | undefined;
  directoryDisabled: boolean;
}) {
  const [view, setView] = useState<'main' | 'export'>('main');
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const exportEntry = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  function enabledItems() {
    return [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])') ?? [])]
      .filter(item => item.offsetParent !== null);
  }

  function focusItem(item: HTMLButtonElement | undefined) {
    if (!item) return;
    root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"][tabindex="0"]').forEach(candidate => {
      candidate.tabIndex = -1;
    });
    item.tabIndex = 0;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function closeAndFocus() {
    onOpenChange(false);
    setView('main');
    trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (open) focusItem(enabledItems()[0]);
  }, [open]);

  useEffect(() => {
    if (!open) { setView('main'); return; }
    report('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        onOpenChange(false);
        setView('main');
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (view === 'export') {
        setView('main');
        requestAnimationFrame(() => focusItem(exportEntry.current ?? undefined));
      } else closeAndFocus();
    };
    document.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open, view]);

  async function run(kind: ExportKind) {
    if (!project || exportDisabled || busy) return;
    const step = EXPORT_STEPS[kind];
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(kind);
    report(step.busy);
    try {
      const { blob, notice } = await step.load(project, image);
      if (notice) report(notice);
      downloadBlob(blob, exportFilename(project.name, project.revision, step.extension));
      if (!notice) report(step.done);
    } catch (error) {
      report(error instanceof Error ? error.message : step.failed, true);
    } finally {
      setBusy(null);
      requestAnimationFrame(() => {
        if ((document.activeElement === document.body || document.activeElement === document.documentElement) && returnFocus?.isConnected && returnFocus.offsetParent !== null)
          returnFocus.focus({ preventScroll: true });
      });
    }
  }

  const directoryLabel = !directory?.status ? '重新读取工作目录' : directory.status.state === 'missing' ? '重新选择文件夹' :
    directory.status.state === 'unbound' ? '选择工作文件夹' : '更换工作文件夹';

  return <div className="project-menu export-menu" ref={root} data-popover-root onKeyDown={event => {
    if (!open) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const controls = [...document.querySelectorAll<HTMLButtonElement>('.topbar button:not(:disabled)')]
        .filter(item => item.offsetParent !== null && item.tabIndex >= 0 && getComputedStyle(item).visibility !== 'hidden' && (!root.current?.contains(item) || item === trigger.current));
      const index = controls.indexOf(trigger.current!);
      const next = controls[Math.max(0, Math.min(controls.length - 1, index + (event.shiftKey ? -1 : 1)))];
      onOpenChange(false);
      setView('main');
      next?.focus({ preventScroll: true });
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = enabledItems();
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1 + items.length) % items.length : (index <= 0 ? items.length : index) - 1;
    focusItem(items[next]);
  }}>
    <button ref={trigger} type="button" className="project-menu-trigger" aria-label="项目菜单" title="项目菜单" aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => onOpenChange(!open)}>
      <span>项目</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <div id={menuId} className="project-menu-popover export-popover" hidden={!open}>
      <div role="menu" aria-label={view === 'export' ? '导出当前项目' : '项目菜单'} hidden={view !== 'main'}>
        {project && <section className="project-menu-section" aria-label="当前项目">
          <h2>当前项目</h2>
          <p className="project-menu-project-name" title={project.name}>{project.name}</p>
          <button type="button" role="menuitem" tabIndex={-1} aria-label="重命名当前项目" aria-disabled={disabled || undefined} onClick={() => {
            if (disabled) return;
            onOpenChange(false);
            onRename();
          }}>重命名</button>
        </section>}
        <section className="project-menu-section" aria-label="数据">
          <h2>数据</h2>
          <ImportPackage disabled={importDisabled} onImported={onImported} menuItem returnFocus={trigger} onOpen={() => onOpenChange(false)} />
          {project && <button ref={exportEntry} type="button" role="menuitem" tabIndex={-1} onClick={() => {
            setView('export');
            requestAnimationFrame(() => focusItem(enabledItems()[0]));
          }}>导出…</button>}
        </section>
        {project && directory && <section className="project-menu-section project-menu-directory" aria-label="工作目录">
          <h2>工作目录</h2>
          {directory.status?.binding?.path && <p className="project-directory-path" title={directory.status.binding.path}>{directory.status.binding.path}</p>}
          {directory.status?.state === 'missing' && <p className="project-directory-warning">找不到已绑定的工作目录，可重新选择文件夹。</p>}
          {directory.status?.state === 'unbound' && <p className="project-directory-warning">项目会话将使用所选文件夹作为工作目录。</p>}
          {(directory.error || directory.readError) && <p className="project-directory-warning">{directory.error || directory.readError}</p>}
          <button type="button" role="menuitem" tabIndex={-1} disabled={directoryDisabled}
            aria-disabled={directory.choosing || undefined} onClick={() => {
              if (!directory.choosing) void directory.choose();
            }}>
            {directory.choosing ? '正在选择…' : directoryLabel}
          </button>
        </section>}
      </div>
      <div role="menu" aria-label="导出当前项目" hidden={view !== 'export'}>
        <section className="project-menu-section export-description" aria-label="导出说明">
          <h2>导出当前项目</h2>
          <p>只导出当前已保存状态；未保存草稿不包含在内。</p>
          <p>摘要是可读文本，不含完整恢复数据或原件；图像呈现画布，不含完整正文，也不是备份。</p>
          <p>完整项目包包含已保存的数据和资源文件，可离开本机读取；它不是加密备份，导入时会新建一份独立研究。</p>
          {exportDisabled && <p role="note">当前有未保存内容，请先完成保存；导出只读取已保存状态。</p>}
        </section>
        {(['markdown', 'image', 'package'] as ExportKind[]).map(kind => <button
          key={kind} type="button" role="menuitem" tabIndex={-1}
          disabled={exportDisabled || !!busy} onClick={() => void run(kind)}>
          {busy === kind ? EXPORT_STEPS[kind].busy : EXPORT_STEPS[kind].label}
        </button>)}
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
          setView('main');
          requestAnimationFrame(() => focusItem(exportEntry.current ?? undefined));
        }}>返回项目菜单</button>
      </div>
    </div>
  </div>;
}
