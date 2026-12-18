import { recoveryPrefix as workspaceRecoveryPrefix } from './workspace-recovery';
import { useContext, useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../../backend/src/mapping/contracts';
import type { ImportPreview } from '../../backend/src/mapping/package-import';
import { UNKNOWN_RESULT_CODES } from '../../backend/src/mapping/recovery-contract';
import { MappingError } from './api';
import { failureLine, ImportScope } from './import-package';
import { ProjectDirectoryField } from './project-directory-field';
import { workspaceError } from './workspace-error';
import { WorkspaceLanguage } from './workspace-language';
import { WorkspaceProjectDialog } from './workspace-project-dialog';
import type { ProjectIdentity } from './workspace-backup';
import type { ReviewProps } from './workspace-restore';

type Preview = ImportPreview & { digest: string; proof: string; currentProjects: ProjectIdentity[]; bytes: number; limit: number };

export function WorkspaceRetrieve({ project, createdAt, request, close, onUnauthorized, onRetrieved }:
  Omit<ReviewProps, 'blocked' | 'reviewing' | 'projects'> & { project: ReviewProps['projects'][number] }) {
  const language = useContext(WorkspaceLanguage);
  const en = language === 'en';
  const title = en ? 'Retrieve as new project' : '取回为新研究';
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [name, setName] = useState('');
  const [path, setPath] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<Project>();
  const [error, setError] = useState<Error | ''>('');
  const [retry, setRetry] = useState(false);
  const route = 'retrieve/' + encodeURIComponent(project.id);
  const load = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const response = await request(route, signal, { action: 'preview' });
      const data = await response.json() as Preview;
      if (signal.aborted) return;
      const savedAt = new Date(createdAt);
      const date = [savedAt.getFullYear(), savedAt.getMonth() + 1, savedAt.getDate()].map(n => String(n).padStart(2, '0')).join('-');
      setName(data.suggestedName.slice(0, 229).trimEnd() + ' ' + date);
      setPreview(data);
    } catch (failure) {
      if (signal.aborted) return;
      if (failure instanceof MappingError && failure.status === 401) return onUnauthorized();
      setError(failure as Error);
    }
  });
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!preview || preview.failures.length || !name.trim() || submitting || choosing || result) return;
    setError('');
    setRetry(false);
    // Keep only a destination UUID. The server derives the command ID from the
    // selected source and destination, and recognizes edited retries of the same import.
    const key = workspaceRecoveryPrefix + 'forkwise:retrieve:v1:' + preview.digest;
    let projectId: string;
    try {
      projectId = sessionStorage.getItem(key) ?? crypto.randomUUID();
      sessionStorage.setItem(key, projectId);
    } catch {
      setError(new Error(en ? 'Check browser session storage. Nothing was sent.' : '请检查浏览器会话存储，本次请求未发送。'));
      return;
    }
    setSubmitting(true);
    try {
      const response = await request(route, new AbortController().signal, {
        action: 'confirm', proof: preview.proof, projectId, name: name.trim(),
        workspaceDirectory: path ? { mode: 'existing', path } : { mode: 'default' },
      });
      const { projects } = await response.json() as { projects: Project[] };
      const target = projects.find(item => item.id === projectId);
      if (!target) throw new Error();
      onRetrieved(projects);
      setResult(target);
      try { sessionStorage.removeItem(key); } catch {
        setError(new Error(en ? 'Check browser session storage before retrieving again.' : '重试记录未清除，再次取回前请检查浏览器会话存储。'));
      }
    } catch (failure) {
      if (failure instanceof MappingError && failure.status === 401) return onUnauthorized();
      if (!(failure instanceof MappingError) || !failure.status || failure.status >= 500 || UNKNOWN_RESULT_CODES.includes(failure.code)) {
        setRetry(true);
      }
      if (failure instanceof MappingError) setError(failure);
    } finally {
      setSubmitting(false);
    }
  }

  const matches = preview?.currentProjects.filter(item =>
    item.id === project.id || item.name === project.name || item.name === name.trim());
  return createPortal(<WorkspaceProjectDialog dialog={dialog} label={title} dismiss={() => { if (!submitting && !choosing) close(); }}>
    <form className="import-dialog retrieve-project" onSubmit={confirm} onKeyDown={event => event.stopPropagation()}>
      <h2>{title}</h2>
      <p className="import-note">{en ? 'Read-only copy' : '恢复副本 · 只读'} · <time dateTime={createdAt}>{new Date(createdAt).toLocaleString(language)}</time></p>
      {result ? <p role="status">{en ? 'Retrieved' : '已取回'} · {result.name} · {result.id}</p> : <>
        <p className="import-note">{project.name} · {project.id} · {project.origin ?? (en ? 'Unknown origin' : '来源未知')}</p>
        {matches?.map(item => <p key={item.id} className="import-note">
          {item.id === project.id ? en ? 'Current workspace, same ID' : '当前工作台同号研究' : en ? 'Current workspace, same name' : '当前工作台同名研究'}
          {' · '}{item.name} · {item.id} · {item.origin ?? (en ? 'Unknown origin' : '来源未知')}
        </p>)}
        <p className="import-note">{en ? 'Current originals' : '当前原件'} {project.originals} · {en ? 'History only' : '仅历史保留'} {project.historyOnly}
          {' · '}{en ? 'Archived originals' : '旧归档原件'} {project.archived} · {en ? 'Restricted index' : '受限索引'} {project.gaps.filter(gap => gap.restricted).length}</p>
        {!preview && !error && <p role="status">{en ? 'Checking the project…' : '正在校验研究…'}</p>}
        {preview && (preview.failures.length ? <section role="alert">
          <h3>{en ? 'Project verification failed' : '研究校验未通过'}</h3>
          {preview.failures.map((failure, index) => <p key={index}>{failureLine(failure, en)}</p>)}
        </section> : <>
          <label htmlFor="retrieve-name">{en ? 'New project name' : '新研究名称'}</label>
          <input id="retrieve-name" maxLength={240} value={name} disabled={submitting} onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.nativeEvent.isComposing && event.key === 'Enter') event.preventDefault(); }} />
          <ProjectDirectoryField name={name} path={path} onPath={setPath} disabled={submitting} choosing={choosing}
            onChoosing={setChoosing} onError={setError} onUnauthorized={onUnauthorized} />
          <p>{en ? 'Creates a separate project. Matching names or IDs are never overwritten or merged. Choose a separate folder.'
            : '仅新增独立研究，同名或同编号也不会覆盖、合并。请选择独立工作目录。'}</p>
          <p>{en ? 'Package size / limit in bytes' : '项目包字节数 / 上限'} · {preview.bytes} / {preview.limit} · {en ? 'Command limit' : '命令上限'} 48 MiB</p>
          <ImportScope preview={preview} en={en} />
        </>)}
      </>}
      {(error || retry) && <section role="alert">
        {error && <p>{workspaceError(error, language)}</p>}
        {retry && <p>{en ? 'Result unknown. Retry in this tab to avoid duplicates.' : '结果尚未确认，请在本标签页重试，不会重复创建研究。'}</p>}
      </section>}
      <div className="import-actions">
        <button type="button" disabled={submitting || choosing} onClick={close}>{result ? en ? 'Done' : '完成' : en ? 'Cancel' : '取消'}</button>
        {preview && !preview.failures.length && !result && <button type="submit" disabled={!name.trim() || submitting || choosing}>
          {submitting ? en ? 'Retrieving…' : '正在取回…' : en ? 'Confirm retrieval' : '确认取回'}
        </button>}
      </div>
    </form>
  </WorkspaceProjectDialog>, document.body);
}
