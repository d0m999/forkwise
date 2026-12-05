import { chatMenuAction, chooseConversation, chooseConversationScope, conversationOption, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const terra = 'gpt-6.1-terra';
const luna = 'gpt-6-luna';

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
    await expect(log.getByText('本轮已完成')).toBeVisible();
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

for (const { width, height, mode, confirm, foreign, resize } of [
  { width: 390, height: 500, mode: 'canvas', confirm: false },
  { width: 700, height: 360, mode: 'body', confirm: false },
  { width: 1360, height: 850, mode: 'body', confirm: true },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'keep' },
  { width: 390, height: 500, mode: 'canvas', confirm: false, foreign: 'confirm-away' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'replace' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'close' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'manual-project' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'switch-conversation' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'switch-back' },
  { width: 390, height: 500, mode: 'canvas', confirm: true, foreign: 'resolve-switch' },
  { width: 700, height: 360, mode: 'body', confirm: true, resize: true },
]) {
  test(`审批访问中打开旧回答来源并返回（${width}×${height}，${mode}${foreign ? ' · 交接 ' + foreign : resize ? ' · 来源期间缩窗' : ''}）`, async ({ page, workspace }) => {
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
      type: 'file', state: 'pending', token: 'approval-token', description: '合成审批范围', reason: '合成审批理由',
      approvalAvailable: true, decisions: ['accept', 'decline'] };
    const older = Array.from({ length: 12 }, (_, index) => ({
      id: 'older-' + index, role: 'assistant',
      text: ('较早的合成回答段落 ' + index + (resize ? '，用于检查长历史在窄窗重新换行后，打开来源再返回仍看得见原来的来源按钮' : '') + '。\n\n').repeat(6),
    }));
    const answer = { id: 'source-answer', role: 'assistant', text: '带来源的旧回答', sources: [{
      cardId: source.id, title, reference: 'forkwise:card/' + sourceProject.id + '/' + source.id,
      version: source.versionId, part: 'title',
    }] };
    let confirmed = false;
    let replacement = false;
    const delayedSource = foreign === 'switch-conversation' || foreign === 'switch-back';
    const delayedReference = foreign === 'resolve-switch';
    const checkedSource = Promise.withResolvers<void>(), releaseSource = Promise.withResolvers<void>();
    const detail = () => ({
      ...waiting, handoff, busy: !confirmed, ...(!confirmed && { activeTurnId: request.turnId, request }),
      messages: [...older.slice(0, 5), answer, ...older.slice(5), {
        id: 'approval-message', role: 'approval', text: '',
        approval: confirmed ? { ...request, ...(replacement && { id: 'new-request', turnId: 'new-turn' }),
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
      if (path.endsWith('/' + waiting.id)) return route.fulfill({ json: detail() });
      if (path.endsWith('/requests/' + request.token)) {
        confirmed = true;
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
    if (confirm) {
      await approval.getByRole('button', { name: '批准', exact: true }).click();
      await expect(returnDraft).toBeVisible();
    }

    const sourceAction = panel.getByRole('log').locator('article').filter({ hasText: answer.text })
      .getByRole('button', { name: mode === 'canvas' ? '定位' + title : title, exact: true });
    await sourceAction.scrollIntoViewIfNeeded();
    await expect(sourceAction).toBeInViewport();
    const scrollState = () => sourceAction.evaluate(button => {
      const panel = button.closest<HTMLElement>('aside')!;
      const log = button.closest<HTMLElement>('[role="log"]')!;
      return { outer: panel.scrollTop, inner: log.scrollTop,
        relative: Math.round(button.getBoundingClientRect().top - panel.getBoundingClientRect().top) };
    });
    const before = await scrollState();
    expect(height <= 500 ? before.outer : before.inner).toBeGreaterThan(0);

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
    if (resize) await page.setViewportSize({ width: 390, height: 500 });
    if (foreign === 'replace') replacement = true;
    if (foreign === 'confirm-away') confirmed = true;
    if (foreign === 'close') await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    if (foreign === 'manual-project') {
      await page.getByRole('tab', { name: project.name, exact: true }).click();
      await expect(page.getByRole('tab', { name: project.name, selected: true })).toBeVisible();
      await page.getByRole('tab', { name: sourceProject.name, exact: true }).click();
      await expect(page.getByRole('tab', { name: sourceProject.name, selected: true })).toBeVisible();
    }
    await page.getByRole('button', { name: '返回回答', exact: true }).click();
    await expect(sourceAction).toBeFocused();
    if (foreign === 'replace' || foreign === 'close' || foreign === 'manual-project') {
      await expect(approval.getByText('已批准', { exact: true })).toBeVisible();
      await expect(returnDraft).toHaveCount(0);
      await expect(sourceAction).toBeInViewport();
      return;
    }
    if (!resize) await expect.poll(scrollState).toEqual(before);
    await expect(sourceAction, JSON.stringify({ before, after: await scrollState() })).toBeInViewport();

    if (!confirm && foreign !== 'confirm-away') {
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
  const id = 'feb52482-5b9b-4ce6-9866-aebbb7997043';
  const turnId = 'cancel-turn';
  const token = '8296184e-f250-4814-83ea-223154889efa';
  const summary = { id, threadId: id, model: luna };
  const scope = { id: 'approval', threadId: id, turnId, itemId: 'command', requestId: 0, type: 'command',
    description: '等待核验的合成操作' };
  const approval = { ...scope, state: 'pending', token, approvalAvailable: false, decisions: ['accept', 'cancel'] };
  let cancelled = false;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      expect(path).toBe('/api/agent-chat/conversations/' + id + '/requests/' + token);
      expect(route.request().postDataJSON()).toEqual({ decision: 'cancel' });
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
  await expect(card.getByRole('button', { name: '批准', exact: true })).toBeDisabled();
  await expect(card.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: '取消本轮', exact: true }).click({ timeout: 4_000 });
  await expect(card.getByText('已取消', { exact: true })).toBeVisible();
  await expect(chat.getByText('本轮已中断', { exact: true })).toBeVisible();
});

for (const scenario of [
  { name: '接单回合已完成但历史待核', id: 'accepted-turn', status: 'completed', restored: false,
    error: '此轮已完成。原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。' },
  { name: '接单回合实际失败', id: 'accepted-turn', status: 'failed', draftFailureTurnId: 'accepted-turn', restored: true, error: '此回合未完成。' },
  { name: '其他回合失败', id: 'different-turn', status: 'failed', draftFailureTurnId: 'different-turn', restored: false, error: '其他回合未完成。' },
  { name: '接单回合的原生终态证据互相矛盾', id: 'accepted-turn', status: 'interrupted', restored: false,
    error: '原生历史尚未确认本轮结果，请重新读取会话。' },
  { name: '接单回合被异模拒绝且原生已完成', id: 'previous-turn', status: 'completed', rejectedTurnId: 'accepted-turn', restored: true,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。Codex 已完成本轮。' },
  { name: '接单回合被异模拒绝且原生记录缺失', rejectedTurnId: 'accepted-turn', restored: true,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '历史异模拒绝属于其他回合', rejectedTurnId: 'different-turn', restored: false,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '接单回合结果未知', restored: false, error: 'Codex 连接已结束。请读取原生会话确认回合结果。' },
]) {
  test(`${scenario.name}时，按本次已接单回合的终态或模型拒绝判断是否恢复原题`, async ({ page, workspace }) => {
    const id = '4a2b029d-80a8-4dcb-b7ea-7708affff9ab';
    const summary = { id, threadId: id, model: luna };
    const original = '实际已接单的原题';
    let dispatched = false;
    let terminal = false;
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (path.endsWith('/turns')) dispatched = true;
      const busy = dispatched && !terminal;
      return route.fulfill({ status: path.endsWith('/turns') ? 202 : 200,
        json: { ...summary, busy, messages: [],
          ...(busy ? { activeTurnId: 'accepted-turn', nativeTurn: { id: 'accepted-turn', status: 'inProgress' } } : {}),
          ...(terminal ? { ...(scenario.id && { nativeTurn: { id: scenario.id, status: scenario.status } }),
            rejectedTurnId: scenario.rejectedTurnId, draftFailureTurnId: scenario.draftFailureTurnId, error: scenario.error } : {}),
        } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    await editor.fill(original);
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    await expect(editor).toHaveText('');
    terminal = true;
    await expect(chat.getByRole('alert').filter({hasText:scenario.error})).toBeVisible();
    await expect(editor).toHaveText(scenario.restored ? original : '', { timeout: 4_000 });
  });
}

test('当前回合的模型选择、审批、输入和中断由所属对话处理', async ({ page, workspace }) => {
  const thread = '5bd11865-a772-47ae-81ec-c431c38ceaab';
  const id = 'a4d5571d-3948-4631-84ab-ed303e82d158';
  const token = 'b61c10a3-b265-4c2e-8a47-e0b883ae4c0b';
  const inputToken = 'b9844a2d-1c93-441d-bbc2-739887fb4f39';
  const turnId = 'turn-2';
  const summary = { id, threadId: thread, model: luna };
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
  const choice = chat.getByRole('combobox', { name: '本轮模型', exact: true });
  await expect(choice.locator('option')).toHaveCount(2);
  await choice.selectOption(terra);
  await chat.getByRole('checkbox', { name: '计划模式', exact: true }).check();
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('给合成标记选一种颜色');
  await chooseConversationScope(chat, 'none');
  await expect(chat.getByText('新建一段对话开始聊天。')).toBeVisible();
  await chooseConversationScope(chat, 'current');
  await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toHaveText('给合成标记选一种颜色');
  await expect(choice).toHaveValue(terra);
  await expect(chat.getByRole('checkbox', { name: '计划模式', exact: true })).toBeChecked();
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const log = chat.getByRole('log', { name: '对话消息' });
  const card = log.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByText('命令待批准')).toBeVisible();
  await expect(card.getByText('touch synthetic-marker')).toBeVisible();
  await expect(card.getByText('生成一个合成标记')).toBeVisible();
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await expect(editor).toHaveText('');
  await editor.fill('下一条合成草稿');
  await editor.press('Control+Enter');
  await editor.press('Meta+Enter');
  await expect(chat.getByText('先处理待批准请求', { exact: true })).toBeVisible();
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  expect(posts).toHaveLength(1);
  await expect(chat.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
  await chat.getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(log.locator('[data-message-id="approval-command-approval"]')).toContainText('已拒绝');
  await chat.getByRole('combobox', { name: question.question, exact: true }).selectOption({ label: '青色' });
  await chat.getByRole('button', { name: '提交回答', exact: true }).click();
  await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeHidden();
  await expect(log.locator('[data-message-id="turn-status-' + turnId + '"]')).toContainText('本轮已中断');
  await expect(editor).toHaveText('下一条合成草稿');
  expect(posts).toHaveLength(4);
  await editor.press('Control+Enter');
  await expect(log.getByText('下一条合成草稿', { exact: true })).toBeVisible();
  await expect(chat.getByText(thread, { exact: true })).toBeVisible();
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
    const id = '2341cdbd-51e7-436d-8bae-cc6097cff18d';
    const turnId = 'waiting-turn';
    const token = '6a32b3aa-9248-4c5b-b60a-30e4006549e5';
    const summary = { id, threadId: id, model: luna };
    const approval = { id: 'file-approval', threadId: id, turnId, itemId: 'patch', requestId: 0, token, state: 'pending',
      type: 'file', description: 'isolated/marker.txt\n+ 合成标记', reason: '只在隔离目录创建一个标记', approvalAvailable: true, decisions: ['accept', 'decline', 'cancel'] };
    const older = Array.from({ length: 12 }, (_, index) => ({ id: 'older-' + index, role: 'assistant', text: '旧消息第 ' + index + ' 条' }));
    const decision = { ...approval, state: 'confirmed', decision: 'accept', token: undefined };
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
        { id: 'tool-result', role: 'tool', text: '工具执行完成' }] : [...older, message,
        ...(streamed ? [{ id: 'new-preview', role: 'assistant', text: '轮询更新的新消息' }] : [])];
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
    await expect(card.getByRole('button')).toHaveCount(2);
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
    await expect(transcript.getByText('工具执行完成', { exact: true })).toBeVisible();
  });
}
