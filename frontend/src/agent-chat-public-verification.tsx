import { chatFeedback, useChatText } from './chat-language';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { PublicVerificationActivity } from '../../backend/src/agent-chat/public-verification';
import { VerificationQuery } from '../../backend/src/mapping/verification-contracts';
import { emptyVerificationDraft, VerificationForm, VerificationReview, VerificationScope } from './verification-review';

type Decision = NonNullable<PublicVerificationActivity['decision']>;
type ActivityState = { activities: PublicVerificationActivity[]; error?: string };
type Request = <T>(path: string, fallback: string, options?: {
  body?: unknown; signal?: AbortSignal; projectId?: string | undefined;
}) => Promise<T>;
export type PublicVerificationScope = { conversationId: string; threadId: string; projectId?: string | undefined };

const activityLabels = {
  pending: '已预览', expired: '预览已失效', running: '查证中', unconfirmed: '查证结果未确认',
  denied: '已拒绝', canceled: '已取消', finished: '已结束',
};
const resultLabels = {
  no_coverage: '无覆盖', no_result: '无结果', insufficient: '证据不足', access_failed: '访问失败',
  matched: '已取得披露', conflicting: '披露存在冲突',
};

export function publicVerificationLabel(row: PublicVerificationActivity) {
  return row.result ? resultLabels[row.result.status] : activityLabels[row.state];
}

function verificationPath(conversationId: string) {
  return '/conversations/' + encodeURIComponent(conversationId) + '/public-verifications';
}

export function usePublicVerificationActivities(scope: PublicVerificationScope | undefined, refresh: number, request: Request,
  readDenied: (error: unknown) => boolean) {
  const { conversationId, projectId, threadId } = scope ?? {};
  const key = JSON.stringify([projectId, conversationId, threadId]);
  const [snapshot, setSnapshot] = useState<{ key: string; value: ActivityState }>();
  const [readVersion, setReadVersion] = useState(0);
  useEffect(() => {
    if (!conversationId || !threadId) return;
    const controller = new AbortController();
    let timeout: number | undefined;
    let retryDelay = 600;
    window.addEventListener('online', () => setReadVersion(version => version + 1), { signal: controller.signal });
    async function read() {
      try {
        const activities = await request<PublicVerificationActivity[]>(verificationPath(conversationId!), '暂时无法读取公开查证回执。',
          { projectId, signal: controller.signal });
        if (controller.signal.aborted) return;
        const scoped = activities.filter(row => row.conversationId === conversationId && row.threadId === threadId);
        setSnapshot({ key, value: { activities: scoped } });
        retryDelay = 600;
        if (scoped.some(row => row.state === 'running')) timeout = window.setTimeout(() => void read(), 600);
      } catch (error) {
        if (controller.signal.aborted) return;
        const denied = readDenied(error);
        setSnapshot(previous => ({ key, value: {
          activities: !denied && previous?.key === key ? previous.value.activities : [],
          error: (error as Error).message,
        } }));
        if (!denied) timeout = window.setTimeout(() => void read(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 5000);
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [conversationId, projectId, threadId, key, refresh, readVersion, request, readDenied]);
  return { value: snapshot?.key === key ? snapshot.value : undefined, reload: () => setReadVersion(version => version + 1) };
}

function QueryDisclosure({ row }: { row: PublicVerificationActivity }) {
  const ui = useChatText();
  return <>
    {row.fixture && <p><strong>{ui("模拟查证")}</strong> {ui("· 使用本机夹具。")}</p>}
    <dl className="agent-chat-verification-disclosure">
      <dt>{ui("接收方")}</dt><dd>SEC EDGAR · data.sec.gov</dd>
      <dt>{ui("请求")}</dt><dd><code>GET {row.url}</code></dd>
      <dt>{ui("传输字段")}</dt><dd>{ui("地址中的 CIK")} {row.query.cik}。<br />
        Accept: application/json<br />{ui("User-Agent: 本机配置的 SEC 联系标识")}<br />{ui("请求正文为空。")}</dd>
      <dt>{ui("本机匹配范围")}</dt><dd>{ui("按下列口径在取得的披露中查找。")}</dd>
    </dl>
    <VerificationScope query={row.query} subject={row.result?.verification.subject} />
  </>;
}

export function PublicVerificationForm({ scope, request, disabled, initialPreview, onClose, onReadback }: {
  scope: PublicVerificationScope; request: Request; disabled: boolean; onClose: () => void;
  initialPreview?: PublicVerificationActivity | undefined;
  onReadback: (receiptId: string, notice?: string) => void;
}) {
  const ui = useChatText();
  const [draft, setDraft] = useState(emptyVerificationDraft);
  const [preview, setPreview] = useState(initialPreview);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const next = useRef<AbortController | undefined>(undefined);
  const path = verificationPath(scope.conversationId);
  useEffect(() => () => next.current?.abort(), []);
  useLayoutEffect(() => {
    if (preview) heading.current?.focus();
    else form.current?.querySelector('input')?.focus();
  }, [preview]);

  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (disabled || next.current || preview) return;
    const query = VerificationQuery.safeParse({ ...draft, periodStart: draft.periodStart || null });
    if (!query.success) {
      setInvalid(draft.periodStart && draft.periodEnd && draft.periodStart > draft.periodEnd
        ? '业务期间起日须早于或等于截止日。' : '请填写有效的 CIK、分类体系、指标、单位、业务期间和已知截止日。');
      return;
    }
    const controller = new AbortController();
    next.current = controller;
    setInvalid(null);
    setBusy(true);
    try {
      const result = await request<PublicVerificationActivity>(path, '无法预览公开查证。', {
        projectId: scope.projectId, body: query.data, signal: controller.signal,
      });
      if (!controller.signal.aborted && result.conversationId === scope.conversationId &&
          result.threadId === scope.threadId && result.projectId === scope.projectId) setPreview(result);
    } catch (error) {
      if (!controller.signal.aborted) setInvalid((error as Error).message);
    } finally {
      if (!controller.signal.aborted) { next.current = undefined; setBusy(false); }
    }
  }

  async function decide(decision: Decision) {
    if (!preview || next.current || disabled) return;
    const controller = new AbortController();
    next.current = controller;
    setBusy(true);
    let notice: string | undefined;
    try {
      await request<PublicVerificationActivity>(path + '/' + encodeURIComponent(preview.id), '查证决定未确认，正在读取原回执。', {
        projectId: scope.projectId, body: { decision }, signal: controller.signal,
      });
    } catch (error) {
      notice = (error as Error).message;
    }
    if (!controller.signal.aborted) { onReadback(preview.id, notice); onClose(); }
  }

  return <section className="agent-chat-request agent-chat-public-verification-form" aria-label={ui("公开查证")}>
    <h3 tabIndex={-1} ref={heading}>{preview ? ui("确认本次公开查证") : ui("公开查证")}</h3>
    {preview ? <>
      <QueryDisclosure row={preview} />
      <p>{ui("本次只访问以上地址。遇到暂时失败时，最多向同一地址发送 3 次。")}</p>
      <p>{ui("分类体系、指标、单位和日期在本机匹配。聊天、卡片及附件内容留在本机。")}</p>
      {preview.blockedReason && <p role="status">{chatFeedback(preview.blockedReason, ui)}</p>}
      <div className="agent-chat-public-verification-actions">
        <button type="button" className="agent-chat-primary" disabled={disabled || busy || !!preview.blockedReason}
          onClick={() => void decide('approve')}>{ui("批准并发送一次")}</button>
        <button type="button" disabled={disabled || busy} onClick={() => void decide('deny')}>{ui("拒绝本次查证")}</button>
        <button type="button" disabled={disabled || busy} onClick={() => void decide('cancel')}>{ui("取消查证")}</button>
      </div>
    </> : <form ref={form} onSubmit={event => void prepare(event)}>
      <VerificationForm draft={draft} onChange={setDraft} disabled={disabled || busy} blockedReason={null} invalid={invalid} fixture={false} skipIntro />
      <div className="agent-chat-public-verification-actions">
        <button type="submit" className="agent-chat-primary" disabled={disabled || busy}>{ui("预览请求")}</button>
        <button type="button" disabled={busy} onClick={onClose}>{ui("取消查证")}</button>
      </div>
    </form>}
  </section>;
}

export function PublicVerificationDetails({ row, projectId, resume }: {
  row: PublicVerificationActivity; projectId?: string | undefined; resume?: (() => void) | undefined;
}) {
  const ui = useChatText();
  const query = projectId ? '?' + new URLSearchParams({ projectId }) : '';
  const source = '/api/agent-chat' + verificationPath(row.conversationId) + '/' + encodeURIComponent(row.id) + '/source' + query;
  return <>
    <p>{ui("预览时间")} <time dateTime={row.createdAt}>{row.createdAt}</time></p>
    {row.decidedAt && <p>{row.decision === 'approve' ? ui("批准时间") : ui("决定时间")} <time dateTime={row.decidedAt}>{row.decidedAt}</time></p>}
    <QueryDisclosure row={row} />
    {row.state === 'pending' && <button type="button" disabled={!resume} onClick={resume}>{ui("继续确认原预览")}</button>}
    {row.result && <>
      <VerificationReview query={row.query} result={row.result.verification} fixture={!!row.fixture} sourceHref={source}
        {...(row.result.status === 'no_result' && { coverageLabel: ui("无结果，未找到符合本次期间和已知截止日的披露。") })} />
      {row.openSourceUrl && <a href={row.openSourceUrl} target="_blank" rel="noreferrer">{ui("在 SEC 打开当前原文")}</a>}
      {!!row.result.gaps.length && <ul>{row.result.gaps.map((gap, index) => <li key={index}>{chatFeedback(gap, ui)}</li>)}</ul>}
    </>}
  </>;
}
