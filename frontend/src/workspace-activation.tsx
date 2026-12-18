import { useContext, useEffect, useLayoutEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MappingError } from './api';
import { workspaceError } from './workspace-error';
import { WorkspaceLanguage } from './workspace-language';
import { WorkspaceProjectDialog } from './workspace-project-dialog';
import type { BackupPreview } from './workspace-backup';
import type { ReviewProps } from './workspace-restore';
import { workspaceMarker as marker, recoveryPrefix, recoveryScope } from './workspace-recovery';

const tabLock = 'forkwise-workspace';
let releasePage: (() => Promise<void>) | undefined;
let writes = 0;
let paused = false;
let channel: BroadcastChannel | undefined;
let pageBlocked = () => true;

export function useSwitchGuard(blocked: () => boolean) {
  useLayoutEffect(() => {
    pageBlocked = blocked;
    return () => { pageBlocked = () => true; };
  }, [blocked]);
}

function hasPending() {
  try { return pageBlocked() || pendingRecords(localStorage) || pendingRecords(sessionStorage); }
  catch { return true; }
}

function coordinateTabs() {
  if (!navigator.locks || !window.BroadcastChannel) return;
  channel = new BroadcastChannel(tabLock);
  channel.onmessage = async event => {
    if (event.data !== 'pause' || paused || !releasePage || document.querySelector('dialog[open]') || hasPending()) return;
    paused = true;
    const notice = document.createElement('dialog');
    const en = document.documentElement.lang === 'en';
    notice.textContent = en ? 'Another tab is switching workspaces. Please wait.' : '另一标签页正在切换工作台，请稍候。';
    notice.oncancel = event => event.preventDefault();
    document.body.appendChild(notice);
    notice.showModal();
    const deadline = performance.now() + 3000;
    while (writes && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    if (writes || hasPending()) {
      notice.remove();
      paused = false;
      return;
    }
    const release = releasePage;
    releasePage = undefined;
    await release();
    // Rejoin behind the queued exclusive lock. A failed switch releases the
    // original page intact. Never resume this document against another batch.
    watchPage(async () => {
      try {
        const response = await fetch('/', { cache: 'no-store' });
        const next = new DOMParser().parseFromString(await response.text(), 'text/html');
        if (!response.ok || next.querySelector('meta[name="workspace-generation"]')?.getAttribute('content') !== marker?.content) throw new Error();
        paused = false;
        notice.remove();
      } catch {
        notice.textContent = en ? 'The workspace changed or could not be checked. Reopen from local-access.json.'
          : '工作台入口已变化或暂时无法核对，请从 local-access.json 重新打开。';
        await releasePage?.();
        releasePage = undefined;
      }
    });
  };
}

function pendingRecords(storage: Storage, prefix = recoveryPrefix) {
  return Object.keys(storage).some(stored => {
    if (!stored.startsWith(prefix)) return false;
    const key = stored.slice(prefix.length);
    if (!key.startsWith('forkwise') || key === 'forkwise.workspaceApproval' || key === 'forkwise.generation' ||
        /^forkwise:(body-folds|writing-board-width|board-order):/.test(key)) return false;
    return !(['forkwise-appearance-recovery-v1','forkwise.organize-cancellation.v1'].includes(key) && storage.getItem(stored) === '[]');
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
          const previous = storage.getItem('forkwise.generation');
          if (previous === marker.content) continue;
          if (pendingRecords(storage, recoveryScope(previous))) throw new Error();
          storage.setItem('forkwise.generation', marker.content);
        }
      } catch {
        document.getElementById('root')!.textContent = '此浏览器有旧工作台待处理的记录，或无法检查存储。记录已保留，请使用独立浏览器资料从 local-access.json 重新打开。';
        return;
      }
    }
    // Cover direct fetch callers as well as the Mapping client. A replaced
    // cookie must never let an old document submit work to a new database.
    if (window.top === window) coordinateTabs();
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request ? request.url : String(input), location.href);
      const method = init?.method ?? request?.method ?? 'GET';
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || /^(GET|HEAD)$/i.test(method))
        return send(input, init);
      if (paused) throw new Error('工作台正在切换');
      const headers = new Headers(init?.headers ?? request?.headers);
      if (marker) headers.set('X-Workspace-Generation', marker.content);
      writes++;
      try { return await send(input, marker ? { ...init, headers } : init); }
      finally { writes--; }
    };
    start();
  });
}

export function ActivationNotice({ open }: { open: (source: HTMLButtonElement) => void }) {
  const en = useContext(WorkspaceLanguage) === 'en';
  const legacy = marker && !marker.dataset.protection && [localStorage, sessionStorage].some(storage => pendingRecords(storage, ''));
  const recovered = document.querySelector('meta[name="workspace-recovered"]');
  if (!recovered && !marker?.dataset.time) return null;
  return <div className="activation-notice">
    {legacy && <div>{en ? 'Earlier recovery records are preserved. Their workspace could not be verified.'
      : '已保留旧版恢复记录。无法核实所属工作台，未自动重放。'}</div>}
    {recovered && <div>{en ? 'Switch interrupted. Original workspace reopened. Review the backup again in Settings.'
      : '切换未完成，已恢复原工作台。可从设置重新核对备份。'}</div>}
    {marker?.dataset.time && <>{en ? 'Using backup from ' : '正在使用的备份时间 '}{new Date(marker.dataset.time).toLocaleString(en ? 'en' : 'zh-CN')}</>}
    {marker?.dataset.protection && <button type="button" data-workspace-backup data-protection={marker.dataset.protection}
      onClick={event => open(event.currentTarget)}>{en ? 'View pre-switch backup' : '查看切换前备份'}</button>}
  </div>;
}

type Difference = Pick<BackupPreview, 'projects' | 'currentOnly' | 'createdAt' | 'proof'> & {
  currentCount: number; now: string; eligible: boolean; needsKey: boolean;
  currentGaps: (BackupPreview['projects'][number]['gaps'][number] & { projectId: string })[];
};

export function WorkspaceActivation({ request, close, blocked, onUnauthorized }:
  Pick<ReviewProps, 'request' | 'close' | 'blocked' | 'onUnauthorized'>) {
  const en = useContext(WorkspaceLanguage) === 'en';
  const dialog = useRef<HTMLDialogElement>(null);
  const [difference, setDifference] = useState<Difference>();
  const [keyFile, setKeyFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = en ? 'Resolve drafts and pending requests, close other workspace tabs and check browser storage before trying again.'
    : '请先处理草稿、冲突和未确认请求，关闭其他工作台标签页，并检查浏览器存储后重试。';
  const unavailable = () => {
    try { return !releasePage || writes > 0 || blocked() || pendingRecords(localStorage) || pendingRecords(sessionStorage); }
    catch { return true; }
  };
  async function load(signal: AbortSignal) {
    try {
      const preview: Difference = await (await request('activate', signal, { action: 'preview' })).json();
      if (signal.aborted) return;
      setDifference(preview);
      if (unavailable()) setError(pending);
    } catch (failure) {
      if (!signal.aborted) failed(failure);
    }
  }
  const initialPreview = useEffectEvent(load);
  function failed(failure: unknown) {
    if (failure instanceof MappingError && failure.status === 401) return onUnauthorized();
    setError(failure instanceof MappingError ? workspaceError(failure, en ? 'en' : 'zh-CN') : en ? 'Could not verify this copy.' : '无法核对此副本，请返回重试。');
  }
  useEffect(() => {
    const controller = new AbortController();
    void initialPreview(controller.signal);
    return () => controller.abort();
  }, []);

  async function confirm() {
    if (busy || !difference || (!difference.eligible && !keyFile)) return;
    if (unavailable()) return setError(pending);
    setBusy(true);
    setError('');
    let navigating = false;
    let released = false;
    try {
      const input = await keyFile?.text();
      const options = difference.eligible ? { ifAvailable: true } : { signal: AbortSignal.timeout(3000) };
      await releasePage!();
      released = true;
      const exclusive = navigator.locks.request(tabLock, options, async lock => {
        if (!lock || unavailable()) return setError(pending);
        const signal = new AbortController().signal;
        const response = await request('activate', signal, difference.eligible
          ? { action: 'confirm', proof: difference.proof }
          : { action: 'protect', proof: difference.proof, key: input });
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
      if (!difference.eligible) channel?.postMessage('pause');
      await exclusive;
    } catch (failure) {
      if (!released) setError(en ? 'Cannot read this key file. Choose it again.' : '无法读取密钥文件，请重新选择。');
      else if (failure instanceof DOMException && failure.name === 'TimeoutError') setError(pending);
      else if (failure instanceof MappingError) {
        failed(failure);
        if (failure.code === 'WORKSPACE_CHANGED') {
          setKeyFile(undefined);
          setDifference(undefined);
          await load(new AbortController().signal);
        }
      } else setError(en ? 'Result unknown. Reopen from local-access.json before continuing.'
        : '切换结果待核对。请从原目录 local-access.json 重新打开，服务中断时先重启原工作台。');
    } finally {
      if (!navigating) {
        if (released) watchPage();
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
            {difference.currentGaps.map((gap, index) => <p key={index}>{gap.projectId} · {gap.restricted ? en ? 'Index only' : '受限，仅保留索引' : en ? 'Missing original' : '缺失原件'}
              {' '}{gap.name} {gap.id} · {gap.reason || (en ? 'Unknown reason' : '未记录原因')}</p>)}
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
          : difference.needsKey ? en ? 'Return to Backup and choose Back up now to finish key setup. Then review this copy again.'
            : '请先返回备份与恢复，选择「立即备份」完成首次密钥设置，然后重新核对此副本。'
          : en ? 'Verify your current recovery key. We will pause writes, back up and verify the current workspace, then restart. Local backup settings stay here.'
            : '请核对当前工作台的恢复密钥。将暂停写入，备份并校验当前工作台，再重新启动。保留本机密钥配置、记录、自动备份和期限。'}</p>
        {!difference.eligible && !difference.needsKey && <label>{en ? 'Current recovery key file' : '当前工作台恢复密钥文件'}
          <input type="file" disabled={busy} onChange={event => {
            const file = event.target.files?.[0];
            setKeyFile(file && file.size <= 16384 ? file : undefined);
            setError(file && file.size > 16384 ? en ? 'Select a valid key file.' : '请选择有效的密钥文件。' : '');
          }} /></label>}
      </>}
      {busy && <p role="status">{difference?.eligible ? en ? 'Reopening workspace…' : '正在重新打开工作台…'
        : en ? 'Waiting for writes, verifying the pre-switch backup and reopening…' : '正在等待写入完成、校验切换前备份并重新打开工作台…'}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" autoFocus disabled={busy} onClick={close}>{en ? 'Keep current workspace' : '保留当前工作台'}</button>
        {difference?.eligible && <button type="button" disabled={busy || !!error} onClick={() => void confirm()}>
          {en ? 'Confirm activation' : '确认启用此备份'}</button>}
        {difference && !difference.eligible && <button type="button" disabled={busy || !keyFile || difference.needsKey}
          onClick={() => void confirm()}>{en ? 'Back up current workspace and switch' : '备份当前并切换'}</button>}
      </footer>
    </section>
  </WorkspaceProjectDialog>, document.body);
}
