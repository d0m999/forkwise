import { chatMenuAction, chooseConversation, chooseConversationScope, conversationOption, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const terra = 'gpt-6.1-terra';
const luna = 'gpt-6-luna';

for (const withdraw of [false, true]) test(`输入盒用 Enter 发送，中断后${withdraw ? '不复活被撤回的片段' : '保住已见尾段和下一条草稿'}`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'composer', threadId: 'composer-thread', model: luna };
  const answer = { id: 'partial-answer', role: 'assistant', text: '已收到的合成回答' };
  let phase: 'idle' | 'running' | 'stopping' | 'interrupted' = 'idle';
  let finishInterrupt!: () => void;
  const interruptReady = new Promise<void>(resolve => { finishInterrupt = resolve; });
  const submissions: unknown[] = [];
  const interrupts: unknown[] = [];
  let readsWhileStopping = 0;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      submissions.push(route.request().postDataJSON());
      phase = 'running';
    }
    if (path.endsWith('/interrupt')) {
      interrupts.push(route.request().postDataJSON());
      await interruptReady;
      phase = 'stopping';
    }
    if (path.endsWith('/' + row.id) && phase === 'stopping') readsWhileStopping++;
    const busy = phase === 'running' || phase === 'stopping';
    return route.fulfill({ json: { ...row, busy, ...(busy && { activeTurnId: 'turn' }),
      ...((phase === 'running' || (phase === 'stopping' && withdraw)) && { receivedCharacters: answer.text.length }),
      ...(phase === 'stopping' && { interrupting: true }),
      ...(phase !== 'idle' && { nativeTurn: { id: 'turn', status: busy && (phase !== 'stopping' || withdraw) ? 'inProgress' : 'interrupted' } }),
      messages: phase === 'running' ? [{ ...answer, preview: true }] : [] } });
  });
  await page.clock.install();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  const stop = chat.getByRole('button', { name: '中断本轮', exact: true });
  const model = chat.getByRole('button', { name: '本轮模型', exact: true });
  await model.press('Enter');
  const menu = chat.getByRole('menu', { name: '本轮模型选项' });
  const unavailable = menu.getByRole('menuitemradio', { name: /Terra/ });
  await expect(menu.getByRole('menuitemradio', { name: 'Luna', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(unavailable).toBeFocused();
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toContainText('当前 Codex 未提供此模型');
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(model).toBeFocused();
  await editor.fill('首轮');
  const sendBox = await send.boundingBox();
  await editor.press('Enter');
  await expect.poll(() => submissions, { timeout: 2000 }).toEqual([{ text: '首轮' }]);
  await expect(stop).toBeEnabled();
  const visibleAnswer = chat.getByRole('log').getByText(answer.text);
  await expect(visibleAnswer).toBeVisible();
  await expect(send).toHaveCount(0);
  await expect(model).toBeDisabled();
  await expect(chat.getByRole('switch', { name: '计划模式', exact: true })).toBeDisabled();
  const stopBox = (await stop.boundingBox())!;
  expect(stopBox.x).toBe(sendBox!.x);
  expect(stopBox.width).toBe(sendBox!.width);
  await editor.fill('下条草稿');
  await editor.press('Enter');
  await editor.press('ControlOrMeta+Enter');
  await expect(editor).toHaveText('下条草稿');
  expect(interrupts).toEqual([]);
  await stop.click();
  await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toBeDisabled();
  await expect(chat.getByRole('group', { name: 'Codex 运行状态' }).getByText('正在中断…', { exact: true })).toBeVisible();
  await expect.poll(() => interrupts).toEqual([{ turnId: 'turn' }]);
  const stoppingBox = (await chat.getByRole('button', { name: '正在中断…', exact: true }).boundingBox())!;
  finishInterrupt();
  await expect.poll(() => readsWhileStopping).toBeGreaterThan(0);
  if (withdraw) await expect(visibleAnswer).toHaveCount(0);
  else await expect(visibleAnswer).toBeVisible();
  await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toBeDisabled();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  phase = 'interrupted';
  const divider = chat.getByRole('separator', { name: '本轮已中断' });
  for (let tick = 0; tick < 30 && !await divider.count(); tick++) await page.clock.runFor(50);
  await expect(divider).toBeVisible();
  // A second pointer activation on the old stop position must not send the next draft.
  await page.mouse.click(stoppingBox.x + stoppingBox.width / 2, stoppingBox.y + stoppingBox.height / 2);
  await send.evaluate(button => button.scrollIntoView({ block: 'nearest' }));
  expect(await send.isDisabled()).toBe(true);
  const cooledBox = (await send.boundingBox())!;
  const center = { x: cooledBox.x + cooledBox.width / 2, y: cooledBox.y + cooledBox.height / 2 };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('.agent-chat-compose-action-slot'), center)).toBe(true);
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.clock.runFor(350);
  expect(await send.isDisabled()).toBe(true);
  await page.mouse.up();
  await expect(send).toBeEnabled();
  await page.clock.resume();
  await expect(editor).toHaveText('下条草稿');
  if (withdraw) await expect(visibleAnswer).toHaveCount(0);
  else {
    await expect(visibleAnswer).toBeVisible();
    await expect(chat.getByText('中断前已显示的片段')).toBeVisible();
  }
  expect(submissions).toEqual([{ text: '首轮' }]);
  expect(interrupts).toEqual([{ turnId: 'turn' }]);
  await editor.press('Enter');
  await expect.poll(() => submissions).toEqual([{ text: '首轮' }, { text: '下条草稿' }]);
});

test('先读到接单时开放停止与下一份草稿，迟到的发送回包不覆盖真实终态', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'slow-ack', threadId: 'slow-ack-thread', model: luna };
  const turnId = 'started-turn';
  const question = { id: 'verified-question', role: 'user', text: '发送这道题' };
  const started = { ...row, activeTurnId: turnId, busy: true, nativeTurn: { id: turnId, status: 'inProgress' }, messages: [question] };
  let phase: 'idle' | 'preparing' | 'running' | 'waiting-readback' | 'stopped' = 'idle';
  const release = Promise.withResolvers<void>();
  const requestReachedServer = Promise.withResolvers<void>();
  const firstIdleReadback = Promise.withResolvers<void>();
  const writes: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      writes.push('send');
      await requestReachedServer.promise;
      phase = 'preparing';
      await release.promise;
      return route.fulfill({ json: started });
    }
    if (path.endsWith('/interrupt')) {
      writes.push(route.request().postDataJSON().turnId);
      phase = 'stopped';
    }
    if (phase === 'idle' && writes.length) firstIdleReadback.resolve();
    const detail = phase === 'running' ? started : phase === 'preparing' ? { ...row, busy: true, messages: [question] } :
      phase === 'stopped' ? { ...row, busy: false, nativeTurn: { id: turnId, status: 'interrupted' }, messages: [question] } :
      { ...row, busy: false, messages: [] };
    return route.fulfill({ json: detail });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  try {
    await draft.fill(question.text);
    await draft.press('Enter');
    await firstIdleReadback.promise;
    await expect(draft).toHaveText(question.text);
    await expect(draft).toHaveAttribute('aria-readonly', 'true');
    requestReachedServer.resolve();
    await expect(chat.getByRole('log').getByText(question.text)).toBeVisible();
    await expect(draft).toHaveText(question.text);
    await expect(draft).toHaveAttribute('aria-readonly', 'true');
    await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
    phase = 'running';
    const stop = chat.getByRole('button', { name: '中断本轮', exact: true });
    await expect(stop).toBeEnabled();
    await expect(draft).toBeEmpty();
    await expect(draft).toHaveAttribute('aria-readonly', 'false');
    await draft.fill('独立的下一条');
    phase = 'waiting-readback';
    await expect(stop).toHaveCount(0);
    await expect(chat.getByRole('log').getByText(question.text)).toBeVisible();
    await expect(chat.getByRole('button', { name: '本轮模型', exact: true })).toBeDisabled();
    phase = 'running';
    await stop.click();
    await expect(chat.getByRole('log').getByText('本轮已中断')).toBeVisible();
    const status = chat.getByRole('group', { name: 'Codex 运行状态' });
    await expect(status.getByText('等待发送回执…', { exact: true })).toBeVisible();
    await expect(status.getByRole('status')).toHaveText('正在等待 Codex 确认已收到消息。');
    await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
    release.resolve();
    await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
    await expect(chat.getByRole('log').getByText('本轮已中断')).toBeVisible();
    await expect(stop).toHaveCount(0);
    await expect(draft).toHaveText('独立的下一条');
    expect(writes).toEqual(['send', turnId]);
  } finally {
    requestReachedServer.resolve();
    release.resolve();
  }
});

for (const scenario of ['后续审批', '实际接单的是后续回合', '后续终态无旧分隔线', '后续失败无旧分隔线', '读取权限失效'] as const) {
  test(`迟到发送回包保留同范围新读回（${scenario}）`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { projectId, id: 'receipt-order', threadId: 'shared-thread', model: luna };
    const first = 'turn-first', next = 'turn-next';
    const own = scenario === '实际接单的是后续回合' ? next : first;
    const message = { id: 'question', role: 'user', text: '合成原题' };
    const fragment = { id: 'preview', role: 'assistant', text: '只能暂时查看的片段', preview: true };
    const approval = { id: 'next-approval', turnId: next, threadId: row.threadId, itemId: 'tool', type: 'command',
      requestId: 1, token: 'next-token', state: 'pending', description: '后续回合的待批操作', approvalAvailable: true, decisions: ['accept'] };
    const holdReceipt = Promise.withResolvers<void>();
    const holdLaterReads = Promise.withResolvers<void>();
    const laterRead = Promise.withResolvers<void>();
    let phase: 'idle' | 'first' | 'next' = 'idle';
    let sent = false;
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (path.endsWith('/turns')) {
        phase = 'first';
        await holdReceipt.promise;
        sent = true;
        return route.fulfill({ status: 202, json: { ...row, busy: true, activeTurnId: own,
          nativeTurn: { id: own, status: 'inProgress' }, messages: [message, fragment] } });
      }
      if (sent) {
        laterRead.resolve();
        await holdLaterReads.promise;
      }
      if (phase === 'next' && scenario === '读取权限失效') return route.fulfill({ status: 403, json: { message: '会话详情暂不可查看' } });
      if (phase === 'next' && scenario === '后续审批') return route.fulfill({ json: { ...row, busy: true, pendingApproval: true,
        activeTurnId: next, nativeTurn: { id: next, status: 'inProgress' }, request: approval,
        messages: [message, { id: 'turn-status-' + first, role: 'turn-status', turnStatus: 'completed', text: '' },
          { id: 'approval-next', role: 'approval', approval, text: '' }] } });
      if (phase === 'next') return route.fulfill({ json: { ...row, busy: false,
        nativeTurn: { id: next, status: scenario === '后续失败无旧分隔线' ? 'failed' : 'completed' },
        ...(scenario === '后续失败无旧分隔线' && { draftFailureTurnId: next, error: '后续回合的合成失败', errorPresentation: {
          terminal: { turnId: next, status: 'failed', announcement: '后续回合的合成失败' },
          parts: [{ kind: 'terminal', text: '后续回合的合成失败' }],
        } }),
        messages: [message, { id: 'answer', role: 'assistant', text: '后续回合已返回' }] } });
      return route.fulfill({ json: { ...row, busy: phase === 'first',
        ...(phase === 'first' && { activeTurnId: first, nativeTurn: { id: first, status: 'inProgress' } }),
        messages: phase === 'first' ? [message, fragment] : [] } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const preview = chat.getByRole('log').getByText(fragment.text);
    const stop = chat.getByRole('button', { name: '中断本轮', exact: true });
    const send = chat.getByRole('button', { name: '发送', exact: true });
    const approve = chat.getByRole('button', { name: '批准', exact: true });
    try {
      await editor.fill(message.text);
      await editor.press('Enter');
      await expect(preview).toBeVisible();
      await expect(stop).toBeEnabled();
      await expect(editor).toBeEmpty();
      await editor.fill('保留的下一稿');
      phase = 'next';
      if (scenario === '后续审批') await expect(approve).toBeEnabled();
      else if (scenario === '读取权限失效') await expect(chat.getByRole('alert')).toHaveText('会话详情暂不可查看');
      else await expect(chat.getByRole('log').getByText('后续回合已返回')).toBeVisible();
      holdReceipt.resolve();
      await laterRead.promise;
      await expect(preview).toHaveCount(0);
      await expect(stop).toHaveCount(0);
      if (scenario === '后续审批') await expect(approve).toBeEnabled();
      else if (scenario === '读取权限失效') await expect(chat.getByRole('alert')).toHaveText('会话详情暂不可查看');
      else if (scenario === '后续终态无旧分隔线' || scenario === '后续失败无旧分隔线') {
        await expect(send).toBeDisabled();
        holdLaterReads.resolve();
        await expect(send).toBeEnabled();
        await expect(chat.getByRole('button', { name: '本轮模型', exact: true })).toBeEnabled();
        await expect(chat.getByRole('switch', { name: '计划模式', exact: true })).toBeEnabled();
        await expect(chat.getByRole('log').getByText('后续回合已返回')).toBeVisible();
        await expect(chat.getByRole('button', { name: '恢复发送前的原题', exact: true })).toBeEnabled();
        await expect(chat.getByRole('alert')).toHaveCount(0);
        if (scenario === '后续失败无旧分隔线') await expect(chat.locator('.agent-chat-error')).toHaveText('后续回合的合成失败');
      } else await expect(send).toBeEnabled();
      await expect(editor).toHaveText('保留的下一稿');
      if (scenario === '后续终态无旧分隔线' || scenario === '后续失败无旧分隔线') {
        await chat.getByRole('button', { name: '恢复发送前的原题', exact: true }).click();
        await expect(editor).toHaveText(message.text);
        await editor.press('ControlOrMeta+z');
        await expect(editor).toHaveText('保留的下一稿');
      }
    } finally {
      holdReceipt.resolve();
      holdLaterReads.resolve();
    }
  });
}

for (const previous of [
  { status: 'interrupted', label: '本轮已中断', code: 'CODEX_MODEL_MISMATCH' },
  { status: 'failed', label: '本轮失败', code: 'CODEX_CWD_MISMATCH' },
] as const) test(`上轮 ${previous.status} 后派发前被拒，底栏显示最新发送失败`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'before-dispatch', threadId: 'same-thread', model: luna };
  const old = { id: 'previous-turn', status: previous.status };
  const history = [
    { id: 'previous-question', role: 'user', text: '上一轮问题' },
    { id: 'turn-status-' + old.id, role: 'turn-status', turnStatus: old.status, text: '' },
  ];
  const draftText = '本轮保留的原稿';
  const failureMessage = '原生预检明确拒绝，本轮尚未派发。';
  let stage: 'previous' | 'later' | 'running' | 'failed' = 'previous';
  let attempts = 0;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    const posting = path.endsWith('/turns');
    if (posting) {
      expect(route.request().postDataJSON().text).toBe(draftText);
      if (++attempts === 1) return route.fulfill({ status: 503, json: { code: previous.code, message: failureMessage } });
      stage = 'running';
    }
    const running = stage === 'running';
    const later = { id: 'later-turn', status: 'completed' };
    const next = { id: 'accepted-turn', status: running ? 'inProgress' : 'failed' };
    return route.fulfill({ status: posting ? 202 : 200, json: { ...row, busy: running,
      nativeTurn: stage === 'previous' ? old : stage === 'later' ? later : next,
      ...(running && { activeTurnId: next.id }),
      ...(stage === 'failed' && { draftFailureTurnId: next.id, error: '已接单的回合执行失败。' }),
      messages: stage === 'running' || stage === 'failed' ? [...history, { id: 'accepted-question', role: 'user', text: draftText }] : history,
    } });
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  const divider = chat.getByRole('log').locator('[data-message-id="turn-status-previous-turn"]')
    .getByRole('separator', { name: previous.label });
  await expect(status.getByText(previous.label, { exact: true })).toBeVisible();
  await editor.fill(draftText);
  await editor.press('Enter');
  await expect(chat.getByRole('alert').filter({ hasText: failureMessage })).toBeVisible();
  await expect(status.getByText('发送失败', { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(divider).toBeVisible();
  await expect(editor).toHaveText(draftText);
  expect(attempts).toBe(1);

  stage = 'later';
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(status.getByText('本轮已完成', { exact: true })).toBeVisible();
  await expect(divider).toBeVisible();
  await editor.press('Enter');
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeEnabled();
  stage = 'failed';
  await expect(status.getByText('本轮失败', { exact: true })).toBeVisible();
  await expect(editor).toHaveText(draftText);
  await expect(divider).toBeVisible();
  expect(attempts).toBe(2);
});

for (const evidence of ['旧回合失败与新回合中断并存', '后续回合终态仍带未确认历史', '只有结构化本机失败终态', '结构化本机失败先于发送回执'] as const)
test(`只按本机回合身份恢复原题（${evidence}）`, async ({ page, workspace }) => {
  const unresolved = evidence === '后续回合终态仍带未确认历史';
  const early = evidence === '结构化本机失败先于发送回执';
  const structuredOnly = evidence === '只有结构化本机失败终态' || early;
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'failure-owner', threadId: 'same-thread', model: luna };
  const own = 'own-turn', other = 'other-turn';
  const question = { id: 'question', role: 'user', text: '本机的合成原题' };
  const incomplete = '原生历史尚未确认本轮结果，请重新读取会话。';
  const otherError = unresolved ? '另一回合已完成。' : '另一回合已中断。';
  const ownError = unresolved || structuredOnly ? '已确认本机回合执行失败。' : '此回合未能完成原题。';
  let stage: 'idle' | 'same' | 'other' | 'verified' = 'idle';
  const holdAck = Promise.withResolvers<void>();
  const started = { ...row, busy: true, activeTurnId: own, nativeTurn: { id: own, status: 'inProgress' }, messages: [question] };
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      stage = 'same';
      if (early) await holdAck.promise;
      return route.fulfill({ status: 202, json: started });
    }
    if (stage === 'same') return route.fulfill({ json: started });
    const divider = { id: 'turn-status-' + own, role: 'turn-status', turnStatus: 'failed', text: '' };
    if (unresolved && stage === 'other') return route.fulfill({ json: { ...row, busy: false,
      nativeTurn: { id: other, status: 'completed' }, error: incomplete, messages: [question] } });
    if (stage === 'other' || stage === 'verified') {
      const confirmedOwn = stage === 'verified' || structuredOnly;
      const otherStatus = unresolved || structuredOnly ? 'completed' : 'interrupted';
      const terminal = confirmedOwn ? { turnId: own, status: 'failed', announcement: ownError } :
        { turnId: other, status: otherStatus, announcement: otherError };
      const parts = [{ kind: 'terminal', text: terminal.announcement }];
      return route.fulfill({ json: { ...row, busy: false, nativeTurn: { id: other, status: otherStatus }, error: parts.map(part => part.text).join(''),
        errorPresentation: { terminal, parts }, ...(confirmedOwn && !structuredOnly && { draftFailureTurnId: own }),
        messages: structuredOnly ? [question] : [question, divider] } });
    }
    return route.fulfill({ json: { ...row, busy: false, messages: [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  const recover = chat.getByRole('button', { name: '恢复发送前的原题', exact: true });
  try {
    await editor.fill(question.text);
    await editor.press('Enter');
    await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeEnabled();
    await expect(editor).toBeEmpty();
    await editor.fill('保持独立的下一稿');
    stage = 'other';
    if (!structuredOnly && !unresolved) await expect(chat.locator('.agent-chat-error').filter({ hasText: otherError })).toBeVisible();
    if (unresolved) {
      await expect(chat.getByRole('alert')).toHaveText(incomplete);
      await expect(send).toBeDisabled();
      await expect(recover).toHaveCount(0);
      stage = 'verified';
    }
    if (early) {
      await expect(chat.locator('.agent-chat-error').filter({ hasText: ownError })).toBeVisible();
      await expect(send).toBeDisabled();
      await expect(recover).toHaveCount(0);
      holdAck.resolve();
    }
    await expect(recover).toBeVisible();
    await expect(chat.locator('.agent-chat-error').filter({ hasText: ownError })).toBeVisible();
    await expect(send).toBeEnabled();
    await expect(editor).toHaveText('保持独立的下一稿');
    await recover.click();
    await expect(editor).toHaveText(question.text);
    await editor.press('ControlOrMeta+z');
    await expect(editor).toHaveText('保持独立的下一稿');
  } finally { holdAck.resolve(); }
});

for (const { early, hasNext } of [{ early: false, hasNext: true }, { early: true, hasNext: true }, { early: false, hasNext: false }])
test(`中断后来源受限时可恢复原题且无额外失败播报（${early ? '早于' : '晚于'}发送回执，${hasNext ? '有下一稿' : '下一稿为空'}）`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'interrupted-with-source-restriction', threadId: 'same-thread', model: luna };
  const turnId = 'own-turn';
  const question = { id: 'question', role: 'user', text: '本机的合成原题' };
  const interrupted = '此轮已中断。';
  const sourceRestriction = '原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。';
  const started = { ...row, busy: true, activeTurnId: turnId, nativeTurn: { id: turnId, status: 'inProgress' }, messages: [question] };
  const holdAck = Promise.withResolvers<void>();
  let stage: 'idle' | 'running' | 'restricted' = 'idle';
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      stage = 'running';
      if (early) await holdAck.promise;
      return route.fulfill({ status: 202, json: started });
    }
    if (stage === 'running') return route.fulfill({ json: started });
    if (stage === 'restricted') return route.fulfill({ json: { ...row, busy: false,
      nativeTurn: { id: turnId, status: 'interrupted' }, draftFailureTurnId: turnId, messages: [question],
      error: interrupted + sourceRestriction,
      errorPresentation: { terminal: { turnId, status: 'interrupted' }, parts: [
        { kind: 'terminal', text: interrupted }, { kind: 'independent', text: sourceRestriction },
      ] },
    } });
    return route.fulfill({ json: { ...row, busy: false, messages: [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const recover = chat.getByRole('button', { name: '恢复发送前的原题', exact: true });
  const next = '独立的下一稿';
  try {
    await editor.fill(question.text);
    await editor.press('Enter');
    await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeEnabled();
    await expect(editor).toBeEmpty();
    if (hasNext) await editor.fill(next);
    stage = 'restricted';
    await expect(chat.getByRole('separator', { name: '本轮已中断' })).toBeVisible();
    await expect(chat.getByText(interrupted, { exact: true })).toBeVisible();
    if (early) {
      await expect(recover).toHaveCount(0);
      holdAck.resolve();
    }
    if (hasNext) await expect(recover).toBeEnabled();
    else await expect(editor).toHaveText(question.text);
    await expect(chat.getByRole('alert')).toHaveText(sourceRestriction, { timeout: 3000 });
    if (hasNext) {
      await expect(editor).toHaveText(next);
      await recover.click();
      await expect(editor).toHaveText(question.text);
      await editor.press('ControlOrMeta+z');
      await expect(editor).toHaveText(next);
    } else await expect(recover).toHaveCount(0);
  } finally { holdAck.resolve(); }
});

for (const local of [false, true]) test(`${local ? '另一标签页' : '同线程外部回合'}发来同句，拒绝后保住原题${local ? '和下一稿' : ''}`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'external-while-sending', threadId: 'shared-thread', external: true, model: luna };
  const text = '外部会话也问了同一句';
  const release = Promise.withResolvers<void>();
  let external = false;
  let finished = false;
  let nextSent = false;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      if (local && finished) {
        expect(route.request().postDataJSON()).toEqual({ text: '这是独立下一稿', confirmedMaterials: [] });
        nextSent = true;
        return route.fulfill({ json: { ...row, busy: false, messages: [{ id: 'next-question', role: 'user', text: '这是独立下一稿' }] } });
      }
      external = true;
      await release.promise;
      return route.fulfill({ status: 409, json: { message: '原生会话已有其他操作' } });
    }
    return route.fulfill({ json: { ...row, busy: external && !finished,
      ...(external && { nativeTurn: { id: 'external-turn', status: finished ? 'completed' : 'inProgress' } }),
      ...(local && external && !finished && { activeTurnId: 'external-turn' }),
      messages: nextSent ? [{ id: 'next-question', role: 'user', text: '这是独立下一稿' }] : external ? [{ id: 'external-question', role: 'user', text }] : [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const disclosure = chat.getByRole('region', { name: '确认材料外传' });
  try {
    await draft.fill(text);
    await draft.press('Enter');
    await disclosure.getByRole('checkbox').check();
    await disclosure.getByRole('button', { name: '确认并发送', exact: true }).click();
    await expect(chat.getByRole('log').getByText(text)).toBeVisible();
    if (local) {
      await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeEnabled();
      await expect(draft).toBeEmpty();
      await draft.fill('这是独立下一稿');
      finished = true;
      await expect(chat.getByText('等待发送回执…')).toBeVisible();
      await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
    } else {
      await expect(draft).toHaveText(text);
      await expect(draft).toHaveAttribute('aria-readonly', 'true');
      await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
    }
    release.resolve();
    await expect(chat.getByRole('alert').filter({ hasText: '原生会话已有其他操作' })).toBeVisible();
    if (local) {
      await expect(draft).toHaveText('这是独立下一稿');
      await chat.getByRole('button', { name: '发送', exact: true }).click();
      await disclosure.getByRole('checkbox').check();
      await disclosure.getByRole('button', { name: '确认并发送', exact: true }).click();
      await expect(chat.getByRole('log').getByText('这是独立下一稿')).toBeVisible();
      await chat.getByRole('button', { name: '恢复发送前的原题', exact: true }).click();
      await expect(draft).toHaveText(text);
      await draft.press('ControlOrMeta+z');
      await expect(draft).toBeEmpty();
    } else await expect(draft).toHaveText(text);
  } finally { release.resolve(); }
});

test('切换范围并中断另一轮后，丢失回包的中断仍等所属回合确认', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const origin = { projectId, id: 'origin', threadId: 'origin-thread', model: luna };
  const other = { id: 'other', threadId: 'other-thread', model: luna, messages: [] };
  const turnId = 'origin-turn';
  const otherTurnId = 'other-turn';
  const interrupted: string[] = [];
  let phase: 'running' | 'unconfirmed' | 'interrupted' = 'running';
  let offline = false;
  let otherRunning = true;
  let release!: () => void;
  const atServer = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: url.searchParams.has('projectId') ? [origin] : [other] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/' + other.id + '/interrupt')) {
      expect(url.searchParams.has('projectId')).toBe(false);
      interrupted.push(route.request().postDataJSON().turnId);
      otherRunning = false;
    }
    if (path.includes('/' + other.id)) return route.fulfill({ json: { ...other, busy: otherRunning,
      ...(otherRunning && { activeTurnId: otherTurnId }), nativeTurn: { id: otherTurnId, status: otherRunning ? 'inProgress' : 'completed' } } });
    if (path.endsWith('/interrupt')) {
      expect(url.searchParams.get('projectId')).toBe(projectId);
      interrupted.push(route.request().postDataJSON().turnId);
      await atServer;
      phase = 'unconfirmed';
      return route.abort('connectionreset');
    }
    if (offline) return route.abort('internetdisconnected');
    const running = phase === 'running';
    return route.fulfill({ json: { ...origin, busy: running, ...(running && { activeTurnId: turnId }), messages: [],
      nativeTurn: { id: phase === 'unconfirmed' ? 'preceding-turn' : turnId,
        status: phase === 'unconfirmed' ? 'completed' : running ? 'inProgress' : 'interrupted' } } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const stop = chat.getByRole('button', { name: '中断本轮', exact: true });
  try {
    await draft.fill('原项目的下一条');
    await stop.click();
    await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toBeDisabled();
    await expect.poll(() => interrupted).toEqual([turnId]);
    await chooseConversationScope(chat, 'none');
    await draft.fill('无项目的独立草稿');
    await stop.click();
    await expect(chat.getByRole('log').getByText('本轮已完成')).toBeVisible();
    release();
    await expect.poll(() => phase).toBe('unconfirmed');
    await expect(draft).toHaveText('无项目的独立草稿');
    await expect(chat.getByRole('log').getByText('本轮已中断')).toHaveCount(0);
    await chooseConversationScope(chat, 'current');
    await expect(draft).toHaveText('原项目的下一条');
    await expect(chat.getByText('中断结果尚未确认。请刷新对话。')).toBeVisible();
    offline = true;
    await expect(chat.getByRole('alert').filter({ hasText: '暂时无法读取对话。' })).toBeVisible();
    const status = chat.getByRole('group', { name: 'Codex 运行状态' });
    await expect(status.getByText('中断结果尚未确认。请刷新对话。', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(status.getByText('权限未核验', { exact: true })).toBeVisible();
    await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toBeDisabled();
    await expect(chat.getByRole('button', { name: '发送', exact: true })).toHaveCount(0);
    await draft.press('Enter');
    offline = false;
    phase = 'interrupted';
    await expect(chat.getByRole('log').getByText('本轮已中断')).toBeVisible();
    expect(interrupted).toEqual([turnId, otherTurnId]);
  } finally {
    release();
  }
});

for (const denied of [false, true]) test(`发送回包未到时切换范围，${denied ? '晚到的拒绝留在原对话' : '只提交原草稿一次'}`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const first = { projectId, id: 'project-send', threadId: 'project-thread', model: luna, busy: false };
  const other = { id: 'no-project-send', threadId: 'no-project-thread', model: luna, busy: false };
  const sent: { id: string; text: string }[] = [];
  const messages = new Map<string, { id: string; role: string; text: string }[]>();
  let release!: () => void;
  const atServer = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const row = url.searchParams.has('projectId') ? first : other;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      const { text } = route.request().postDataJSON();
      sent.push({ id: row.id, text });
      if (row === first && sent.filter(write => write.id === first.id).length === 1) {
        await atServer;
        if (denied) return route.fulfill({ status: 400, json: { message: '当前原题超过长度限制' } });
      }
      messages.set(row.id, [{ id: row.id, role: 'user', text }]);
    }
    return route.fulfill({ json: { ...row, messages: messages.get(row.id) ?? [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  try {
    await draft.fill('项目消息');
    await draft.press('Enter');
    await expect.poll(() => sent).toEqual([{ id: first.id, text: '项目消息' }]);
    await chooseConversationScope(chat, 'none');
    await draft.fill('无项目消息');
    await draft.press('Enter');
    await expect(chat.getByRole('log').getByText('无项目消息')).toBeVisible();
    await chooseConversationScope(chat, 'current');
    await expect(draft).toHaveText('项目消息');
    await expect(send).toBeDisabled();
    await draft.press('Enter');
    await draft.press('ControlOrMeta+Enter');
    expect(sent).toEqual([{ id: first.id, text: '项目消息' }, { id: other.id, text: '无项目消息' }]);
    if (denied) await chooseConversationScope(chat, 'none');
    release();
    if (denied) {
      await expect(chat.getByText('当前原题超过长度限制')).toHaveCount(0);
      await chooseConversationScope(chat, 'current');
      await expect(chat.getByRole('alert')).toHaveText('当前原题超过长度限制');
      await expect(draft).toHaveText('项目消息');
      await draft.press('Enter');
      await expect(chat.getByText('当前原题超过长度限制')).toHaveCount(0);
    }
    await expect(chat.getByRole('log').getByText('项目消息')).toBeVisible();
    await expect(draft).toBeEmpty();
  } finally {
    release();
  }
});

for (const outcome of ['failed', 'interrupted']) {
  test(`回合状态只播报当前原生回合的开始与确认终态，流式与冷读历史保持安静（${outcome}）`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { projectId, id: 'current-conversation', threadId: 'current-thread', model: luna };
    const archived = { ...row, id: 'old-conversation', threadId: 'old-thread' };
    const historical = { id: 'turn-status-cold-history', role: 'turn-status', turnStatus: 'completed', text: '' };
    let turnId = 'cold-history';
    let busy = false;
    let status = 'completed';
    let characters = 0;
    let waiting = false;
    let readbacks = 0;
    let offline = false;
    const reason = outcome === 'failed' ? '此回合未完成，请检查 Codex、模型和网络后再试。' : '此回合已中断。';
    const unconfirmed = '原生历史尚未确认本轮结果，请重新读取会话。';
    const readFailure = '原生对话详情暂时不可读取';
    await page.route('**/api/agent-chat/**', route => {
      const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path === '/conversations') return route.fulfill({ json: { conversations: [{ ...row, pendingApproval: waiting }, archived] } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (path.endsWith('/context')) return route.fulfill({ json: { pinnedCards: [], pinnedPdfs: [], pinnedObjects: [] } });
      if (path.endsWith('/' + archived.id)) return route.fulfill({ json: { ...archived, busy: false, messages: [historical],
        nativeTurn: { id: 'cold-history', status: 'completed' } } });
      if (path.endsWith('/turns')) {
        const { text } = route.request().postDataJSON();
        turnId = text === '会完成' ? 'will-complete' : 'will-fail';
        busy = true;
        status = 'inProgress';
        characters = 12;
      }
      if (path.endsWith('/' + row.id)) {
        readbacks++;
        if (offline) return route.fulfill({ status: 503, json: { message: readFailure } });
      }
      const approval = { id: 'approval', type: 'command', threadId: row.threadId, turnId, itemId: 'tool-item',
        requestId: 0, token: 'approval-token', state: 'pending', description: '等待处理合成请求', approvalAvailable: false, decisions: ['decline'] };
      return route.fulfill({ json: { ...row, busy, ...(busy && { activeTurnId: turnId }), receivedCharacters: characters,
        nativeTurn: { id: status === 'pending-readback' ? 'cold-history' : turnId, status: status === 'pending-readback' ? 'completed' : status },
        ...(status === 'pending-readback' && !busy && { error: unconfirmed }),
        ...(status === outcome && { error: reason, errorPresentation: { terminal: { turnId, status: outcome, announcement: reason },
          parts: [{ kind: 'terminal', text: reason }],
        },
          ...(outcome === 'failed' && { draftFailureTurnId: turnId }),
        }),
        ...(waiting && { request: approval, pendingApproval: true }),
        messages: [historical,
          ...(status === 'inProgress' ? [{ id: 'stream', role: 'assistant', text: '合成流式正文'.repeat(characters) }] : []),
          ...(waiting ? [{ id: 'approval-approval', role: 'approval', text: '', approval }] : []),
        ],
      } });
    });

    const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
    await toggle.click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const log = chat.getByRole('log');
    const live = chat.getByRole('region', { name: '回合状态' });
    const approvals = chat.getByRole('region', { name: '待批准请求状态' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const send = chat.getByRole('button', { name: '发送', exact: true });
    const picker = conversationSwitcher(chat);
    await expect(log.getByText('本轮已完成')).toBeVisible();
    await expect(live).toHaveAttribute('aria-live', 'polite', { timeout: 2500 });
    await expect(live).toBeEmpty();
    await live.evaluate(node => {
      const monitor = new MutationObserver(records => {
        const current = JSON.parse(node.getAttribute('data-announcements') ?? '[]');
        for (const record of records) for (const entry of record.addedNodes) current.push(entry.textContent);
        node.setAttribute('data-announcements', JSON.stringify(current));
      });
      monitor.observe(node, { childList: true });
    });
    const heard = (values: string[]) => expect(live).toHaveAttribute('data-announcements', JSON.stringify(values));
    const started = 'Codex 正在处理当前回合…';
    const completed = '本轮已完成';
    await editor.fill('会完成');
    await send.click();
    await heard([started]);
    await expect(log).toHaveAttribute('aria-live', 'off');
    for (const count of [23, 37]) {
      characters = count;
      const progress = chat.getByText(`正在生成 · 已收到 ${count} 个字符`);
      await expect(progress).toBeVisible();
      await expect(progress).not.toHaveAttribute('aria-live', 'polite');
      await heard([started]);
    }
    waiting = true;
    await expect(approvals).toHaveText('对话 current-conversation · 待批准');
    await expect(live).toBeEmpty();
    await heard([started]);
    waiting = false;
    status = 'pending-readback';
    await expect(approvals).toBeEmpty();
    await heard([started]);
    busy = false;
    await expect(chat.getByText('正在生成 · 已收到 37 个字符')).toHaveCount(0);
    await expect(chat.getByRole('alert').filter({ hasText: unconfirmed })).toBeVisible();
    await heard([started]);
    status = 'completed';
    await (await chatMenuAction(chat, '刷新')).click();
    await heard([started, completed]);

    await editor.fill('会失败');
    await send.click();
    await heard([started, completed, started]);
    await editor.focus();
    busy = false;
    status = outcome;
    await expect(chat.locator('.agent-chat-error').filter({ hasText: reason })).toBeVisible();
    await expect(chat.getByRole('alert').filter({ hasText: reason })).toHaveCount(0, { timeout: 3000 });
    await heard([started, completed, started, reason]);
    await expect(editor).toBeFocused();
    const beforeRefresh = readbacks;
    await (await chatMenuAction(chat, '刷新')).click();
    await expect.poll(() => readbacks).toBeGreaterThan(beforeRefresh);
    await heard([started, completed, started, reason]);
    offline = true;
    await (await chatMenuAction(chat, '刷新')).click();
    await expect(chat.getByRole('alert').filter({ hasText: readFailure })).toBeVisible();
    await expect(chat.locator('.agent-chat-error').filter({ hasText: reason })).toBeVisible();
    await expect(chat.getByRole('alert')).toHaveCount(1, { timeout: 3000 });
    await heard([started, completed, started, reason]);
    offline = false;
    await expect(chat.getByRole('alert')).toHaveCount(0);
    await chooseConversation(chat, archived.id);
    await expect(log.getByText('本轮已完成')).toBeVisible();
    await expect(live).toBeEmpty();
    await chooseConversation(chat, row.id);
    await expect(log.locator('[data-message-id="turn-status-cold-history"]')).toHaveText('本轮已完成');
    await expect(log.locator('[data-message-id="turn-status-will-complete"]')).toHaveText('本轮已完成');
    await expect(live).toBeEmpty();
    await expect(chat.locator('.agent-chat-error').filter({ hasText: reason })).toBeVisible();
    await expect(chat.getByRole('alert').filter({ hasText: reason })).toHaveCount(0);
    await expect(live).toHaveAttribute('data-announcements', JSON.stringify([started, completed, started, reason]));
  });
}

for (const outcome of ['failed', 'interrupted']) {
  for (const initiallyRunning of [false, true]) {
    test(`${initiallyRunning ? '热读' : '冷读'}遇到 ${outcome} 及来源限制时保留两者的语义`, async ({ page, workspace }) => {
      const projectId = (await workspace.state()).project.id;
      const row = { projectId, id: 'restricted', threadId: 'restricted-thread', model: luna };
      const turnId = 'restricted-turn';
      const independent = '原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。';
      const terminal = outcome === 'failed' ? '此轮已结束。' : '此轮已中断。';
      const original = terminal + independent;
      const state = outcome === 'failed' ? '本轮失败' : '本轮已中断';
      let running = initiallyRunning;
      await page.route('**/api/agent-chat/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
        if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
        if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'blocked', reason: independent } });
        return route.fulfill({ json: { ...row, busy: running, messages: [{ id: 'answer', role: 'assistant', text: '仍可阅读的合成回答' }],
          nativeTurn: { id: turnId, status: running ? 'inProgress' : outcome },
          ...(running ? { activeTurnId: turnId } : { draftFailureTurnId: turnId, error: original,
            errorPresentation: { terminal: { turnId, status: outcome },
              parts: [{ kind: 'terminal', text: terminal }, { kind: 'independent', text: independent }],
            },
          }),
        } });
      });
      await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
      const chat = page.getByRole('complementary', { name: 'Codex 对话' });
      const live = chat.getByRole('region', { name: '回合状态' });
      const editor = chat.getByRole('textbox', { name: '消息', exact: true });
      await expect(chat.getByRole('log').getByText('仍可阅读的合成回答')).toBeVisible();
      if (initiallyRunning) await expect(live).toHaveText('Codex 正在处理当前回合…');
      await editor.focus();
      running = false;
      await expect(chat.locator('.agent-chat-error').filter({ hasText: original })).toBeVisible();
      await expect(chat.getByRole('alert')).toHaveText(independent, { timeout: 3000 });
      const occurrences = await chat.evaluate((node, explanation) => (node.textContent ?? '').split(explanation).length - 1, independent);
      expect(occurrences).toBe(1);
      if (initiallyRunning) await expect(live).toHaveText(state);
      else await expect(live).toBeEmpty();
      await expect(editor).toBeFocused();
    });
  }
}

for (const outcome of ['completed', 'interrupted']) {
  test(`后续原生回合 ${outcome} 时只播报该回合，较早的终态文字与来源限制仍分开`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { projectId, id: 'older-restriction', threadId: 'thread', model: luna };
    const oldId = 'older-turn';
    const newId = 'later-turn';
    const olderResult = '此轮已中断。';
    const independent = '原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。';
    let phase: 'generating' | 'done' | 'offline' = 'generating';
    await page.route('**/api/agent-chat/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
      if (path.endsWith('/context')) return route.fulfill({ json: { pinnedCards: [], pinnedPdfs: [], pinnedObjects: [] } });
      if (phase === 'offline') return route.fulfill({ status: 503, json: { message: '暂时无法读取新历史' } });
      const busy = phase === 'generating';
      return route.fulfill({ json: { ...row, busy, ...(busy && { activeTurnId: newId }),
        nativeTurn: { id: newId, status: busy ? 'inProgress' : outcome }, messages: [],
        ...(!busy && { error: olderResult + independent, errorPresentation: {
          terminal: { turnId: oldId, status: 'interrupted', announcement: '旧回合的中断播报' },
          parts: [{ kind: 'terminal', text: olderResult }, { kind: 'independent', text: independent }],
        } }),
      } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const live = chat.getByRole('region', { name: '回合状态' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    await expect(live).toHaveText('Codex 正在处理当前回合…');
    await editor.focus();
    phase = 'done';
    const state = outcome === 'completed' ? '本轮已完成' : '本轮已中断';
    await expect(live).toHaveText(state);
    await expect(chat.locator('.agent-chat-error').filter({ hasText: olderResult + independent })).toBeVisible();
    await expect(chat.getByRole('alert')).toHaveText(independent, { timeout: 3000 });
    const occurrences = await chat.evaluate((node, explanation) => (node.textContent ?? '').split(explanation).length - 1, independent);
    expect(occurrences).toBe(1);
    await expect(editor).toBeFocused();
    phase = 'offline';
    await (await chatMenuAction(chat, '刷新')).click();
    await expect(chat.getByRole('alert')).toHaveText(['暂时无法读取新历史', independent]);
    await expect(live).toHaveText(state);
  });
}

for (const resumes of [true, false]) {
  test(`首次从另一对话看到待批准后${resumes ? '恢复生成只播报一次' : '直接结束时没有生成播报'}`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const origin = { projectId, id: 'writing', threadId: null, model: luna };
    const waiting = { ...origin, id: 'approval', threadId: 'approval-thread' };
    const scope = { id: 'approval-id', type: 'command', threadId: waiting.threadId, turnId: 'tool-turn', itemId: 'tool-item', requestId: 0 };
    const approval = { ...scope, state: 'pending', token: 'tool-token', description: '合成请求范围', approvalAvailable: false, decisions: ['decline'] };
    let phase: 'waiting' | 'generating' | 'done' = 'waiting';
    let characters = 4;
    await page.route('**/api/agent-chat/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [origin, { ...waiting, pendingApproval: phase === 'waiting' }] } });
      if (path.endsWith('/' + origin.id)) return route.fulfill({ json: { ...origin, busy: false, messages: [] } });
      if (path.endsWith('/requests/' + approval.token)) {
        expect(route.request().postDataJSON()).toEqual({ decision: 'decline' });
        phase = resumes ? 'generating' : 'done';
      }
      const busy = phase !== 'done';
      return route.fulfill({ json: { ...waiting, busy, ...(busy && { activeTurnId: scope.turnId }),
        nativeTurn: { id: scope.turnId, status: busy ? 'inProgress' : 'completed' },
        ...(phase === 'waiting' ? { pendingApproval: true, request: approval } : {}),
        ...(phase === 'generating' ? { receivedCharacters: characters } : {}),
        messages: [{ id: 'approval-' + scope.id, role: 'approval', text: '',
          approval: phase === 'waiting' ? approval : { ...scope, state: 'confirmed', decision: 'decline' },
        }],
      } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const live = chat.getByRole('region', { name: '回合状态' });
    const card = chat.getByRole('region', { name: '原生工具审批' });
    await chat.getByRole('textbox', { name: '消息', exact: true }).fill('另一段还在写');
    const rows = await openConversationList(chat);
    const view = conversationOption(rows, waiting.id);
    await expect(view).toContainText('待批准 1');
    await view.press('Enter');
    await expect(card.getByRole('heading')).toBeFocused();
    await expect(live).toBeEmpty();
    await live.evaluate(node => {
      const monitor = new MutationObserver(records => {
        const current = JSON.parse(node.getAttribute('data-announcements') ?? '[]');
        for (const record of records) for (const entry of record.addedNodes) current.push(entry.textContent);
        node.setAttribute('data-announcements', JSON.stringify(current));
      });
      monitor.observe(node, { childList: true });
    });
    const started = 'Codex 正在处理当前回合…';
    await card.getByRole('button', { name: '拒绝', exact: true }).press('Enter');
    await expect(chat.getByRole('region', { name: '审批结果状态' })).toHaveText('工具请求已拒绝');
    if (resumes) {
      await expect(live).toHaveAttribute('data-announcements', JSON.stringify([started]), { timeout: 3500 });
      characters = 14;
      await expect(chat.getByText('正在生成 · 已收到 14 个字符')).toBeVisible();
      await expect(live).toHaveAttribute('data-announcements', JSON.stringify([started]));
      phase = 'done';
    }
    await expect(live).toHaveAttribute('data-announcements', JSON.stringify(resumes ? [started, '本轮已完成'] : ['本轮已完成']));
  });
}

for (const { width, height, split, reason } of [
  { width: 390, height: 500, split: false, reason: '核对合成请求范围后再操作' },
  { width: 700, height: 360, split: false },
  { width: 799, height: 650, split: false, reason: '核对合成请求范围后再操作' },
  { width: 800, height: 650, split: false, reason: '核对合成请求范围后再操作' },
  { width: 959, height: 650, split: true, reason: '核对合成请求范围后再操作' },
  { width: 960, height: 650, split: true, reason: '核对合成请求范围后再操作' },
]) {
  test(`审批直达与键盘阅读在 ${width}×${height}${split ? '并排写字板' : ''} 可用`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const draft = { id: 'writing-conversation', projectId, threadId: null, model: luna };
    const waiting = { id: 'approval-conversation', projectId, threadId: 'tool-thread', model: luna, pendingApproval: true };
    const description = Array.from({ length: 28 }, (_, index) => `合成请求范围第 ${index + 1} 行`).join('\n');
    const history = Array.from({ length: 12 }, (_, index) => ({ id: `old-${index}`, role: 'assistant', text: `较早的合成回答 ${index + 1}` }));
    const approval = { id: 'current-approval', threadId: waiting.threadId, turnId: 'active-turn', itemId: 'tool-item', requestId: 0,
      type: 'command', state: 'pending', token: 'approval-token', description, reason, approvalAvailable: true, decisions: ['accept', 'decline'] };
    let streamed = '第一段合成正文';
    await page.route('**/api/agent-chat/**', route => {
      const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path === '/conversations') return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [draft, waiting] } });
      if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
      if (path.endsWith('/' + waiting.id)) return route.fulfill({ json: { ...waiting, busy: true, activeTurnId: approval.turnId, request: approval, messages: [
        ...history, { id: 'approval-' + approval.id, role: 'approval', text: '', approval },
        { id: 'streaming', role: 'assistant', text: streamed, preview: true },
      ] } });
      throw new Error('意外的读取路径 ' + path);
    });
    if (split) {
      await place(page, '并排写字板');
      await page.getByRole('button', { name: '编辑正文', exact: true }).click();
      const board = page.getByRole('complementary', { name: '写字板' });
      await board.getByRole('button', { name: '与画布并排', exact: true }).click();
      await expect(board.getByRole('button', { name: '仅显示写字板', exact: true })).toBeVisible();
    }
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    if (width < (split ? 960 : 800)) {
      await expect(chat).toHaveCSS('width', `${width}px`);
      await expect(page.getByRole('button', { name: '切换到主工作区', exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('separator', { name: '调整聊天宽度' })).toBeVisible();
      if (split) await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
    }
    const rows = await openConversationList(chat);
    const view = conversationOption(rows, waiting.id);
    await expect(view).toContainText('待批准 1');
    await view.press('Enter');
    const card = chat.getByRole('region', { name: '原生工具审批' });
    const heading = card.getByRole('heading', { name: '命令待批准' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 0.9 });
    streamed = '追加合成正文'.repeat(20);
    await expect(chat.getByRole('log')).toContainText(streamed);
    await expect(heading).toBeInViewport({ ratio: 0.9 });
    await expect(heading).toBeFocused();

    await page.keyboard.press('Tab');
    const range = card.getByLabel('请求范围');
    await expect(range).toBeFocused();
    await expect(range).toContainText('合成请求范围第 28 行');
    await page.keyboard.press('End');
    await expect.poll(() => range.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    if (reason) {
      await expect(card.getByText(reason)).toBeFocused();
      await expect(card.getByText(reason)).toBeInViewport({ ratio: 0.9 });
      await page.keyboard.press('Tab');
    }
    const accept = card.getByRole('button', { name: '批准', exact: true });
    await expect(accept).toBeFocused();
    await expect(accept).toBeInViewport({ ratio: 0.9 });
    await page.keyboard.press('Tab');
    const decline = card.getByRole('button', { name: '拒绝', exact: true });
    await expect(decline).toBeFocused();
    await expect(decline).toBeInViewport({ ratio: 0.9 });
  });
}

for (const { width, height, mode, confirm, foreign, resize, unconfirmed } of [
  { width: 390, height: 500, mode: 'canvas', confirm: false },
  { width: 700, height: 360, mode: 'body', confirm: false },
  { width: 1360, height: 850, mode: 'body', confirm: true },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'keep' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'detail-retry' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'approval-retry' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'sticky-warning' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'resolved-warning' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'close-warning' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'scope-away' },
  { width: 390, height: 500, mode: 'canvas', confirm: false, foreign: 'confirm-away' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, unconfirmed: true },
  { width: 390, height: 500, mode: 'canvas', confirm: false, foreign: 'unconfirmed-away', unconfirmed: true },
  { width: 390, height: 500, mode: 'canvas', confirm: false, foreign: 'submitting-away', unconfirmed: true },
  { width: 390, height: 500, mode: 'canvas', confirm: false, foreign: 'submitting-on-return', unconfirmed: true },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'replace' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'close' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'manual-project' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'switch-conversation' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'switch-back' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'resolve-switch' },
  { width: 700, height: 360, mode: 'body', confirm: true, resize: true },
  { width: 700, height: 360, mode: 'body', confirm: true, resize: 'widen' },
]) {
  const scenario = foreign ? ' · 交接 ' + foreign : unconfirmed ? ' · 未确认取消' : resize === 'widen' ? ' · 来源期间放宽' : resize ? ' · 来源期间缩窗' : '';
  test(`审批访问中打开旧回答来源并返回（${width}×${height}，${mode}${scenario}）`, async ({ page, workspace }) => {
    const title = '旧回复的来源卡';
    await place(page, title);
    const { project: sourceProject, cards } = await workspace.state();
    const source = cards.find(card => card.title === title)!;
    let project = sourceProject;
    if (foreign) {
      const targetName = '已授权的交接接收方';
      await createTestProject(page, targetName);
      const projects = (await (await page.request.get(workspace.origin + '/api/mapping/projects')).json()) as typeof sourceProject[];
      project = projects.find(row => row.name === targetName)!;
      expect(project.id).not.toBe(sourceProject.id);
    }
    const handoff = foreign ? { sourceProjectId: sourceProject.id, text: '隔离的交接说明', grants: [{kind:'card',id:source.id}] } : undefined;
    const writing = { id: 'source-origin-draft', projectId: project.id, threadId: null, model: luna };
    const waiting = { id: 'source-approval', projectId: project.id, threadId: 'approval-thread', model: luna };
    const request = { id: 'approval', threadId: waiting.threadId, turnId: 'active-turn', itemId: 'tool-item', requestId: 0,
      type: unconfirmed ? 'command' : 'file', state: 'pending', token: 'approval-token', description: '合成审批范围', reason: '合成审批理由',
      approvalAvailable: !unconfirmed, decisions: unconfirmed ? ['cancel'] : ['accept', 'decline'] };
    const older = Array.from({ length: 12 }, (_, index) => ({
      id: 'older-' + index, role: 'assistant',
      text: ('较早的合成回答段落 ' + index + (resize ? '，用于检查长历史在窄窗重新换行后，打开来源再返回仍看得见原来的来源按钮' : '') + '。\n\n').repeat(6),
    }));
    const answer = { id: 'source-answer', role: 'assistant', text: '带来源的旧回答', sources: [{
      cardId: source.id, title, reference: 'forkwise:card/' + sourceProject.id + '/' + source.id,
      version: source.versionId, part: 'title',
    }] };
    let confirmed = false;
    let submitting = false;
    let checkingTerminal = false;
    const submitBeforeSource = foreign === 'submitting-away' || foreign === 'submitting-on-return';
    let replacement = false;
    let returnDetailReads: number | undefined;
    const detailFailed = Promise.withResolvers<void>();
    const warningVariant = ['approval-retry', 'sticky-warning', 'resolved-warning', 'close-warning'].includes(foreign ?? '');
    const warning = '部分审批回执未能保存或读取。';
    const tool = { id: 'source-tool', role: 'tool', text: '来源前已展开的工具记录' };
    const nearby = { id: 'nearby-expansions', role: 'assistant', text: '另一条回答的展开状态',
      sources: [0, 1, 2].map((_, index) => ({ cardId: 'nearby-' + index, title: '相邻来源 ' + index,
        reference: 'forkwise:card/' + project.id + '/nearby-' + index, version: 'title-version', part: 'title' })),
      fixedSnapshot: [{ kind: 'card', projectId: project.id, cardId: 'fixed-1', title: '相邻固定快照',
        reference: 'forkwise:card/' + project.id + '/fixed-1', bodyVersion: 'body-version' }],
      pdfSources: [{ assetId: 'expanded-pdf', name: '相邻 PDF', version: 'pdf-version', page: 1, offset: 0, length: 1 }],
    };
    const delayedSource = foreign === 'switch-conversation' || foreign === 'switch-back';
    const delayedReference = foreign === 'resolve-switch';
    const checkedSource = Promise.withResolvers<void>(), releaseSource = Promise.withResolvers<void>();
    const detail = () => ({
      ...waiting, handoff, busy: !confirmed, ...(!confirmed && !checkingTerminal && { activeTurnId: request.turnId,
        ...(submitting ? { interrupting: true } : { request }) }),
      messages: [...older.slice(0, 5), ...(foreign === 'detail-retry' ? [tool, nearby] : []), answer, ...older.slice(5), {
        id: 'approval-message', role: 'approval', text: '',
        approval: confirmed && unconfirmed ? { id: request.id, threadId: request.threadId, turnId: request.turnId,
          itemId: request.itemId, requestId: request.requestId, type: request.type, state: 'unconfirmed' }
          : submitting && !confirmed ? { ...request, state: 'submitting' }
          : confirmed ? { ...request, ...(replacement && { id: 'new-request', turnId: 'new-turn' }),
          state: 'confirmed', decision: 'accept' } : request,
      }],
    });
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path === '/conversations') return route.fulfill({ json: {
        workspaceDirectory: '/synthetic',
        conversations: url.searchParams.get('projectId') === project.id ? [writing, { ...waiting, pendingApproval: !confirmed }] : [],
      } });
      if (handoff && path.endsWith('/handoff/cards/' + source.id)) {
        expect([url.searchParams.get('projectId'), url.searchParams.get('sourceProjectId'), url.searchParams.get('part')])
          .toEqual([project.id, sourceProject.id, 'title']);
        if (delayedSource) {
          checkedSource.resolve();
          await releaseSource.promise;
        }
        return route.fulfill({ json: { title } });
      }
      if (path.endsWith('/' + writing.id)) return route.fulfill({ json: { ...writing, busy: false, messages: [] } });
      if (path.endsWith('/' + waiting.id)) {
        if (warningVariant && returnDetailReads !== undefined) {
          returnDetailReads++;
          const projection = detail();
          const resolved = { id: request.id, threadId: request.threadId, turnId: request.turnId, itemId: request.itemId,
            requestId: request.requestId, type: request.type, state: 'resolved' };
          const messages = foreign === 'resolved-warning'
            ? projection.messages.map(message => message.id === 'approval-message' ? { ...message, approval: resolved } : message)
            : foreign === 'approval-retry' && returnDetailReads >= 3 ? projection.messages
              : projection.messages.filter(message => message.id !== 'approval-message');
          return route.fulfill({ json: { ...projection, approvalWarning: warning, messages } });
        }
        if (foreign === 'detail-retry' && returnDetailReads !== undefined) {
          returnDetailReads++;
          const projection = detail();
          if (returnDetailReads === 1) return route.fulfill({ json: { ...projection, approvalWarning: warning, messages: [] } });
          if (returnDetailReads === 3) return route.fulfill({ contentType: 'application/json', body: '{"messages":' });
          if (returnDetailReads === 2 || returnDetailReads === 4) {
            await route.fulfill({ status: 503, json: { message: '合成详情暂时不可读取。' } });
            detailFailed.resolve();
            return;
          }
          return route.fulfill({ json: { ...projection, approvalWarning: warning } });
        }
        if (foreign === 'scope-away' && returnDetailReads === 0) {
          returnDetailReads++;
          await route.fulfill({ status: 503, json: { message: '合成详情暂时不可读取。' } });
          detailFailed.resolve();
          return;
        }
        return route.fulfill({ json: detail() });
      }
      if (path.endsWith('/requests/' + request.token)) {
        if (unconfirmed) {
          expect(route.request().postDataJSON()).toEqual({ decision: 'cancel' });
          submitting = true;
        } else confirmed = true;
        return route.fulfill({ json: detail() });
      }
      return route.continue();
    });
    if (delayedReference) await page.route(url => url.pathname === '/api/mapping/card-reference', async route => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      checkedSource.resolve();
      await releaseSource.promise;
      await route.fulfill({ response });
    });

    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    if (resize === 'widen') await panel.getByRole('button', { name: '占满内容区' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.fill('原草稿ABCDEF');
    await draft.press('End');
    await draft.press('ArrowLeft');
    await draft.press('Shift+ArrowLeft');
    await draft.press('Shift+ArrowLeft');
    const originalSelection = () => draft.evaluate(() => {
      const range = document.getSelection()!;
      return [range.toString(), range.anchorOffset, range.focusOffset];
    });
    const selection = await originalSelection();
    const rows = await openConversationList(panel);
    const view = conversationOption(rows, waiting.id);
    await expect(view).toContainText('待批准 1');
    await view.click();
    const approval = panel.getByRole('region', { name: '原生工具审批' });
    await expect(approval.getByRole('heading')).toBeFocused();
    const returnDraft = approval.getByRole('button', { name: '返回原草稿' });
    if (unconfirmed && !foreign) {
      await approval.getByRole('button', { name: '取消本轮', exact: true }).press('Enter');
      await expect(approval.getByText('正在等待原生确认…')).toBeVisible();
      await expect(returnDraft).toHaveCount(0);
      confirmed = true;
      await expect(approval.getByText('请求已结束，未能确认决定。')).toBeVisible();
      await expect(returnDraft).toBeVisible({ timeout: 3500 });
      await returnDraft.press('Enter');
      await expect(draft).toBeFocused();
      await expect(draft).toHaveText('原草稿ABCDEF');
      await expect.poll(originalSelection).toEqual(selection);
      return;
    }
    if (submitBeforeSource) {
      await approval.getByRole('button', { name: '取消本轮', exact: true }).press('Enter');
      await expect(approval.getByText('正在等待原生确认…')).toBeVisible();
      await expect(returnDraft).toHaveCount(0);
    } else if (confirm) {
      await approval.getByRole('button', { name: '批准', exact: true }).click();
      await expect(returnDraft).toBeVisible();
    }
    const toolToggle = panel.getByRole('button', { name: /来源前已展开的工具记录/ });
    const nearbyAnswer = panel.getByRole('log').locator('article').filter({ hasText: nearby.text });
    if (foreign === 'detail-retry') {
      await toolToggle.click();
      await nearbyAnswer.getByText('本轮固定 1 项', { exact: true }).click();
      await nearbyAnswer.getByRole('button', { name: '展开其余 2 项', exact: true }).click();
      await nearbyAnswer.getByText('原件身份', { exact: true }).click();
    }

    const sourceAction = panel.getByRole('log').locator('article').filter({ hasText: answer.text })
      .getByRole('button', { name: mode === 'canvas' ? '定位' + title : title, exact: true });
    await sourceAction.scrollIntoViewIfNeeded();
    await expect(sourceAction).toBeInViewport();
    const scrollState = () => sourceAction.evaluate(button => {
      const panel = button.closest<HTMLElement>('aside')!;
      const log = button.closest<HTMLElement>('[role="log"]')!;
      return { outer: panel.scrollTop, inner: log.scrollTop,
        relative: Math.round(button.getBoundingClientRect().top - log.getBoundingClientRect().top) };
    });
    const before = await scrollState();
    expect(before.inner).toBeGreaterThan(0);
    expect(before.outer).toBe(0);

    if (delayedSource || delayedReference) {
      const list = conversationSwitcher(panel);
      const referencePath = '/api/mapping/card-reference';
      const responsePath = delayedReference ? referencePath : '/handoff/cards/' + source.id;
      const unexpectedPath = delayedReference ? '/api/mapping/projects/' + sourceProject.id : referencePath;
      const authorized = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(responsePath));
      try {
        await sourceAction.click();
        await checkedSource.promise;
        await chooseConversation(panel, writing.id);
        await expect(draft).toHaveText('原草稿ABCDEF');
        if (foreign === 'switch-back') {
          await chooseConversation(panel, waiting.id);
          await expect(sourceAction).toBeVisible();
        }
        const staleNavigation = page.waitForRequest(request => new URL(request.url()).pathname.endsWith(unexpectedPath),
          { timeout: 1800 }).then(() => true, () => false);
        releaseSource.resolve();
        expect((await authorized).status()).toBe(200);
        expect(await staleNavigation).toBe(false);
        await expect(page.getByRole('tab', { name: project.name, selected: true })).toBeVisible();
        await expect(list).toHaveAttribute('data-conversation-id', foreign === 'switch-back' ? waiting.id : writing.id);
        await expect(returnDraft).toHaveCount(0);
        await expect(page.getByRole('button', { name: '返回回答', exact: true })).toHaveCount(0);
        if (foreign !== 'switch-back') await expect(draft).toHaveText('原草稿ABCDEF');
        return;
      } finally { releaseSource.resolve(); }
    }

    await sourceAction.click();
    if (mode === 'body') await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
    else await expect(page.locator(`[data-card-item="${source.item.id}"]`).first()).toBeVisible();
    if (foreign) await expect(page.getByRole('tab', { name: sourceProject.name, selected: true })).toBeVisible();
    if (resize === 'widen') {
      await page.setViewportSize({ width: 1360, height: 800 });
      await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
    } else if (resize) await page.setViewportSize({ width: 390, height: 500 });
    if (foreign === 'replace') replacement = true;
    if (foreign === 'confirm-away' || foreign === 'unconfirmed-away' || foreign === 'submitting-away') confirmed = true;
    if (foreign === 'submitting-on-return') checkingTerminal = true;
    if (foreign === 'close') await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    if (foreign === 'manual-project') {
      const more = page.getByRole('button', { name: '更多项目 1', exact: true });
      const projects = page.getByRole('group', { name: '项目列表' });
      await more.click();
      await projects.locator(`button[data-project-id="${project.id}"]`).click();
      await expect(page.getByRole('tab', { name: project.name, selected: true })).toBeVisible();
      await more.click();
      await projects.locator(`button[data-project-id="${sourceProject.id}"]`).click();
      await expect(page.getByRole('tab', { name: sourceProject.name, selected: true })).toBeVisible();
    }
    if (warningVariant || foreign === 'detail-retry' || foreign === 'scope-away') returnDetailReads = 0;
    const returnButton = page.getByRole('button', { name: '返回回答', exact: true });
    if (foreign === 'approval-retry') await returnButton.evaluate(button => { button.click(); button.click(); });
    else await returnButton.click();
    if (warningVariant) {
      await expect(panel.getByText(warning, { exact: true })).toBeVisible();
    } else if (returnDetailReads !== undefined) {
      await detailFailed.promise;
      await expect(panel.getByText('合成详情暂时不可读取。', { exact: true })).toBeVisible();
    }
    if (foreign === 'detail-retry') {
      await expect.poll(() => returnDetailReads).toBe(5);
      await expect(toolToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(nearbyAnswer.getByText('相邻固定快照', { exact: true })).toBeVisible();
      await expect(nearbyAnswer.getByRole('button', { name: '相邻来源 2', exact: true })).toBeVisible();
      await expect(nearbyAnswer.getByText('expanded-pdf', { exact: true })).toBeVisible();
      await expect(panel.getByText(warning, { exact: true })).toBeVisible();
    }
    if (foreign === 'scope-away') {
      await chooseConversationScope(panel, 'none');
      await chooseConversationScope(panel, 'current');
      await expect(sourceAction).toBeVisible();
      await expect(sourceAction).not.toBeFocused();
      await expect(returnDraft).toHaveCount(0);
      return;
    }
    if (foreign === 'close-warning') {
      await expect.poll(() => returnDetailReads).toBe(2);
      await panel.getByRole('button', { name: '关闭对话面板' }).click();
      await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
      await expect(sourceAction).toBeVisible();
      await expect(sourceAction).not.toBeFocused();
      await expect.poll(() => returnDetailReads).toBe(3);
    }
    if (foreign !== 'close-warning') await expect(sourceAction).toBeFocused();
    if (foreign === 'resolved-warning') await expect(approval.getByText('请求已结束，见岔未提交决定。')).toBeVisible();
    if (foreign === 'sticky-warning' || foreign === 'resolved-warning' || foreign === 'close-warning') {
      await expect(returnDraft).toHaveCount(0);
      expect(returnDetailReads).toBe(foreign === 'resolved-warning' ? 1 : 3);
      const extra = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/' + waiting.id),
        { timeout: 2300 }).then(() => true, () => false);
      expect(await extra).toBe(false);
      return;
    }
    if (resize === 'widen') await expect(panel.getByRole('button', { name: '还原侧栏' })).toBeVisible();
    if (foreign === 'replace' || foreign === 'close' || foreign === 'manual-project') {
      await expect(approval.getByText('已批准', { exact: true })).toBeVisible();
      await expect(returnDraft).toHaveCount(0);
      await expect(sourceAction).toBeInViewport();
      return;
    }
    if (!resize) await expect.poll(scrollState).toEqual(before);
    await expect(sourceAction, JSON.stringify({ before, after: await scrollState() })).toBeInViewport();

    if (foreign === 'submitting-on-return') {
      await expect(approval.getByText('正在等待原生确认…')).toBeVisible();
      await expect(returnDraft).toHaveCount(0);
      confirmed = true;
    }
    if (foreign === 'unconfirmed-away' || submitBeforeSource) {
      await expect(approval.getByText('请求已结束，未能确认决定。')).toBeVisible();
      await expect(returnDraft).toBeVisible({ timeout: 3500 });
    } else if (!confirm && foreign !== 'confirm-away') {
      await approval.getByRole('button', { name: '批准', exact: true }).click();
      await expect(approval.getByText('已批准', { exact: true })).toBeVisible();
    }
    await returnDraft.click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveText('原草稿ABCDEF');
    await expect.poll(originalSelection).toEqual(selection);
  });
}

test('无法核验批准范围且原生只允许批准或取消时，仍可从审批卡取消本轮', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const id = 'feb52482-5b9b-4ce6-9866-aebbb7997043';
  const turnId = 'cancel-turn';
  const token = '8296184e-f250-4814-83ea-223154889efa';
  const summary = { projectId, id, threadId: id, model: luna };
  const scope = { id: 'approval', threadId: id, turnId, itemId: 'command', requestId: 0, type: 'command',
    description: '等待核验的合成操作' };
  const approval = { ...scope, state: 'pending', token, approvalAvailable: false, decisions: ['accept', 'cancel'] };
  let cancelled = false;
  let attempts = 0;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      expect(path).toBe('/api/agent-chat/conversations/' + id + '/requests/' + token);
      expect(route.request().postDataJSON()).toEqual({ decision: 'cancel' });
      if (++attempts === 1) return route.fulfill({ status: 503, json: { message: '暂时无法确认取消操作。' } });
      cancelled = true;
    }
    const message = { id: 'approval-' + scope.id, role: 'approval', text: '',
      approval: cancelled ? { ...scope, state: 'confirmed', decision: 'cancel' } : approval };
    return route.fulfill({ json: { ...summary, busy: !cancelled, messages: cancelled
      ? [message, { id: 'end', role: 'turn-status', turnStatus: 'interrupted', text: '' }]
      : [message], ...(!cancelled && { activeTurnId: turnId, pendingApproval: true, request: approval }) } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const card = chat.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  const cancel = card.getByRole('button', { name: '取消本轮', exact: true });
  await cancel.press('Enter');
  await expect(card.getByRole('alert')).toHaveText('暂时无法确认取消操作。');
  await expect(card.getByRole('heading')).toBeFocused();
  await expect(cancel).toBeEnabled();
  await cancel.click({ timeout: 4_000 });
  await expect(card.getByText('已提交取消，本轮已中断', { exact: true })).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(chat.getByText('本轮已中断', { exact: true })).toBeVisible();
});

test('原生拒收审批并回读未确认卡时，原错误可读且不能再次提交', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'unconfirmed-conversation', threadId: 'unconfirmed-thread', model: luna };
  const owner = { id: 'unconfirmed-approval', type: 'command', threadId: row.threadId, turnId: 'unconfirmed-turn', itemId: 'tool', requestId: 0 };
  const token = 'unconfirmed-request-token';
  let missed = false;
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      expect(path).toBe('/api/agent-chat/conversations/' + row.id + '/requests/' + token);
      expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
      missed = true;
      return route.fulfill({ status: 503, json: { message: '原生连接已结束，未能发送审批决定。' } });
    }
    const approval = missed ? { ...owner, state: 'unconfirmed' }
      : { ...owner, token, state: 'pending', decisions: ['accept'], approvalAvailable: true, description: '原请求的完整范围' };
    return route.fulfill({ json: { ...row, busy: !missed, ...(!missed && { activeTurnId: owner.turnId, request: approval }),
      messages: [{ id: 'approval-' + owner.id, role: 'approval', text: '', approval }],
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const card = page.getByRole('log', { name: '对话消息' }).getByRole('region', { name: '原生工具审批' });
  await card.getByRole('button', { name: '批准', exact: true }).press('Enter');
  await expect(card.getByText('请求已结束，未能确认决定。')).toBeVisible();
  await expect(card.getByRole('alert')).toHaveText('原生连接已结束，未能发送审批决定。');
  await expect(card.getByLabel('请求范围')).toHaveText('原请求的完整范围');
  await expect(card.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
});

for (const failedRequest of [true, false]) {
  test(`审批在途时换项目再回仍禁用重复提交（${failedRequest ? '迟到失败' : '回执领先详情'}）`, async ({ page, workspace }) => {
    const { project: origin } = await workspace.state();
    await createTestProject(page, '旁路观察项目');
    const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as typeof origin[];
    const other = projects.find(row => row.name === '旁路观察项目')!;
    const originTab = page.getByRole('tab', { name: origin.name, exact: true });
    const otherTab = page.getByRole('tab', { name: other.name, exact: true });
    await originTab.click();
    const conversation = { id: 'delayed-approval-origin', projectId: origin.id, threadId: 'delayed-approval-thread', model: luna };
    const owner = { id: 'delayed-approval', threadId: conversation.threadId, turnId: 'delayed-approval-turn', itemId: 'tool', requestId: 0, type: 'command' };
    const approval = { ...owner, state: 'pending', token: 'delayed-token', description: '原项目的合成请求范围',
      approvalAvailable: true, decisions: ['accept'] };
    const firstPost = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let attempts = 0;
    let committed = false;
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: {
        conversations: url.searchParams.get('projectId') === origin.id ? [conversation] : [], workspaceDirectory: '/synthetic',
      } });
      if (route.request().method() === 'POST') {
        expect(url.searchParams.get('projectId')).toBe(origin.id);
        expect(url.pathname).toBe('/api/agent-chat/conversations/' + conversation.id + '/requests/' + approval.token);
        expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
        if (++attempts === 1) {
          firstPost.resolve();
          await release.promise;
          if (failedRequest) return route.fulfill({ status: 503, json: { message: '原项目收到迟到的合成审批错误。' } });
          return route.fulfill({ json: { ...conversation, busy: true, activeTurnId: owner.turnId,
            messages: [{ id: 'approval-' + owner.id, role: 'approval', text: '', approval: { ...owner, state: 'submitting',
              description: approval.description } }],
          } });
        }
        committed = true;
      }
      return route.fulfill({ json: { ...conversation, busy: !committed,
        ...(!committed && { activeTurnId: owner.turnId, request: approval }),
        messages: [{ id: 'approval-' + owner.id, role: 'approval', text: '',
          approval: committed ? { ...owner, state: 'confirmed', decision: 'accept' } : approval }],
      } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const card = page.getByRole('log', { name: '对话消息' }).getByRole('region', { name: '原生工具审批' });
    const accept = card.getByRole('button', { name: '批准', exact: true });
    try {
      await accept.press('Enter');
      await firstPost.promise;
      await otherTab.click();
      await expect(card).toHaveCount(0);
      await originTab.click();
      await expect(accept).toBeDisabled();
      expect(attempts).toBe(1);
      await otherTab.click();
      const completed = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/requests/' + approval.token));
      release.resolve();
      expect((await completed).status()).toBe(failedRequest ? 503 : 200);
      await expect(card).toHaveCount(0);
      await originTab.click();
      if (failedRequest) {
        await expect(card.getByRole('alert')).toHaveText('原项目收到迟到的合成审批错误。');
        await expect(accept).toBeEnabled();
        await accept.press('Enter');
      } else {
        await expect(accept).toBeDisabled();
        committed = true;
      }
      await expect(card.getByText('已批准', { exact: true })).toBeVisible();
      await expect(card.getByRole('alert')).toHaveCount(0);
      expect(attempts).toBe(failedRequest ? 2 : 1);
    } finally {
      release.resolve();
    }
  });
}

for (const scenario of [
  { name: '接单回合已完成但历史待核', id: 'accepted-turn', status: 'completed', restored: false,
    error: '此轮已完成。原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。' },
  { name: '接单回合实际失败', id: 'accepted-turn', status: 'failed', draftFailureTurnId: 'accepted-turn', restored: true, error: '此回合未完成。' },
  { name: '其他回合失败', id: 'different-turn', status: 'failed', draftFailureTurnId: 'different-turn', restored: false, error: '其他回合未完成。' },
  { name: '接单回合的原生终态证据互相矛盾', id: 'accepted-turn', status: 'interrupted', restored: false,
    error: '原生历史尚未确认本轮结果，请重新读取会话。' },
  { name: '接单回合被异模拒绝且原生已完成', id: 'previous-turn', status: 'completed', rejectedTurnId: 'accepted-turn', restored: true, next: '独立的下一份草稿',
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。Codex 已完成本轮。' },
  { name: '接单回合被异模拒绝且原生记录缺失', rejectedTurnId: 'accepted-turn', restored: true,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '历史异模拒绝属于其他回合', rejectedTurnId: 'different-turn', restored: false,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '接单回合结果未知', restored: false, error: 'Codex 连接已结束。请读取原生会话确认回合结果。' },
]) {
  test(`${scenario.name}时，按本次已接单回合的终态或模型拒绝判断是否恢复原题`, async ({ page, workspace }) => {
    const id = '4a2b029d-80a8-4dcb-b7ea-7708affff9ab';
    const projectId = (await workspace.state()).project.id;
    const summary = { projectId, id, threadId: id, model: luna };
    const original = '实际已接单的原题';
    let dispatched = false;
    let terminal = false;
    const releaseReadback = Promise.withResolvers<void>();
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (path.endsWith('/turns')) dispatched = true;
      else if (dispatched && !terminal) await releaseReadback.promise;
      const busy = dispatched && !terminal;
      return route.fulfill({ status: path.endsWith('/turns') ? 202 : 200,
        json: { ...summary, busy, messages: [],
          ...(busy ? { activeTurnId: 'accepted-turn', nativeTurn: { id: 'accepted-turn', status: 'inProgress' } } : {}),
          ...(terminal ? { ...(scenario.id && { nativeTurn: { id: scenario.id, status: scenario.status } }),
            rejectedTurnId: scenario.rejectedTurnId, draftFailureTurnId: scenario.draftFailureTurnId, error: scenario.error,
            ...(scenario.name === '其他回合失败' && { errorPresentation: {
              terminal: { turnId: scenario.id, status: scenario.status, announcement: scenario.error },
              parts: [{ kind: 'terminal', text: scenario.error }],
            } }) } : {}),
        } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const send = chat.getByRole('button', { name: '发送', exact: true });
    try {
      await editor.fill(original);
      await send.click();
      await expect(editor).toHaveText('');
      if (scenario.next) await editor.fill(scenario.next);
      terminal = true;
    } finally { releaseReadback.resolve(); }
    await expect(chat.locator('.agent-chat-error').filter({hasText:scenario.error})).toBeVisible();
    await expect(editor).toHaveText(scenario.next ?? (scenario.restored ? original : ''), { timeout: 4_000 });
    if (scenario.restored) await expect(send).toBeEnabled();
    if (scenario.name === '其他回合失败') {
      await editor.fill('可继续提问');
      await expect(send).toBeEnabled();
      await expect(chat.getByRole('button', { name: '本轮模型', exact: true })).toBeEnabled();
      await expect(chat.getByRole('switch', { name: '计划模式', exact: true })).toBeEnabled();
      await expect(chat.getByRole('button', { name: '恢复发送前的原题', exact: true })).toBeVisible();
    }
    if (scenario.next) {
      await chat.getByRole('button', { name: '恢复发送前的原题', exact: true }).click();
      await expect(editor).toHaveText(original);
      await editor.press('ControlOrMeta+z');
      await expect(editor).toHaveText(scenario.next);
    }
  });
}

test('当前回合的模型选择、审批、输入和中断由所属对话处理', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const thread = '5bd11865-a772-47ae-81ec-c431c38ceaab';
  const id = 'a4d5571d-3948-4631-84ab-ed303e82d158';
  const token = 'b61c10a3-b265-4c2e-8a47-e0b883ae4c0b';
  const inputToken = 'b9844a2d-1c93-441d-bbc2-739887fb4f39';
  const turnId = 'turn-2';
  const summary = { projectId, id, threadId: thread, model: luna };
  const idle = { ...summary, busy: false, messages: [] };
  const busy = { ...idle, model: terra, busy: true, activeTurnId: turnId };
  const approval = { id: 'command-approval', threadId: thread, turnId, itemId: 'tool-item', requestId: 0, type: 'command',
    token, state: 'pending', description: 'touch synthetic-marker', reason: '生成一个合成标记', approvalAvailable: true, decisions: ['decline'] };
  const questionMessage = { id: 'question', role: 'user', text: '给合成标记选一种颜色' };
  const approvalMessage = { id: 'approval-command-approval', role: 'approval', approval, text: '' };
  const rejectedMessage = { ...approvalMessage, approval: { ...approval, state: 'confirmed', decision: 'decline', token: undefined } };
  const question = { id: 'color', header: '颜色', question: '选择合成标记的颜色', isOther: false, isSecret: false,
    options: [{ label: '青色', description: '为标记使用青色' }, { label: '金色', description: '为标记使用金色' }] };
  const posts: { path: string; body: unknown }[] = [];
  let detail: typeof idle & { request?: unknown; activeTurnId?: string; error?: string } = idle;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna, terra] } });
    if (path === '/conversations') return route.fulfill({ json: { conversations: url.searchParams.has('projectId') ? [summary] : [], workspaceDirectory: '/synthetic' } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push({ path, body });
      if (path.endsWith('/turns')) detail = posts.length === 1
        ? { ...busy, messages: [questionMessage, approvalMessage], request: approval }
        : { ...idle, messages: [{ id: 'later', role: 'user', text: '下一条合成草稿' }] };
      else if (path.endsWith('/requests/' + token)) detail = { ...busy, messages: [questionMessage, rejectedMessage], request: { type: 'input', token: inputToken, questions: [question] } };
      else if (path.endsWith('/requests/' + inputToken)) detail = { ...busy, messages: [questionMessage, rejectedMessage] };
      else if (path.endsWith('/interrupt')) detail = { ...idle, model: terra, error: '此回合已中断。', messages: [questionMessage, rejectedMessage,
        { id: 'turn-status-' + turnId, role: 'turn-status', turnStatus: 'interrupted', text: '' }] };
      else throw new Error('意外的聊天写入 ' + path);
    }
    return route.fulfill({ json: detail });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const choice = chat.getByRole('button', { name: '本轮模型', exact: true });
  const plan = chat.getByRole('switch', { name: '计划模式', exact: true });
  const hint = chat.getByText('先输出计划，经你确认后再执行', { exact: true });
  await choice.click();
  const menu = chat.getByRole('menu', { name: '本轮模型选项' });
  await expect(menu.getByRole('menuitemradio')).toHaveCount(2);
  await menu.getByRole('menuitemradio', { name: 'Terra', exact: true }).click();
  await expect(choice).toBeFocused();
  await plan.click();
  await expect(hint).toBeVisible();
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('给合成标记选一种颜色');
  await chooseConversationScope(chat, 'none');
  await expect(chat.getByText('新建一段对话开始聊天。')).toBeVisible();
  await chooseConversationScope(chat, 'current');
  await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toHaveText('给合成标记选一种颜色');
  await expect(choice).toHaveAccessibleDescription('Terra');
  await expect(plan).toBeChecked();
  await expect(hint).toHaveCount(0);
  await plan.click();
  await plan.press('Space');
  await expect(plan).toBeChecked();
  await expect(hint).toHaveCount(0);
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const log = chat.getByRole('log', { name: '对话消息' });
  const card = log.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('heading', { name: '当前无法批准' })).toBeVisible();
  await expect(card.getByText('touch synthetic-marker')).toBeVisible();
  await expect(card.getByText('生成一个合成标记')).toBeVisible();
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await expect(editor).toHaveText('');
  await editor.fill('下一条合成草稿');
  await editor.press('Enter');
  await editor.press('Control+Enter');
  await editor.press('Meta+Enter');
  await expect(chat.getByText('等待工具审批', { exact: true })).toBeVisible();
  await expect(chat.getByText('先处理待批准请求', { exact: true })).toBeVisible();
  const send = chat.getByRole('button', { name: '发送', exact: true });
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription('先处理待批准请求');
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  expect(posts).toHaveLength(1);
  await expect(chat.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
  await chat.getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(log.locator('[data-message-id="approval-command-approval"]')).toContainText('已拒绝');
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  await expect(status.getByText('等待你回答工具请求', { exact: true })).toBeVisible();
  await expect(status.getByRole('status')).toHaveText('Codex 需要你回答工具请求。');
  await chat.getByRole('combobox', { name: question.question, exact: true }).selectOption({ label: '青色' });
  await chat.getByRole('button', { name: '提交回答', exact: true }).click();
  await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeHidden();
  await expect(log.locator('[data-message-id="turn-status-' + turnId + '"]')).toContainText('本轮已中断');
  await expect(editor).toHaveText('下一条合成草稿');
  expect(posts).toHaveLength(4);
  await expect(send).toBeEnabled();
  await editor.press('Control+Enter');
  await expect(log.getByText('下一条合成草稿', { exact: true })).toBeVisible();
  await (await chatMenuAction(chat, '诊断信息')).click();
  await expect(chat.getByRole('dialog', { name: '诊断信息' }).getByText(thread, { exact: true })).toBeVisible();
  const base = '/conversations/' + id;
  expect(posts).toEqual([
    { path: base + '/turns', body: { text: '给合成标记选一种颜色', model: terra, plan: true } },
    { path: base + '/requests/' + token, body: { decision: 'decline' } },
    { path: base + '/requests/' + inputToken, body: { answers: { color: '青色' } } },
    { path: base + '/interrupt', body: { turnId } },
    { path: base + '/turns', body: { text: '下一条合成草稿', model: terra, plan: true } },
  ]);
});

for (const { width, height } of [{ width: 390, height: 500 }, { width: 700, height: 360 }]) {
  test(`窄窗与矮屏可读审批范围，阅读旧消息时回执更新不拉回底部（${width}×${height}）`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const id = '2341cdbd-51e7-436d-8bae-cc6097cff18d';
    const turnId = 'waiting-turn';
    const token = '6a32b3aa-9248-4c5b-b60a-30e4006549e5';
    const summary = { projectId, id, threadId: id, model: luna };
    const approval = { id: 'file-approval', threadId: id, turnId, itemId: 'patch', requestId: 0, token, state: 'pending',
      type: 'file', description: 'isolated/marker.txt\n+ 合成标记', reason: '只在隔离目录创建一个标记', approvalAvailable: true, decisions: ['accept', 'decline', 'cancel'] };
    const older = Array.from({ length: 12 }, (_, index) => ({ id: 'older-' + index, role: 'assistant', text: '旧消息第 ' + index + ' 条' }));
    const decision = { id: approval.id, threadId: id, turnId, itemId: approval.itemId, requestId: approval.requestId,
      type: approval.type, state: 'confirmed', decision: 'accept' };
    const message = { id: 'approval-file-approval', role: 'approval', text: '', approval };
    let accepted = false;
    let streamed = false;
    await page.setViewportSize({ width, height });
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna] } });
      if (path === '/conversations') return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
      if (route.request().method() === 'POST') {
        expect(path).toBe('/conversations/' + id + '/requests/' + token);
        expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
        accepted = true;
      }
      const messages = accepted ? [...older, { ...message, approval: decision },
        { id: 'tool-result', role: 'tool', text: '已完成\n工具执行完成\n' + '较长工具输出\n'.repeat(40) }] : [...older, message,
        ...(streamed ? [{ id: 'new-preview', role: 'assistant', text: '轮询更新的新消息', preview: true }] : [])];
      return route.fulfill({ json: { ...summary, messages, busy: !accepted,
        ...(!accepted && { activeTurnId: turnId, pendingApproval: true, request: approval }) } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    const transcript = panel.getByRole('log', { name: '对话消息' });
    const card = transcript.getByRole('region', { name: '原生工具审批' });
    await card.getByText('文件更改待批准').scrollIntoViewIfNeeded();
    await expect(card.getByText('文件更改待批准')).toBeInViewport();
    await card.getByText('isolated/marker.txt', { exact: false }).scrollIntoViewIfNeeded();
    await expect(card.getByText('isolated/marker.txt', { exact: false })).toBeInViewport();
    await card.getByText('只在隔离目录创建一个标记').scrollIntoViewIfNeeded();
    await expect(card.getByText('只在隔离目录创建一个标记')).toBeInViewport();
    await expect(card.getByRole('button')).toHaveCount(3);
    await expect(card.getByRole('button', { name: '取消本轮', exact: true })).toBeEnabled();
    await expect(panel.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
    const allow = card.getByRole('button', { name: '批准', exact: true });
    await allow.click({ trial: true });
    await transcript.getByText('旧消息第 0 条').scrollIntoViewIfNeeded();
    const initialScroll = await transcript.evaluate(element => element.scrollTop);
    streamed = true;
    await expect(transcript.getByText('轮询更新的新消息')).toBeAttached();
    expect(await transcript.evaluate(element => element.scrollTop)).toBe(initialScroll);
    await allow.click();
    await expect(card.getByText('已批准', { exact: true })).toBeVisible();
    await expect(card.getByLabel('请求范围')).toContainText('isolated/marker.txt');
    await expect(card.getByText('只在隔离目录创建一个标记')).toBeVisible();
    await expect(card.getByRole('button')).toHaveCount(0);
    const tool = transcript.locator('article[data-message-id="tool-result"]');
    const toggle = tool.getByRole('button', { name: /工具记录/ });
    const output = tool.locator('pre');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(output).toBeHidden();
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(output).toContainText('工具执行完成');
    const size = await output.evaluate(element => ({ visible: element.clientHeight, total: element.scrollHeight }));
    expect(size.visible).toBeLessThanOrEqual(200);
    expect(size.total).toBeGreaterThan(size.visible);
    await toggle.press('Tab');
    await expect(output).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => output.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  });
}

test('连续工具按原顺序展示，插入审批和轮询追加时保留展开、焦点与实际回合模型', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { projectId, id: 'message-flow-conversation', threadId: 'message-flow-thread', model: terra };
  const qualified = { ...row, id: 'qualified-conversation', threadId: null, qualifiedOpenAI: true };
  const old = [
    { id: 'old-question', role: 'user', text: '过往问题' },
    { id: 'old-answer', role: 'assistant', text: '过往回答' },
  ];
  const question = { id: 'current-question', role: 'user', text: '当前问题' };
  const tool = (id: string, command: string) => ({ id, role: 'tool', text: '已完成\n' + command + '\n完整工具记录' });
  const first = tool('tool-first', '读取第一份合成材料');
  const next = tool('tool-next', '读取第二份合成材料');
  const extra = tool('tool-extra', '读取第三份合成材料');
  const answer = { id: 'current-answer', role: 'assistant', text: '  本轮实际回答。\u2029第二段。' };
  const approval = { id: 'settled', threadId: row.threadId, turnId: 'current-turn', itemId: next.id, requestId: 0,
    type: 'command', state: 'confirmed', decision: 'decline' };
  const card = { id: 'approval-settled', role: 'approval', text: '', approval };
  let phase: 'history' | 'preview' | 'extra' | 'done' | 'following' = 'history';
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna, terra] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row, qualified], workspaceDirectory: '/synthetic' } });
    if (path.endsWith('/' + qualified.id)) return route.fulfill({ json: { ...qualified, busy: false,
      messages: [question, { ...answer, id: 'qualified-answer' }],
      qualifiedReceipt: { projectId: 'proj_synthetic', turnId: 'qualified-turn', model: 'gpt-6-luna-2026-11-01', requestId: 'req_synthetic', cited: false },
    } });
    if (path.endsWith('/turns')) phase = phase === 'done' ? 'following' : 'preview';
    if (phase === 'history') return route.fulfill({ json: { ...row, busy: false, messages: old } });
    if (phase === 'following') return route.fulfill({ json: { ...row, model: luna, busy: true,
      nativeTurn: { id: 'following-turn', status: 'inProgress' }, activeTurnId: 'following-turn',
      messages: [...old, question, first, card, next, answer,
        { id: 'following-question', role: 'user', text: '继续提问' },
        { id: 'following-answer', role: 'assistant', preview: true, text: '下一轮回答' }],
    } });
    const busy = phase !== 'done';
    const divider = { id: 'turn-status-current-turn', role: 'turn-status', text: '', turnStatus: 'completed' };
    const messages = [...old, question, first, ...(phase === 'preview' ? [] : [card]), next,
      ...(phase === 'extra' ? [extra] : []), { ...answer, preview: busy }, ...(!busy ? [divider] : [])];
    return route.fulfill({ json: { ...row, busy, messages, nativeTurn: { id: 'current-turn', status: busy ? 'inProgress' : 'completed' },
      ...(busy && { activeTurnId: 'current-turn' }),
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = panel.getByRole('log', { name: '对话消息' });
  await expect(log.getByText('过往回答')).toBeVisible();
  await expect(log.getByText('Terra', { exact: true })).toHaveCount(0);
  await panel.getByRole('textbox', { name: '消息', exact: true }).fill('当前问题');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  const user = log.locator('[data-message-id="current-question"]');
  const reply = log.locator('[data-message-id="current-answer"]');
  await expect(reply.getByText('Terra', { exact: true })).toHaveAttribute('title', terra);
  await expect(reply.locator('.agent-chat-stream-cursor')).toBeVisible();
  await expect(reply.locator('.agent-chat-reply p')).toHaveCount(2);
  expect(await reply.locator('.agent-chat-reply p').first().textContent()).toBe('  本轮实际回答。');
  await expect(reply.locator('.agent-chat-reply p').first()).toHaveCSS('font-size', '14px');
  await expect(reply.locator('.agent-chat-reply p').first()).toHaveCSS('line-height', '24px');
  const bubble = await user.evaluate(element => {
    const parent = element.parentElement!;
    const style = getComputedStyle(parent);
    return {
      width: element.getBoundingClientRect().width,
      available: parent.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd),
      marginStart: parseFloat(getComputedStyle(element).marginInlineStart),
      marginEnd: parseFloat(getComputedStyle(element).marginInlineEnd),
    };
  });
  expect(bubble.width).toBeLessThanOrEqual(bubble.available * .85);
  expect(bubble.marginStart).toBeGreaterThan(bubble.marginEnd);

  const firstTool = log.locator('[data-message-id="tool-first"]');
  const nextTool = log.locator('[data-message-id="tool-next"]');
  await expect(firstTool).toHaveCSS('margin-bottom', '2px');
  const toggle = nextTool.getByRole('button', { name: /读取第二份合成材料/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const before = await toggle.elementHandle();
  phase = 'extra';
  await expect(log.getByRole('button', { name: /读取第三份合成材料/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(firstTool).toHaveCSS('margin-bottom', '12px');
  await expect(nextTool).toHaveCSS('margin-bottom', '2px');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await toggle.evaluate((element, former) => element === former, before)).toBe(true);
  const messageIds = () => log.locator('article').evaluateAll(elements => elements.map(element => element.getAttribute('data-message-id')));
  expect(await messageIds()).toEqual(['old-question', 'old-answer', question.id, first.id, card.id, next.id, extra.id, answer.id]);
  await expect(log.getByRole('region', { name: '原生工具审批' }).getByText('已拒绝', { exact: true })).toBeVisible();

  phase = 'done';
  await expect(log.getByRole('separator', { name: '本轮已完成' })).toHaveCount(1);
  await expect(reply.locator('.agent-chat-stream-cursor')).toHaveCount(0);
  await expect(reply.getByText('Terra', { exact: true })).toBeVisible();
  await expect(log.getByText('Terra', { exact: true })).toHaveCount(1);
  await panel.getByRole('button', { name: '占满内容区' }).click();
  await expect(reply.locator('.agent-chat-reply p').first()).toHaveCSS('font-size', '15px');
  await expect(reply.locator('.agent-chat-reply p').first()).toHaveCSS('line-height', '26px');
  await panel.getByRole('textbox', { name: '消息', exact: true }).fill('继续提问');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  await expect(log.locator('[data-message-id="following-answer"]').getByText('Luna', { exact: true })).toBeVisible();
  await expect(reply.getByText('Terra', { exact: true })).toBeVisible();
  await expect(log.locator('[data-message-id="old-answer"]').getByText(/Luna|Terra/)).toHaveCount(0);
  await chooseConversation(panel, qualified.id);
  await expect(log.locator('[data-message-id="qualified-answer"]').getByText('gpt-6-luna-2026-11-01')).toBeVisible();
  await expect(log.getByRole('separator', { name: '本轮已完成' })).toHaveCount(1);
});

test('无项目普通回合的完成线保留原回答位置，切换对话后仍按各自回合显示', async ({ page, workspace }) => {
  await workspace.state();
  const row = { id: 'terminal-divider-conversation', threadId: 'terminal-divider-thread', model: luna };
  const other = { ...row, id: 'other-conversation', threadId: 'other-thread' };
  const history = [
    { id: 'cold-question', role: 'user', text: '未提供终态的历史问题' },
    { id: 'cold-answer', role: 'assistant', text: '未提供终态的历史回答' },
    { id: 'verified-question', role: 'user', text: '上一轮普通问题' },
    { id: 'verified-answer', role: 'assistant', text: '上一轮已核验回答' },
  ];
  let busy = false;
  await page.route('**/api/agent-chat/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: url.searchParams.has('projectId') ? [] : [row, other],
      workspaceDirectory: '/synthetic' } });
    if (path.endsWith('/' + other.id)) return route.fulfill({ json: { ...other, busy: false,
      nativeTurn: { id: 'other-turn', status: 'completed' }, messages: [{ id: 'other-answer', role: 'assistant', text: '另一个对话的已核验回答' }],
    } });
    if (path.endsWith('/turns')) busy = true;
    return route.fulfill({ json: { ...row, busy,
      nativeTurn: busy ? { id: 'next-turn', status: 'inProgress' } : { id: 'verified-turn', status: 'completed' },
      messages: busy ? [...history, { id: 'next-question', role: 'user', text: '下一轮普通问题' }] : history,
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await chooseConversationScope(panel, 'none');
  const log = panel.getByRole('log', { name: '对话消息' });
  const separators = log.getByRole('separator', { name: '本轮已完成' });
  await expect(separators).toHaveCount(1);
  await panel.getByRole('textbox', { name: '消息', exact: true }).fill('下一轮普通问题');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  await expect(log.getByText('下一轮普通问题', { exact: true })).toBeVisible();
  await expect(separators).toHaveCount(1, { timeout: 3000 });
  await expect(log.locator('[data-message-id="verified-answer"] + [data-message-id="turn-status-verified-turn"]'))
    .toContainText('本轮已完成');
  await chooseConversation(panel, other.id);
  await expect(log.locator('[data-message-id="turn-status-other-turn"]')).toContainText('本轮已完成');
  await chooseConversation(panel, row.id);
  await expect(log.locator('[data-message-id="verified-answer"] + [data-message-id="turn-status-verified-turn"]'))
    .toContainText('本轮已完成');
  await expect(separators).toHaveCount(1);
  await chooseConversationScope(panel, 'current');
  await expect(log.getByText('新建一段对话开始聊天。')).toBeVisible();
  await chooseConversationScope(panel, 'none');
  await expect(log.locator('[data-message-id="verified-answer"] + [data-message-id="turn-status-verified-turn"]'))
    .toContainText('本轮已完成');
});

for (const keyboard of [true, false]) {
  test(`${keyboard ? '键盘滚读' : '鼠标展开'}尾部工具结果时，后续流式回复保留工具的可视位置`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { projectId, id: 'reading-tools-conversation', threadId: 'reading-tools-thread', model: luna };
    const tool = { id: 'reading-tool', role: 'tool', text: '读取合成记录\n' + '可滚动的完整结果行\n'.repeat(60) };
    const history = Array.from({ length: 12 }, (_, index) => ({ id: 'old-answer-' + index, role: 'assistant', text: '旧消息第 ' + index + ' 条' }));
    let respond = false;
    await page.route('**/api/agent-chat/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row], workspaceDirectory: '/synthetic' } });
      return route.fulfill({ json: { ...row, busy: true,
        messages: [...history, tool, ...(respond ? [{ id: 'new-answer', role: 'assistant', preview: true, text: '后续回复\n\n' + '新的段落内容。\n\n'.repeat(16) }] : [])],
      } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const log = page.getByRole('log', { name: '对话消息' });
    const toggle = log.getByRole('button', { name: /读取合成记录/ });
    const output = log.getByLabel('完整工具记录');
    await expect(toggle).toBeVisible();
    await log.evaluate(log => { log.scrollTop = log.scrollHeight; });
    if (keyboard) {
      await toggle.press('Enter');
      await toggle.press('Tab');
      await expect(output).toBeFocused();
      await log.evaluate(log => { log.scrollTop = log.scrollHeight; });
      await output.press('End');
      await expect.poll(() => output.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    } else {
      await toggle.click();
      expect(await output.evaluate(node => node.scrollTop)).toBe(0);
      await expect(output).not.toBeFocused();
    }
    await expect(output).toBeInViewport({ ratio: keyboard ? .5 : .05 });
    const before = await log.evaluate(node => node.scrollTop);
    respond = true;
    await expect(log.getByText('后续回复', { exact: true })).toBeAttached();
    if (keyboard) await expect(output).toBeFocused();
    await expect(output).toBeInViewport({ ratio: keyboard ? .5 : .05 });
    expect(await log.evaluate(node => node.scrollTop)).toBe(before);
  });
}

for (const receiptFailure of ['明确待核实', '202 回执截断', '502 无结构响应'] as const)
test(`项目原生启动回执丢失（${receiptFailure}）时保留原稿，只有同一次派发的完成回读才清空`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { id: 'native-unknown', projectId, threadId: 'same-native-thread', model: luna, nativeProject: true };
  const question = '从同一份本机资料继续核对';
  let phase: 'idle' | 'checking' | 'different' | 'completed' = 'idle';
  let requestId = '';
  let sends = 0;
  let differentReads = 0;
  const unknown = '暂无法确认发送结果。请重新读取这段对话，核对此次发送。';
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (path.endsWith('/turns')) {
      sends++;
      requestId = route.request().postDataJSON().nativeRequestId ?? '';
      phase = 'checking';
      if (receiptFailure === '202 回执截断')
        return route.fulfill({ status: 202, contentType: 'application/json', body: '{"id":' });
      if (receiptFailure === '502 无结构响应')
        return route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' });
      return route.fulfill({ status: 503, json: { code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED', message: unknown } });
    }
    if (phase === 'different') differentReads++;
    const status = phase === 'checking' ? 'checking' : 'completed';
    const receipt = phase === 'idle' ? undefined : {
      requestId: phase === 'different' ? '另一次派发' : requestId, status,
      ...(status === 'completed' && { turnId: 'native-confirmed-turn' }),
    };
    return route.fulfill({ json: { ...row, busy: false, nativeDispatch: receipt,
      ...(phase === 'checking' && { error: unknown }),
      messages: phase === 'completed' ? [{ id: 'native-user-message', role: 'user', text: question }] : [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  const meta = chat.getByRole('group', { name: 'Codex 运行状态' });
  await editor.fill(question);
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => requestId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(chat.getByText(unknown).first()).toBeVisible();
  await expect(meta.getByText('发送结果未确认', { exact: true })).toBeVisible();
  await expect(editor).toHaveText(question);
  await expect(send).toBeDisabled();
  await editor.press('Enter');
  phase = 'different';
  await expect.poll(() => differentReads).toBeGreaterThan(0);
  await expect(editor).toHaveText(question);
  await expect(meta.getByText('发送结果未确认', { exact: true })).toBeVisible();
  phase = 'completed';
  await expect(chat.getByRole('log').getByText(question)).toBeVisible();
  await expect(editor).toBeEmpty();
  expect(sends).toBe(1);
});
