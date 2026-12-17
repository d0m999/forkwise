import { useChatText } from './chat-language';
import type { CSSProperties, ReactNode } from 'react';
import type { NativeProjectPermissions } from '../../backend/src/agent-chat/chat';
import type { NativeContextUsage } from '../../backend/src/agent-chat/native-context-usage';

const turnStates = {
  unsent: { label: '尚未发送', tone: 'quiet' },
  idle: { label: '暂无活动回合', tone: 'quiet' },
  sending: { label: '正在发送…', tone: 'active', announce: '正在将消息发给 Codex。' },
  'sending-receipt': { label: '等待发送回执…', tone: 'active', announce: '正在等待 Codex 确认已收到消息。' },
  running: { label: 'Codex 正在处理当前回合…', tone: 'active' },
  'waiting-approval': { label: '等待工具审批', tone: 'waiting' },
  'waiting-input': { label: '等待你回答工具请求', tone: 'waiting', announce: 'Codex 需要你回答工具请求。' },
  interrupting: { label: '正在中断…', tone: 'waiting', announce: '已请求中断 Codex 回合。' },
  completed: { label: '本轮已完成', tone: 'quiet' },
  interrupted: { label: '本轮已中断', tone: 'quiet' },
  failed: { label: '本轮失败', tone: 'failed' },
  'send-failed': { label: '发送失败', tone: 'failed', announce: '未能发出本轮消息。' },
  unconfirmed: { label: '回合状态未确认', tone: 'waiting', announce: '暂时无法确认 Codex 正在运行还是已经结束。' },
  'dispatch-unconfirmed': { label: '发送结果未确认', tone: 'waiting', announce: '暂时无法确认 Codex 是否收到消息。' },
  'opening-unverified': { label: '本轮未发送，历史未核验', tone: 'waiting', announce: '本轮未发送，暂不能续聊。' },
  'stop-unconfirmed': { label: '中断结果尚未确认。请刷新对话。', tone: 'waiting', announce: '暂时无法确认 Codex 是否已中断回合。' },
};
export type ChatRunState = keyof typeof turnStates;

// The wrapping metadata group, trailing context and access-control selector presentation
// adapt CodexMonitor ComposerMetaBar.tsx and composer.css at dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5.
// Copyright (c) 2026 Thomas Ricouard. MIT license, see NOTICE.
const tokenCount = new Intl.NumberFormat('zh-CN');
const permissionLabels = { 'on-request': '默认只读 · 按请求审核', never: '严格只读 · 不申请提升权限' };

export function ChatMetaBar({ state, receivedCharacters, projectDirectory, recordedDirectory, permissions, permissionIcon, defaultReadOnly,
  permissionActive, permissionMismatch, permissionSelection,
  nativeContextUsage, selectedModel }: {
  state: ChatRunState;
  receivedCharacters: number | undefined;
  projectDirectory: string | null | undefined;
  recordedDirectory: string | undefined;
  permissions: NativeProjectPermissions | undefined;
  permissionIcon: ReactNode;
  defaultReadOnly: boolean;
  permissionActive: boolean;
  permissionMismatch: boolean;
  permissionSelection: { strict: boolean; locked: boolean; strictAvailable: boolean; capabilityUnverified: boolean;
    select: (strict: boolean) => void } | undefined;
  nativeContextUsage: NativeContextUsage | undefined;
  selectedModel: string;
}) {
  const ui = useChatText();
  const row = turnStates[state];
  const status = state === 'running' && receivedCharacters ? ui("正在生成 · 已收到 {0} 个字符", receivedCharacters) : ui(row.label);
  const { usedTokens, windowTokens, totalTokens, model, estimated } = nativeContextUsage ?? {};
  const window = model === selectedModel && windowTokens !== undefined && usedTokens !== undefined ? { usedTokens, windowTokens } : undefined;
  const contextFreePercent = window ? Math.round(Math.max(0, (window.windowTokens - window.usedTokens) / window.windowTokens) * 100) : null;
  const contextDescription = window
    ? ui("余量 {0}%，{1} {2} / {3} token", contextFreePercent, estimated ? ui("压缩后估计占用") : ui("占用"), tokenCount.format(window.usedTokens), tokenCount.format(window.windowTokens))
    : ui("未报告");
  const contextHint = totalTokens === undefined ? contextDescription : ui("{0}。原生累计报告 {1} token", contextDescription, tokenCount.format(totalTokens));
  const actualPermission = permissions && ui(permissionLabels[permissions.approvalPolicy]);
  const actualLabel = permissionActive ? ui("本轮实际权限") : ui("上轮实际权限");
  const permissionStatus = permissionMismatch ? ui("实际权限与所选权限不符") : ui("实际权限未核验");
  return <div className="agent-chat-meta-bar" role="group" aria-label={ui("Codex 运行状态")}>
    <div className="agent-chat-meta-items">
      <p className="agent-chat-meta-state" data-tone={row.tone}>{status}</p>
      <div className="agent-chat-visually-hidden" role="status" aria-atomic="true">{'announce' in row && ui(row.announce)}</div>
    </div>
    <details className="agent-chat-permissions" onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus({ preventScroll: true });
    }}>
      <summary className="agent-chat-permissions-trigger">
        <span className="agent-chat-permissions-icon" aria-hidden="true">{permissionIcon}</span>
        <span>{ui("权限详情")}</span>
        <span className="agent-chat-permissions-summary">{permissions ? ui("已核验 · 只读") : permissionMismatch ? ui("权限失配") : ui("权限未核验")}</span>
      </summary>
      <div className="agent-chat-permissions-details" role="region" aria-label={ui("权限范围")} tabIndex={0}>
        <dl>
          {projectDirectory !== undefined && <>
            <dt>{ui("项目绑定目录")}</dt><dd>{projectDirectory ?? ui("尚未绑定")}</dd>
          </>}
          {!permissions && recordedDirectory && <>
            <dt>{ui("会话记录的目录")}</dt><dd>{recordedDirectory}</dd>
          </>}
          {defaultReadOnly && <><dt>{ui("项目默认")}</dt><dd>{ui(permissionLabels['on-request'])}</dd></>}
          {permissionSelection && <>
            <dt>{ui("下一轮权限")}</dt><dd>
              <select aria-label={ui("下一轮权限")} value={permissionSelection.strict ? 'never' : 'on-request'}
                disabled={permissionSelection.locked} onChange={event => permissionSelection.select(event.target.value === 'never')}>
                <option value="on-request">{ui(permissionLabels['on-request'])}</option>
                <option value="never" disabled={!permissionSelection.strictAvailable}>{ui(permissionLabels.never)}</option>
              </select>
            </dd>
            <dt>{ui("下一轮可读范围")}</dt><dd>{ui("本项目工作目录与必要的运行文件")}</dd>
            <dt>{ui("下一轮工具权限")}</dt><dd>{ui("禁止写入与联网")}</dd>
            <dt>{ui("下一轮询问规则")}</dt><dd>{permissionSelection.strict ? ui("不申请提升权限") : ui("按请求由你审核")}</dd>
          </>}
          {permissions && <>
            <dt>{actualLabel}</dt><dd>{actualPermission}</dd>
            <dt>{ui("实际工作目录")}</dt><dd>{permissions.cwd}</dd>
            <dt>{ui("可读范围")}</dt><dd>{ui("工作目录与必要的运行文件")}</dd>
            <dt>{ui("工具沙箱写入")}</dt><dd>{ui("禁止写入")}</dd>
            <dt>{ui("联网")}</dt><dd>{ui("禁止工具沙箱联网")}</dd>
            <dt>{ui("询问")}</dt><dd>{permissions.approvalPolicy === 'never' ? ui("不申请提升权限") : ui("按请求由你审核")}</dd>
          </>}
        </dl>
        {!permissions && <p role="status">{permissionStatus}</p>}
        {permissionSelection?.capabilityUnverified && <p>{ui("当前仅可选默认只读，严格权限待核验。")}</p>}
        {defaultReadOnly && !permissions && <p>{ui("项目对话默认只读，发送时核验。")}</p>}
      </div>
    </details>
    <div className="agent-chat-context" role="group" tabIndex={0}
      aria-label={ui("上下文余量")} aria-description={contextHint} data-tooltip={ui("上下文余量 ·") + contextHint}>
      <span className="agent-chat-context-ring" aria-hidden="true" style={{ '--context-free': contextFreePercent ?? 0 } as CSSProperties}>
        <span className="agent-chat-context-value" />
      </span>
      <span aria-hidden="true">{contextFreePercent === null ? ui("未报告") : `${contextFreePercent}%`}</span>
    </div>
  </div>;
}
