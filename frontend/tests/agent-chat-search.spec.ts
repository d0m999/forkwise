import type { Request } from '@playwright/test';
import { formatCardReference } from '../../backend/src/mapping/card-reference';
import { EXPORT_CLAIM_PATH, EXPORT_RENDERER_PATH } from '../../backend/src/mapping/external-export-contracts';
import { chatMenuAction, chooseConversation, chooseConversationScope, openConversationList } from './agent-chat-header-fixture';
import { expect, test } from './writing-board-fixture';

test('在 320px 矮窗搜索连续词，按消息合并次数并定位原文', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const row = { id: 'search-history', projectId: project.id, threadId: 'history-thread', model: 'gpt-6-luna', title: '合成研究' };
  await page.route('**/api/agent-chat/**', route => {
    const [, , , endpoint, id, action] = new URL(route.request().url()).pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    return route.fulfill({ json: { ...row, busy: false, messages: [
      { id: 'old-question', role: 'user', text: '旧记录 ALPHA：查找供应链，先看 alpha 比率。' },
      ...Array.from({ length: 30 }, (_, index) => ({ id: 'filler-' + index, role: 'assistant', text: '历史消息 ' + index })),
      { id: 'old-answer', role: 'assistant', text: '分析中段结果。\n\nAlpha 结论，供应链持续改善。' },
    ] } });
  });
  await page.setViewportSize({ width: 320, height: 340 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = chat.getByRole('log', { name: '对话消息' });
  await expect(log.getByText('Alpha 结论，供应链持续改善。')).toBeVisible();
  await expect(chat).toHaveCSS('width', '320px');
  const more = chat.getByRole('button', { name: '更多对话操作', exact: true });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await draft.fill('供应链草稿保持原样');
  await (await chatMenuAction(chat, '搜索本对话')).click({ timeout: 3000 });
  const search = chat.getByRole('search', { name: '搜索本对话' });
  const input = search.getByRole('searchbox', { name: '搜索本对话', exact: true });
  const close = search.getByRole('button', { name: '关闭对话搜索' });
  await expect(input).toBeFocused();
  await expect(close).toBeInViewport();

  await input.fill('  AlPhA  ');
  await expect(search.getByRole('status')).toHaveText('2 条消息，共 3 处命中');
  const results = search.getByRole('listbox', { name: '搜索结果' });
  await expect(results.getByRole('option')).toHaveText([
    /你的消息.*2 处.*旧记录 ALPHA：查找供应链，先看 alpha 比率。/s,
    /AI 回答.*1 处.*Alpha 结论，供应链持续改善。/s,
  ]);
  await input.press('ArrowDown');
  await expect(results.getByRole('option', { selected: true })).toContainText('Alpha 结论');
  await expect(results.getByRole('option', { selected: true })).toBeInViewport();
  await input.press('ArrowUp');
  await input.press('Enter');
  const question = log.getByRole('article', { name: '你的消息' });
  await expect(question).toBeFocused();
  await expect(question).toBeInViewport();
  await expect(question).toHaveCSS('outline-style', 'solid');
  await input.fill('  供应链持续  ');
  await expect(search.getByRole('status')).toHaveText('1 条消息，共 1 处命中');
  await results.getByRole('option').click();
  const answer = log.getByRole('article', { name: 'AI 回答' }).filter({ hasText: '供应链持续改善' });
  await expect(answer).toBeFocused();
  await expect(answer).toBeInViewport();
  await close.click();
  await expect(search).toHaveCount(0);
  await expect(answer).toBeFocused();
  await expect(answer).toBeInViewport();
  await expect(draft).toBeInViewport();
  await expect(draft).toHaveText('供应链草稿保持原样');

  await (await chatMenuAction(chat, '搜索本对话')).click();
  await input.fill('供应链持续');
  await input.press('Enter');
  await expect(answer).toBeFocused();
  await input.fill('供应链草稿保持原样');
  await expect(search.getByRole('status')).toHaveText('已读取的消息里没有匹配。');
  await expect(answer).not.toHaveCSS('outline-style', 'solid', { timeout: 3000 });
  await input.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(draft).toHaveText('供应链草稿保持原样');
});

test('只查找当前已显示的正文、引用标题与工具摘要，原件与内部字段不进入搜索', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const row = { id: 'search-content', projectId: project.id, threadId: '仅诊断原生编号', model: 'gpt-6-luna', title: '仅头部对话标题' };
  const inline = { kind: 'card', projectId: project.id, cardId: 'inline', title: '句中引用名称',
    reference: formatCardReference(project.id, 'inline') };
  const source = (cardId: string, title: string, sourceProject = project.id) => ({
    cardId, title, reference: formatCardReference(sourceProject, cardId), part: 'body', version: '仅来源版本编号',
    blockId: '仅来源段落编号', start: 0, end: 4,
  });
  const pdf = { assetId: '仅原件身份编号', name: '合成文档标题', version: '仅原件版本编号', page: 1, offset: 0, length: 10 };
  await page.clock.install();
  await page.route('**/api/agent-chat/**', route => {
    const [, , , endpoint, id, action] = new URL(route.request().url()).pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (action === 'handoff') return route.fulfill({ json: { title: '原卡片', text: '仅打开后显示的原件正文' } });
    return route.fulfill({ json: { ...row, busy: false, messages: [
      { id: '仅消息身份编号', role: 'user', text: '仅内部问题备份 句中引用名称',
        questionParts: ['请检查', inline, '补充资料'], fixedSnapshot: [{ ...inline, title: '仅本轮固定标题' }] },
      { id: 'sources', role: 'assistant', text: '第一段末尾\n\n第二段开头',
        sources: [source('foreign', '原项目可见引用', 'other-project'), source('second', '第二可见引用'), source('third', '第三折叠引用')],
        pdfSources: [pdf, { ...pdf, page: 2 }] },
      { id: 'tool', role: 'tool', text: '可见工具摘要\n' + 'x'.repeat(100) + '仅摘要截断后的词\n仅完整工具记录的词' },
    ] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = chat.getByRole('log');
  const tool = log.getByRole('button', { name: /可见工具摘要/ });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await draft.fill('仅未发送草稿的词');
  await tool.click();
  await expect(log.getByLabel('完整工具记录')).toContainText('仅完整工具记录的词');
  await log.getByText('本轮固定 1 项', { exact: true }).click();
  await expect(log.getByText('仅本轮固定标题')).toBeVisible();
  await log.getByRole('button', { name: '原项目可见引用', exact: true }).click();
  await expect(log.getByText('仅打开后显示的原件正文')).toBeVisible();
  await (await chatMenuAction(chat, '诊断信息')).click();
  const diagnostics = chat.getByRole('dialog', { name: '诊断信息' });
  await expect(diagnostics.getByText('原生会话 ID')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  const requests: string[] = [];
  const exportPolls: Request[] = [];
  page.on('request', request => {
    const target = new URL(request.url()).pathname;
    // The workspace also syncs its own canvas when Chrome restores window focus.
    if (request.method() === 'GET' && target === `/api/mapping/projects/${project.id}/changes`) return;
    if (request.method() === 'POST' && request.url() === workspace.origin + EXPORT_CLAIM_PATH &&
      request.frame().url() === workspace.origin + EXPORT_RENDERER_PATH && !request.postData()) {
      exportPolls.push(request);
    } else requests.push(request.method() + ' ' + target);
  });
  await (await chatMenuAction(chat, '搜索本对话')).click();
  const search = chat.getByRole('search', { name: '搜索本对话' });
  const input = search.getByRole('searchbox');
  const feedback = search.getByRole('status');
  const hits = search.getByRole('option');
  for (const text of ['句中引用名称', '请检查句中引用名称补充资料', '原项目可见引用', '可见工具摘要']) {
    await input.fill(text);
    await expect(feedback).toHaveText('1 条消息，共 1 处命中');
    await expect(hits).toContainText(text);
  }
  for (const text of ['仅诊断原生编号', '仅头部对话标题', '仅消息身份编号', '仅来源版本编号', '仅来源段落编号',
    '仅打开后显示的原件正文', '仅内部问题备份', '仅本轮固定标题', '仅完整工具记录的词', '仅摘要截断后的词',
    '仅未发送草稿的词', '第三折叠引用', '合成文档标题', '第一段末尾第二段开头', '原项目可见引用第二可见引用']) {
    await input.fill(text);
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await expect(hits).toHaveCount(0);
  }
  const expand = log.getByRole('button', { name: '展开其余 2 项' });
  await input.fill('合成文档标题');
  await expand.click();
  await expect(feedback).toHaveText('1 条消息，共 1 处命中');
  await log.getByText('原件身份', { exact: true }).click();
  await expect(log.getByText('仅原件身份编号')).toBeVisible();
  for (const text of ['仅原件身份编号', '仅原件版本编号']) {
    await input.fill(text);
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
  }
  await input.fill('第三折叠引用');
  await expect(hits).toHaveCount(1);
  await log.getByRole('button', { name: '收起', exact: true }).click();
  await expect(hits).toHaveCount(0);
  await input.fill('原项目可见引用');
  await hits.click();
  await expect(log.getByRole('article', { name: 'AI 回答' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  // 搜索期间，选区渲染器可能轮询任务。只允许它收到空结果。
  for (const poll of exportPolls) {
    const response = await poll.response();
    expect(response?.status()).toBe(200);
    expect(await response?.json()).toBeNull();
  }
  expect(requests).toEqual([]);
  await expect(draft).toHaveText('仅未发送草稿的词');
});

test('输入法选字与 Esc 的内层操作优先于定位和草稿', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const row = { id: 'ime-search', projectId: project.id, threadId: 'ime-thread', model: 'gpt-6-luna' };
  await page.route('**/api/agent-chat/**', route => {
    const [, , , endpoint, id, action] = new URL(route.request().url()).pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { ...row, busy: false, messages: [
      { id: 'ime-answer', role: 'assistant', text: '中文关键词和验证上下文' },
    ] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await draft.fill('合成草稿');
  await (await chatMenuAction(chat, '搜索本对话')).click();
  const search = chat.getByRole('search', { name: '搜索本对话' });
  const input = search.getByRole('searchbox');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '中文', selectionStart: 2, selectionEnd: 2 });
  await expect(search.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeVisible();
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await cdp.detach();
  await input.fill('中文');
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
  await expect(input).toBeFocused();

  const more = chat.getByRole('button', { name: '更多对话操作', exact: true });
  await more.press('Enter');
  await expect(chat.getByRole('menu', { name: '更多对话操作' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(search).toBeVisible();

  await (await chatMenuAction(chat, '从见岔列表移除')).click();
  const dialog = page.getByRole('dialog', { name: '从见岔列表移除对话' });
  await expect(dialog.getByRole('button', { name: '保留会话' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0, { timeout: 3000 });
  await expect(more).toBeFocused();
  await expect(input).toHaveValue('中文');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(draft).toHaveText('合成草稿');
});

test('历史未加载、读取失败和已读无匹配分别反馈，重新打开等待当前读取', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const row = { id: 'search-read-state', projectId: project.id, threadId: null, model: null };
  let status = 503;
  let listStatus = 200;
  let text = '重新读取前的历史';
  let releaseInitial!: () => void;
  let initialDetail = new Promise<void>(resolve => { releaseInitial = resolve; });
  await page.route('**/api/agent-chat/**', async route => {
    const [, , , endpoint, id, action] = new URL(route.request().url()).pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return listStatus === 200
      ? route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } })
      : route.fulfill({ status: listStatus, json: { message: '合成会话列表读取失败' } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (action === 'context') return route.fulfill({ json: { pinnedCards: [], pinnedPdfs: [], pinnedObjects: [] } });
    await initialDetail;
    return status === 200
      ? route.fulfill({ json: { ...row, busy: false, messages: [{ id: 'read-state', role: 'user', text }] } })
      : route.fulfill({ status, json: { message: '合成历史读取失败' } });
  });
  const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const search = chat.getByRole('search', { name: '搜索本对话' });
  const input = search.getByRole('searchbox');
  const feedback = search.getByRole('status');
  await entry.click();
  try {
    await (await chatMenuAction(chat, '搜索本对话')).click();
    await input.fill('重新读取前的历史');
    await expect(feedback).toHaveText('正在读取对话历史…');
    await expect(search.getByRole('option')).toHaveCount(0);
    releaseInitial();
    await expect(feedback).toHaveText('暂时无法读取对话历史。');
    status = 200;
    await expect(feedback).toHaveText('1 条消息，共 1 处命中');
    listStatus = 503;
    const listError = chat.getByText('合成会话列表读取失败', { exact: true });
    await expect(listError).toBeVisible();
    await expect(feedback).toHaveText('1 条消息，共 1 处命中', { timeout: 3000 });
    await input.press('Enter');
    await expect(chat.getByRole('article', { name: '你的消息' })).toBeFocused();
    listStatus = 200;
    await expect(listError).toHaveCount(0);
    await input.fill('无匹配的查询');
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await chat.getByRole('button', { name: '关闭对话面板' }).click();
    await expect(search).toHaveCount(0);
    initialDetail = new Promise<void>(resolve => { releaseInitial = resolve; });
    text = '重新打开后才读取的历史';
    await entry.click();
    await (await chatMenuAction(chat, '搜索本对话')).click();
    await expect(input).toHaveValue('');
    await input.fill('重新读取前的历史');
    await expect(feedback).toHaveText('正在读取对话历史…');
    await input.press('Enter');
    await expect(input).toBeFocused();
    releaseInitial();
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await input.fill('才读取');
    await expect(feedback).toHaveText('1 条消息，共 1 处命中');
    status = 403;
    await (await chatMenuAction(chat, '刷新')).click();
    await expect(search).toHaveCount(0);
    await expect(await chatMenuAction(chat, '搜索本对话')).toHaveCount(0);
  } finally {
    releaseInitial();
  }
});

test('流式结果撤回后不会跳到另一条，会话、线程、范围和访问变化清除搜索', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const alpha = { id: 'search-alpha', projectId: project.id, threadId: 'alpha-thread', model: 'gpt-6-luna', title: '检索甲' };
  const beta = { id: 'search-beta', projectId: project.id, threadId: 'beta-thread', model: 'gpt-6-luna', title: '检索乙' };
  const unscoped = { id: 'search-unscoped', threadId: null, model: null };
  let preview = '共同关键词流式片段初稿';
  let betaThread = beta.threadId;
  let holdAlpha: Promise<void> | undefined;
  let holdBeta: Promise<void> | undefined;
  let releaseAlpha = () => {};
  let releaseBeta = () => {};
  let delayedAlphaStarted = false;
  let withdrawn = false;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const [, , , endpoint, id, action] = url.pathname.split('/');
    const projectId = url.searchParams.get('projectId');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return projectId && withdrawn
      ? route.fulfill({ status: 403, json: { code: 'PROJECT_FORBIDDEN', message: '合成项目权限撤回' } })
      : route.fulfill({ json: { workspaceDirectory: '/synthetic',
        conversations: projectId ? [alpha, { ...beta, threadId: betaThread }] : [unscoped] } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (id === alpha.id) {
      const pendingReply = preview;
      if (holdAlpha) {
        delayedAlphaStarted = true;
        await holdAlpha;
      }
      return route.fulfill({ json: { ...alpha, busy: true, messages: [
        { id: 'stable-alpha', role: 'user', text: '共同关键词来自甲的旧问题' },
        ...(pendingReply ? [{ id: 'shared-message', role: 'assistant', text: pendingReply, preview: true }] : []),
      ] } });
    }
    if (id === beta.id) {
      const threadId = betaThread;
      if (holdBeta) await holdBeta;
      return route.fulfill({ json: { ...beta, threadId, busy: false, messages: [
        { id: 'shared-message', role: 'assistant', text: threadId === beta.threadId ? '只有检索乙原线程' : '只有检索乙新线程' },
      ] } });
    }
    return route.fulfill({ json: { ...unscoped, busy: false, messages: [{ id: 'shared-message', role: 'user', text: '只有无项目会话' }] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = chat.getByRole('log');
  const search = chat.getByRole('search', { name: '搜索本对话' });
  const input = search.getByRole('searchbox');
  const feedback = search.getByRole('status');
  const hits = search.getByRole('option');
  const openSearch = async () => (await chatMenuAction(chat, '搜索本对话')).click();
  await expect(log.getByText(preview)).toBeVisible();
  await openSearch();
  await input.fill('共同关键词');
  await expect(feedback).toHaveText('2 条消息，共 2 处命中');
  await input.press('ArrowDown');
  await expect(search.getByRole('option', { selected: true })).toContainText('流式片段初稿');
  preview = '共同关键词流式片段更新';
  await expect(search.getByRole('option', { selected: true })).toContainText('流式片段更新');
  await input.press('Enter');
  const streamArticle = log.getByRole('article', { name: 'AI 回答' });
  await expect(streamArticle).toBeFocused();
  preview = '同一片段改成了其他主题';
  await expect(streamArticle).toHaveText(preview);
  await expect(feedback).toHaveText('1 条消息，共 1 处命中');
  await expect(streamArticle).not.toHaveCSS('outline-style', 'solid', { timeout: 3000 });
  await expect(streamArticle).toBeFocused();
  preview = '';
  await expect(streamArticle).toHaveCount(0);
  await expect(input).toBeFocused({ timeout: 3000 });
  await input.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '更多对话操作' })).toBeFocused();

  preview = '共同关键词暂时再次出现';
  await openSearch();
  await input.fill('共同关键词');
  await expect(feedback).toHaveText('2 条消息，共 2 处命中');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(streamArticle).toBeFocused();
  preview = '';
  await expect(feedback).toHaveText('1 条消息，共 1 处命中');
  await expect(search.getByRole('option', { selected: true })).toHaveCount(0);
  await expect(input).toBeFocused();
  await input.press('Enter');
  await expect(input).toBeFocused();
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(log.getByRole('article', { name: '你的消息' })).toBeFocused();

  try {
    preview = '甲的迟到词条';
    holdAlpha = new Promise<void>(resolve => { releaseAlpha = resolve; });
    await expect.poll(() => delayedAlphaStarted).toBe(true);
    await openConversationList(chat);
    await expect(search).toHaveCount(0);
    await chooseConversation(chat, beta.id);
    await expect(log.getByText('只有检索乙原线程')).toBeVisible();
    await openSearch();
    await expect(input).toHaveValue('');
    await input.fill('甲的迟到词条');
    releaseAlpha();
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await expect(log.getByText('甲的迟到词条')).toHaveCount(0);
    await input.fill('检索乙原线程');
    await expect(hits).toHaveCount(1);

    holdBeta = new Promise<void>(resolve => { releaseBeta = resolve; });
    betaThread = 'beta-replacement';
    await expect(search).toHaveCount(0);
    await openSearch();
    await input.fill('检索乙原线程');
    await expect(feedback).toHaveText('正在读取对话历史…');
    await expect(hits).toHaveCount(0);
    releaseBeta();
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await input.fill('检索乙新线程');
    await expect(hits).toHaveCount(1);

    await chooseConversationScope(chat, 'none');
    await expect(search).toHaveCount(0);
    await expect(log.getByText('只有无项目会话')).toBeVisible();
    await openSearch();
    await input.fill('检索乙新线程');
    await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    await chooseConversationScope(chat, 'current');
    await expect(search).toHaveCount(0);
    await chooseConversation(chat, beta.id);
    await expect(log.getByText('只有检索乙新线程')).toBeVisible();
    await openSearch();
    await input.fill('检索乙新线程');
    await expect(hits).toHaveCount(1);
    withdrawn = true;
    await expect(search).toHaveCount(0);
    await expect(log).toHaveCount(0);
    await expect(await chatMenuAction(chat, '搜索本对话')).toHaveCount(0);
  } finally {
    releaseAlpha();
    releaseBeta();
  }
});

for (const first of ['详情', '列表'] as const) {
  test(`回到已有选择，${first}先返回时核对新线程并等待可搜索的历史`, async ({ page, workspace }) => {
    const { project } = await workspace.state();
    const prior = { id: 'search-remembered', projectId: project.id, threadId: null, model: null };
    const replacement = { ...prior, threadId: 'replacement-thread', model: 'gpt-6-luna' };
    const unscoped = { id: 'search-empty-scope', threadId: null, model: null };
    const allowList = Promise.withResolvers<void>();
    const allowOldDetail = Promise.withResolvers<void>();
    let returning = false;
    let oldDetailRequested = false;
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      const [, , , endpoint, id, action] = url.pathname.split('/');
      if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (!id) {
        if (!url.searchParams.has('projectId')) return route.fulfill({ json: { conversations: [unscoped] } });
        const entry = returning ? replacement : prior;
        if (returning && first === '详情') await allowList.promise;
        return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [entry] } });
      }
      if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (id === unscoped.id) return route.fulfill({ json: { ...unscoped, busy: false, messages: [] } });
      const old = !returning || !oldDetailRequested;
      if (returning && !oldDetailRequested) {
        oldDetailRequested = true;
        if (first === '列表') await allowOldDetail.promise;
      }
      return route.fulfill({ json: { ...(old ? prior : replacement), busy: false,
        messages: [{ id: 'remembered-message', role: 'assistant', text: old ? '旧线程独有的历史' : '当前线程独有的历史' }] } });
    });
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const log = chat.getByRole('log');
    const search = chat.getByRole('search', { name: '搜索本对话' });
    const input = search.getByRole('searchbox');
    const feedback = search.getByRole('status');
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    await expect(log.getByText('旧线程独有的历史')).toBeVisible();
    await chooseConversationScope(chat, 'none');
    try {
      returning = true;
      await chooseConversationScope(chat, 'current');
      await expect.poll(() => oldDetailRequested).toBe(true);
      if (first === '详情') {
        await expect(log.getByText('旧线程独有的历史')).toBeVisible();
        allowList.resolve();
      }
      await (await chatMenuAction(chat, '搜索本对话')).click();
      await input.fill('旧线程独有');
      await expect(search.getByRole('option')).toHaveCount(0);
      if (first === '列表') {
        await expect(feedback).toHaveText('正在读取对话历史…');
        allowOldDetail.resolve();
      }
      await input.fill('当前线程独有');
      await expect(feedback).toHaveText('1 条消息，共 1 处命中', { timeout: 5000 });
      await input.press('Enter');
      await expect(log.getByRole('article', { name: 'AI 回答' }).filter({ hasText: '当前线程独有的历史' })).toBeFocused();
      await input.fill('旧线程独有');
      await expect(feedback).toHaveText('已读取的消息里没有匹配。');
    } finally {
      allowList.resolve();
      allowOldDetail.resolve();
    }
  });
}
