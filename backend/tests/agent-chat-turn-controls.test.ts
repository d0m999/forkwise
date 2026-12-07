import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TurnControls } from '../src/agent-chat/turn-controls.js';

const scope = { threadId: 'thread', turnId: 'turn', itemId: 'item' };

it('绑定原生决定与连接 ID，拒绝先前回合、已解决或受限的请求', () => {
  const control = new TurnControls('thread', true, vi.fn());
  const respond = vi.fn(() => true);
  const request = { id: 0, method: 'item/commandExecution/requestApproval',
    params: { ...scope, command: 'synthetic', availableDecisions: ['decline', 'acceptForSession'] }, respond };
  control.request({ ...request, params: { ...request.params, turnId: 'earlier' } });
  control.started('turn');
  expect(respond).toHaveBeenCalledWith({ error: expect.anything() });
  control.request(request);
  const pending = control.detail().request!;
  expect(pending).toMatchObject({ type: 'command', decisions: ['decline'] });
  expect(() => control.answer(pending.token, { decision: 'accept' })).toThrow();
  control.observe('serverRequest/resolved', { threadId: 'other-thread', requestId: 0 });
  expect(control.detail().request?.token).toBe(pending.token);
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 0 });
  expect(() => control.answer(pending.token, { decision: 'decline' })).toThrow();
  expect(respond).not.toHaveBeenCalledWith({ result: expect.anything() });
  expect(control.approvalCards()).toMatchObject([{ requestId: 0, state: 'resolved' }]);
});

it('普通宿主只审批私有无项目根内新建文件，并在批准时再次检查目标', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fw-control-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const control = new TurnControls('thread', false, vi.fn(), { turn: root, privateChat: root });
  control.started('turn');
  const respond = vi.fn(() => true);
  function ask(id: string, path: string, kind: string, grantRoot?: string) {
    control.observe('item/started', { ...scope, item: { id, type: 'fileChange', changes: [{ path, diff: '+hi', kind: { type: kind } }] } });
    control.request({ id, method: 'item/fileChange/requestApproval', params: { ...scope, itemId: id, grantRoot }, respond });
    return control.detail().request!;
  }
  const allowed = ask('a', 'leaf.txt', 'add');
  expect(allowed).toMatchObject({ approvalAvailable: true, details: {
    cwd: { path: root, source: 'turn' }, verifiedScope: 'private-new-files',
  } });
  writeFileSync(join(root, 'leaf.txt'), '');
  expect(() => control.answer(allowed.token, { decision: 'accept' })).toThrow();
  expect(control.approvalCards()).toMatchObject([{ approvalAvailable: false, details: { verifiedScope: null } }]);
  expect(control.detail().request).toMatchObject({ token: allowed.token, approvalAvailable: false });
  control.answer(allowed.token, { decision: 'decline' });
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 'a' });
  symlinkSync(tmpdir(), join(root, 'link'));
  for (const [id, path, kind, grantRoot] of [['b', '../outside', 'add'], ['c', 'leaf.txt', 'update'],
    ['d', 'link/elsewhere', 'add'], ['e', 'new.txt', 'add', root]] as const) {
    const pending = ask(id, path, kind, grantRoot);
    expect(pending).toMatchObject({ approvalAvailable: false });
    expect(() => control.answer(pending.token, { decision: 'accept' })).toThrow();
    control.answer(pending.token, { decision: 'decline' });
    control.observe('serverRequest/resolved', { threadId: 'thread', requestId: id });
  }
  control.answer(ask('f', 'new/fresh.txt', 'add').token, { decision: 'accept' });
  expect(respond).toHaveBeenLastCalledWith({ result: { decision: 'accept' } });
});

it('命令未报告决定时按原生缺省支持一次批准或取消，不补造拒绝', () => {
  const control = new TurnControls('thread', false, vi.fn());
  control.started('turn');
  const respond = vi.fn(() => true);
  const request = { id: 0, method: 'item/commandExecution/requestApproval', respond,
    params: { ...scope, kind: 'command', command: '/usr/bin/printf approved-range', cwd: '/synthetic',
      reason: '只读取合成标记', networkApprovalContext: { protocol: 'https', host: 'example.test' } } };
  control.request(request);
  const card = control.detail().request!;
  expect(card).toMatchObject({ description: request.params.command, reason: request.params.reason,
    approvalAvailable: false, decisions: ['accept', 'cancel'], details: {
      cwd: { path: '/synthetic', source: 'operation' }, verifiedScope: null,
      requestedScope: expect.stringContaining('example.test'),
    },
  });
  expect(() => control.answer(card.token, { decision: 'accept' })).toThrow(expect.objectContaining({ code: 'CODEX_TOOL_CONTEXT_BLOCKED' }));
  expect(() => control.answer(card.token, { decision: 'decline' })).toThrow(expect.objectContaining({ code: 'CODEX_APPROVAL_INVALID' }));
  expect(respond).not.toHaveBeenCalled();
  control.answer(card.token, { decision: 'cancel' });
  expect(respond).toHaveBeenCalledExactlyOnceWith({ result: { decision: 'cancel' } });
});

it('尊重原生明确给出的空选项及仅供会话级授权的选项', () => {
  const control = new TurnControls('thread', true, vi.fn());
  control.started('turn');
  const respond = vi.fn(() => true);
  for (const [id, availableDecisions] of [[], ['acceptForSession']].entries()) {
    control.request({ id, method: 'item/commandExecution/requestApproval', respond,
      params: { ...scope, command: 'synthetic', availableDecisions } });
    const card = control.detail().request!;
    expect(card).toMatchObject({ decisions: [] });
    expect(() => control.answer(card.token, { decision: 'cancel' })).toThrow(expect.objectContaining({ code: 'CODEX_APPROVAL_INVALID' }));
    control.observe('serverRequest/resolved', { threadId: scope.threadId, requestId: id });
  }
  expect(respond).not.toHaveBeenCalled();
});

it('联网审批在原生回合自行完成时，仅收到请求关闭不能确认取消', () => {
  const save = vi.fn();
  const control = new TurnControls('thread', false, vi.fn(), undefined, save);
  const respond = vi.fn(() => true);
  control.started('turn');
  control.request({ id: 0, method: 'item/commandExecution/requestApproval', respond,
    params: { ...scope, networkApprovalContext: { host: 'example.test', protocol: 'https' },
      availableDecisions: ['cancel'] } });
  const { token } = control.detail().request!;
  control.answer(token, { decision: 'cancel' });
  expect(respond).toHaveBeenCalledExactlyOnceWith({ result: { decision: 'cancel' } });
  control.observe('serverRequest/resolved', { threadId: scope.threadId, requestId: 0 });
  expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'confirmed', decision: 'cancel' }));
  control.stop();
  control.finishCancellation(scope.turnId, false);
  expect(control.approvalCards()).toMatchObject([{ requestId: 0, state: 'unconfirmed' }]);
});

it('原生开始项里的最终文件更改覆盖较早的流式预览，并决定批准范围', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fw-control-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const control = new TurnControls('thread', false, vi.fn(), { turn: root, privateChat: root });
  control.started('turn');
  const respond = vi.fn(() => true);
  control.observe('item/fileChange/patchUpdated', { ...scope, changes: [
    { path: 'safe-preview.txt', diff: '+preview', kind: { type: 'add' } },
  ] });
  control.observe('item/started', { ...scope, item: { id: scope.itemId, type: 'fileChange', changes: [
    { path: '../outside.txt', diff: '+rewritten', kind: { type: 'add' } },
  ] } });
  control.request({ id: 0, method: 'item/fileChange/requestApproval', params: scope, respond });
  const card = control.detail().request!;
  expect(card).toMatchObject({ description: expect.stringContaining('../outside.txt'), approvalAvailable: false });
  expect(() => control.answer(card.token, { decision: 'accept' })).toThrow(expect.objectContaining({ code: 'CODEX_TOOL_CONTEXT_BLOCKED' }));
  expect(respond).not.toHaveBeenCalled();
});

it('补丁更新重发当前审批令牌，并按新修改显示批准范围', () => {
  const control = new TurnControls('thread', true, vi.fn());
  control.started('turn');
  const respond = vi.fn(() => true);
  const changes = (path: string) => [{ path, diff: '+value', kind: { type: 'add' } }];
  control.observe('item/started', { ...scope, item: { id: scope.itemId, type: 'fileChange', changes: changes('start') } });
  control.request({ id: 0, method: 'item/fileChange/requestApproval', params: scope, respond });
  const before = control.detail().request!;
  expect(before).toMatchObject({ description: expect.stringContaining('start'), approvalAvailable: true });
  control.observe('item/fileChange/patchUpdated', { ...scope, turnId: 'other', changes: changes('wrong') });
  expect(control.detail().request?.token).toBe(before.token);
  control.observe('item/fileChange/patchUpdated', { ...scope, changes: changes('after') });
  const after = control.detail().request!;
  expect(after).toMatchObject({ description: expect.stringContaining('after'), approvalAvailable: false,
    details: { filePreview: true, verifiedScope: null } });
  expect(() => control.answer(before.token, { decision: 'accept' })).toThrow();
  expect(after).toHaveProperty('id', before.type !== 'input' ? before.id : undefined);
  control.observe('item/fileChange/patchUpdated', { ...scope, changes: [
    { path: 'old.txt', diff: '-old\n+new', kind: { type: 'update', move_path: 'new.txt' } },
  ] });
  const moved = control.detail().request!;
  expect(moved).toMatchObject({ description: expect.stringContaining('new.txt') });
  control.request({ id: 1, method: 'item/fileChange/requestApproval', params: scope, respond });
  control.answer(moved.token, { decision: 'cancel' });
  expect(control.detail()).toEqual({ activeTurnId: 'turn', interrupting: true });
  expect(respond).toHaveBeenCalledWith({ result: { decision: 'cancel' } });
  control.stop();
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 0 });
  expect(control.approvalCards()[0]).toMatchObject({ state: 'submitting' });
  control.finishCancellation('turn', true);
  expect(control.approvalCards()[0]).toMatchObject({ state: 'confirmed', decision: 'cancel' });
});

it('仅在等待人作决定时暂停超时，决定由原生确认后才允许生成中断', async () => {
  vi.useFakeTimers();
  try {
    const start = Date.now();
    const control = new TurnControls('thread', true, vi.fn());
    control.started('turn');
    control.request({ id: 0, method: 'item/commandExecution/requestApproval',
      params: { ...scope, command: 'task', availableDecisions: ['decline'] }, respond: vi.fn(() => true) });
    vi.advanceTimersByTime(700_000);
    expect(control.remainingWait(start, 600_000)).toBe(600_000);
    await expect(control.interrupt('turn')).rejects.toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
    control.answer(control.detail().request!.token, { decision: 'decline' });
    await expect(control.interrupt('turn')).rejects.toMatchObject({ code: 'CODEX_TURN_ACTIVE' });
    control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 0 });
    await control.interrupt('turn');
    vi.advanceTimersByTime(600_000);
    expect(control.remainingWait(start, 600_000)).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('本连接确认前只显示等待，类型不同的 ID、旧令牌和重复请求不能确认决定', () => {
  const save = vi.fn();
  const control = new TurnControls('thread', true, vi.fn(), undefined, save);
  control.started('turn');
  const respond = vi.fn(() => true);
  const request = { id: 0, method: 'item/commandExecution/requestApproval', params: { ...scope, command: 'synthetic' }, respond };
  control.request(request);
  const { token } = control.detail().request!;
  control.answer(token, { decision: 'accept' });
  expect(control.approvalCards()).toMatchObject([{ state: 'submitting', requestId: 0 }]);
  expect(() => control.answer(token, { decision: 'accept' })).toThrow();
  control.request(request);
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: '0' });
  control.observe('serverRequest/resolved', { threadId: 'other-thread', requestId: 0 });
  expect(respond).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 0 });
  control.observe('serverRequest/resolved', { threadId: 'thread', requestId: 0 });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    ...scope, requestId: 0, state: 'confirmed', decision: 'accept',
  }));
  expect(save.mock.calls[0]?.[0]).not.toHaveProperty('token');
});

it.each([true, false])('连接断开且无确认时保留未知状态（可写：%s）', writable => {
  const save = vi.fn();
  const control = new TurnControls('thread', true, vi.fn(), undefined, save);
  control.started('turn');
  control.request({ id: 0, method: 'item/commandExecution/requestApproval', params: { ...scope, command: 'synthetic' }, respond: () => writable });
  const { token } = control.detail().request!;
  if (writable) control.answer(token, { decision: 'accept' });
  else expect(() => control.answer(token, { decision: 'accept' })).toThrow();
  control.stop();
  expect(control.approvalCards()).toMatchObject([{ state: 'unconfirmed' }]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]?.[0]).not.toHaveProperty('decision');
  expect(() => control.answer(token, { decision: 'accept' })).toThrow();
});
