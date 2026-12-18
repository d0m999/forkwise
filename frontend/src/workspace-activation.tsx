import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MappingError } from './api';
import { WorkspaceLanguage } from './workspace-language';
import { WorkspaceProjectDialog } from './workspace-project-dialog';
import type { BackupPreview } from './workspace-backup';
import type { ReviewProps } from './workspace-restore';

const marker = document.querySelector<HTMLMetaElement>('meta[name="workspace-generation"]');
const tabLock = 'forkwise-workspace';
let releasePage: (() => Promise<void>) | undefined;
let writes = 0;

function pendingRecords(storage: Storage) {
  return Object.keys(storage).some(key => {
    if (!key.startsWith('forkwise') || key === 'forkwise.workspaceApproval' || key === 'forkwise.generation' ||
        /^forkwise:(body-folds|writing-board-width|board-order):/.test(key)) return false;
    return !(['forkwise-appearance-recovery-v1','forkwise.organize-cancellation.v1'].includes(key) && storage.getItem(key) === '[]');
  });
}

function watchPage(start?: () => void) {
  if (!navigator.locks) return start?.();
  const shared = navigator.locks.request(tabLock, { mode: 'shared' }, () => new Promise<void>(release => {
    releasePage = async () => { release(); await shared; };
    start?.();
  }));
}

// Delay mounting recovery hooks until admission. Other profiles and ports
// can contain records from before activation. Never replay or delete them.
export function startWorkspacePage(start: () => void) {
  const admit = window.top === window ? watchPage : (render: () => void) => render();
  admit(() => {
    if (marker) {
      try {
        for (const storage of [localStorage, sessionStorage]) {
          if (storage.getItem('forkwise.generation') === marker.content) continue;
          if (pendingRecords(storage)) throw new Error();
          storage.setItem('forkwise.generation', marker.content);
        }
      } catch {
        document.getElementById('root')!.textContent = '此浏览器有旧工作台待处理的记录，或无法检查存储。记录已保留，请使用独立浏览器资料从 local-access.json 重新打开。';
        return;
      }
    }
    // Cover direct fetch callers as well as the Mapping client. A replaced
    // cookie must never let an old document submit work to a new database.
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request ? request.url : String(input), location.href);
      const method = init?.method ?? request?.method ?? 'GET';
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || /^(GET|HEAD)$/i.test(method))
        return send(input, init);
      const headers = new Headers(init?.headers ?? request?.headers);
      if (marker) headers.set('X-Workspace-Generation', marker.content);
      writes++;
      try { return await send(input, marker ? { ...init, headers } : init); }
      finally { writes--; }
    };
    start();
  });
}

export function ActivationNotice() {
  const en = useContext(WorkspaceLanguage) === 'en';
  if (marker?.dataset.time) return <div className="activation-notice">
    {en ? 'Using backup from ' : '正在使用的备份时间 '}{new Date(marker.dataset.time).toLocaleString(en ? 'en' : 'zh-CN')}
  </div>;
  if (document.querySelector('meta[name="workspace-recovered"]')) return <div className="activation-notice">
    {en ? 'Switch interrupted. Original workspace reopened. Review the backup again in Settings.'
      : '切换未完成，已恢复原工作台。可从设置重新核对备份。'}
  </div>;
  return null;
}

type Difference = Pick<BackupPreview, 'projects' | 'currentOnly' | 'createdAt' | 'proof'> & {
  currentCount: number; now: string; eligible: boolean;
};

export function WorkspaceActivation({ request, close, blocked, onUnauthorized }:
  Pick<ReviewProps, 'request' | 'close' | 'blocked' | 'onUnauthorized'>) {
  const en = useContext(WorkspaceLanguage) === 'en';
  const dialog = useRef<HTMLDialogElement>(null);
  const [difference, setDifference] = useState<Difference>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = en ? 'Resolve drafts and pending requests, close other workspace tabs and check browser storage before trying again.'
    : '请先处理草稿、冲突和未确认请求，关闭其他工作台标签页，并检查浏览器存储后重试。';
  const unavailable = () => {
    try { return !releasePage || writes > 0 || blocked() || pendingRecords(localStorage) || pendingRecords(sessionStorage); }
    catch { return true; }
  };
  const load = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const preview: Difference = await (await request('activate', signal, { action: 'preview' })).json();
      if (signal.aborted) return;
      setDifference(preview);
      if (preview.eligible && unavailable()) setError(pending);
    } catch (failure) {
      if (!signal.aborted) failed(failure);
    }
  });
  function failed(failure: unknown) {
    if (failure instanceof MappingError && failure.status === 401) return onUnauthorized();
    setError(failure instanceof MappingError ? failure.message : en ? 'Could not verify this copy.' : '无法核对此副本，请返回重试。');
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  async function confirm() {
    if (busy || !difference?.eligible || error) return;
    if (unavailable()) return setError(pending);
    setBusy(true);
    await releasePage!();
    let navigating = false;
    try {
      await navigator.locks.request(tabLock, { ifAvailable: true }, async lock => {
        if (!lock || unavailable()) return setError(pending);
        const signal = new AbortController().signal;
        const response = await request('activate', signal, { action: 'confirm', proof: difference.proof });
        const { key } = await response.json();
        for (let attempt = 0; attempt < 60; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 250));
          const result = await fetch('/api/workspace/resume', { method: 'POST', headers: { 'X-Workspace-Resume': key } }).catch(() => null);
          if (!result?.ok) continue;
          const { fragment } = await result.json();
          history.replaceState(null, '', '/#' + fragment);
          navigating = true;
          location.reload();
          return;
        }
        throw new Error();
      });
    } catch (failure) {
      if (failure instanceof MappingError) failed(failure);
      else setError(en ? 'Result unknown. Reopen from local-access.json before continuing.'
        : '切换结果待核对。请从原目录 local-access.json 重新打开，服务中断时先重启原工作台。');
    } finally {
      if (!navigating) {
        watchPage();
        setBusy(false);
      }
    }
  }

  const title = en ? 'Switch entire workspace' : '切换整个工作台';
  const time = (value: string) => new Date(value).toLocaleString(en ? 'en' : 'zh-CN');
  return createPortal(<WorkspaceProjectDialog label={title} dialog={dialog} dismiss={() => { if (!busy) close(); }}>
    <section className="activation-comparison">
      <h2>{title}</h2>
      {difference && <>
        <div className="activation-sides">
          <div><strong>{en ? 'Current workspace · Projects' : '当前工作台 · 研究数'} · {difference.currentCount}</strong>
            <p>{time(difference.now)}</p>
            <h3>{en ? 'Only here' : '当前独有，切换后不可见'} · {difference.currentOnly.length}</h3>
            {difference.currentOnly.map(p => <p key={p.id}>{p.name} · {p.id} · {p.origin ?? '?'}</p>)}
          </div>
          <div><strong>{en ? 'Backup · Projects' : '备份 · 研究数'} · {difference.projects.length}</strong>
            <p>{time(difference.createdAt)}</p>
            {difference.projects.map(p => <div key={p.id}>
              <p>{p.name} · {p.id} · {p.origin ?? '?'}</p>
              {p.relation === 'same' && <p>{p.currentName} · {en ? 'Reverts to backup version' : '同一研究回到备份时的版本'}</p>}
              {p.relation === 'different' && <p>{en ? 'Same ID, different origin' : '同号不同来源'}</p>}
              {p.relation === 'unknown' && <p>{p.currentName} · {en ? 'Identity uncertain' : '同号，无法核实是否同一研究'}</p>}
              <p>{en ? 'Originals' : '原件'} {p.originals} · {en ? 'History only' : '仅历史'} {p.historyOnly} · {en ? 'Archived' : '旧归档'} {p.archived}</p>
              {p.gaps.map((gap, index) => <p key={index}>{gap.restricted ? en ? 'Index only' : '受限，仅保留索引' : en ? 'Missing original' : '缺失原件'}
                {' '}{gap.name} {gap.id} · {gap.reason || (en ? 'Unknown reason' : '未记录原因')}</p>)}
            </div>)}
          </div>
        </div>
        <p>{en ? 'No merge. Excludes research.sqlite, linked folders, chats, credentials and running tasks. Authorize external access again.'
          : '不会合并。独立旧库 research.sqlite、工作文件夹绑定、对话、凭据和运行中的任务不随备份启用。外部访问需重新授权。'}</p>
        <p>{difference.eligible ? en ? 'Keep local backup settings. Set up a key at your next backup if needed.'
          : '保留本机备份设置。尚未配置公钥时，下次备份再设置。'
          : en ? 'Direct activation is only available on a fresh, empty installation. Protected switching is unavailable.'
            : '只有空白新装工作台可以直接启用。已有内容需先保护，暂不支持切换。'}</p>
      </>}
      {busy && <p role="status">{en ? 'Reopening workspace…' : '正在重新打开工作台…'}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" autoFocus disabled={busy} onClick={close}>{en ? 'Keep current workspace' : '保留当前工作台'}</button>
        <button type="button" disabled={busy || !!error || !difference?.eligible} onClick={() => void confirm()}>
          {en ? 'Confirm activation' : '确认启用此备份'}</button>
      </footer>
    </section>
  </WorkspaceProjectDialog>, document.body);
}
