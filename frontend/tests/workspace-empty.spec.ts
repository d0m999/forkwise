import { createTestProject } from "./project-fixture";
import { expect, test, type Workspace } from './writing-board-fixture';
import type { Page, Request } from '@playwright/test';
import { expectFloatingTopbar, openImport, openProjectMenu } from './topbar-fixture';

test.use({ workspaceStartsEmpty: true });

function research(page: Page) {
  return page.getByRole('region', { name: '尚无研究', exact: true });
}

function emptyCanvas(page: Page) {
  return page.getByRole('region', { name: '从一个想法开始', exact: true });
}

async function createResearch(page: Page) {
  await createTestProject(page, '未命名研究', research(page).getByRole('button', { name: '创建研究', exact: true }));
  await expect(emptyCanvas(page)).toBeVisible();
}

async function history(page: Page, workspace: Workspace) {
  const id = (await workspace.state()).project.id;
  return (await page.request.get(`${workspace.origin}/api/mapping/projects/${id}/history`)).json();
}

test('空工作台隐藏项目作用域动作，项目菜单仍可到达隔离导入', async ({ page, workspace: _workspace }) => {
  await expect(page.getByRole('button', { name: '搜索当前项目卡片', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '分享选区给外部 Agent', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '复制对象引用', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '打开卡片引用', exact: true })).toBeVisible();
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('heading')).toHaveText(['数据']);
  await expect(menu.getByRole('menuitem')).toHaveText(['导入项目包']);
  const chooser = page.waitForEvent('filechooser');
  await openImport(page);
  expect((await chooser).isMultiple()).toBe(false);
});

test('零项目导航提示空态，从底部创建成功后还焦 Logo', async ({ page, workspace }, info) => {
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.locator('#project-navigation');
  const create = navigation.getByRole('button', { name: '新建研究', exact: true });
  const central = research(page).getByRole('button', { name: '创建研究' });
  await central.click();
  await page.getByRole('dialog', { name: '创建项目' }).getByRole('button', { name: '取消' }).click();
  await expect(central).toBeFocused();
  await logo.click();
  await expect(navigation.getByText('还没有研究项目', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(navigation.getByRole('group', { name: '项目列表' }).getByRole('button')).toHaveCount(0);
  await expect(create).toBeFocused();
  await expect(create).toBeInViewport({ ratio: 1 });
  await expect(navigation.getByRole('region', { name: '工作台' }).getByRole('button')).toHaveText(['设置', '偏好设置', '语言', '画布引导', '备份与恢复']);
  await page.screenshot({ path: info.outputPath('empty-projects.png') });
  await page.setViewportSize({ width: 320, height: 220 });
  await expect(page.getByRole('banner', { includeHidden: true })
    .filter({ has: page.locator('[aria-controls="project-navigation"]') })).toHaveCount(1);
  await expectFloatingTopbar(page, 320);
  await expect(navigation).toHaveAttribute('aria-modal', 'true');
  await expect(create).toBeFocused();
  await page.screenshot({ path: info.outputPath('empty-projects-short.png') });
  await expect(navigation.getByText('还没有研究项目', { exact: true })).toBeInViewport({ ratio: 1 });
  const settings = navigation.getByRole('button', { name: '设置', exact: true });
  for (const button of [create, settings, navigation.getByRole('button', { name: '画布引导' }), navigation.getByRole('button', { name: '备份与恢复' })]) {
    await expect(button).toBeInViewport({ ratio: 1, timeout: 3000 });
    await button.click({ trial: true, timeout: 3000 });
  }
  await settings.click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(dialog.getByRole('article')).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(settings).toBeFocused();
  await createTestProject(page, '从导航开始研究', create);
  await expect(navigation).toBeHidden();
  await expect(logo).toBeFocused();
  await expect(emptyCanvas(page)).toBeVisible();
  expect((await workspace.state()).project.name).toBe('从导航开始研究');
});

test('中央创建后用鼠标重看引导，Esc 逐层返回引导按钮和项目导航', async ({ page, workspace }) => {
  await createResearch(page);
  await expect(emptyCanvas(page).getByRole('button', { name: '新建卡片' })).toBeFocused();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const panel = page.getByRole('complementary', { name: '项目导航' });
  const guide = panel.getByRole('button', { name: '画布引导' });
  const dialog = page.getByRole('dialog', { name: '画布引导' });
  await logo.click();
  await guide.click();
  await dialog.getByRole('button', { name: '下一步' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(guide).toBeFocused({ timeout: 3000 });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(logo).toBeFocused();
  expect((await workspace.state()).cards).toHaveLength(0);
});

test('新建空研究后可跳过引导，从中央入口落点建卡，保留选中及一次撤销', async ({ page, workspace }) => {
  await expect(research(page)).toBeVisible();
  await expect(emptyCanvas(page)).toHaveCount(0);
  await createResearch(page);
  await expect(research(page)).toHaveCount(0);
  const empty = emptyCanvas(page);
  const create = empty.getByRole('button', { name: '新建卡片', exact: true });
  await expect(create).toBeFocused();

  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  await navigation.press('Enter');
  const replay = page.getByRole('button', { name: '画布引导', exact: true });
  await replay.press('Enter');
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  await dialog.getByRole('button', { name: '跳过引导' }).press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(replay).toBeFocused();
  await navigation.press('Enter');

  const before = await workspace.state();
  expect(before.cards).toEqual([]);
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON().type);
  });
  await create.press('Enter');
  await expect(page.locator('#project-canvas')).toBeFocused();
  await expect(page.getByRole('button', { name: '卡片', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('点击画布放置卡片', { exact: true })).toBeVisible();
  await expect(empty).toBeVisible();
  await expect(create).toHaveCount(0);
  expect(await workspace.state()).toEqual(before);
  await page.locator('.react-flow__pane').click({ position: { x: 360, y: 210 } });
  const title = page.getByRole('textbox', { name: '卡片标题', exact: true });
  await expect(title).toBeFocused();
  await title.fill('第一张研究卡');
  await title.press('Enter');
  await expect(page.locator('.react-flow__node.selected')).toContainText('第一张研究卡');
  await expect(empty).toHaveCount(0);
  await expect(page.getByRole('button', { name: '选择', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await workspace.state()).cards.map(card => card.title)).toEqual(['第一张研究卡']);
  expect(writes.filter(type => type === 'thought.create')).toEqual(['thought.create']);
  expect((await history(page, workspace)).undo.map((entry: { label: string }) => entry.label)).toEqual(['thought.create']);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(empty).toBeVisible();
});

test('加载或读取失败不显示无项目空态', async ({ page, workspace }) => {
  await expect(research(page)).toBeVisible();
  let reply!: () => void;
  const delay = new Promise<void>(resolve => { reply = resolve; });
  const endpoint = workspace.origin + '/api/mapping/projects';
  const reached = page.waitForRequest(request => request.url() === endpoint);
  const failed = page.waitForResponse(response => response.url() === endpoint);
  await page.route(endpoint, async route => {
    await delay;
    await route.fulfill({ status: 503, json: { message: '项目暂时无法打开' } });
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await reached;
    await expect(research(page)).toHaveCount(0);
    await expect(emptyCanvas(page)).toHaveCount(0);
  } finally {
    reply();
  }
  expect((await failed).status()).toBe(503);
  await expect(page.getByRole('status')).toHaveText('保存未完成');
  await expect(research(page)).toHaveCount(0);
  await expect(emptyCanvas(page)).toHaveCount(0);
});

test('1360 和 760 宽度下，引导位于顶栏下方，中央按钮和底部卡片入口都能命中', async ({ page, workspace }) => {
  expect(await (await page.request.get(workspace.origin + '/api/mapping/projects')).json()).toEqual([]);
  const invitation = page.getByRole('region', { name: '画布引导', exact: true });
  const topbar = page.locator('.topbar');
  for (const width of [1360, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(invitation).toBeVisible();
    const header = (await topbar.boundingBox())!;
    const invite = (await invitation.boundingBox())!;
    expect(invite.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(invite.x + invite.width).toBeLessThanOrEqual(width);
    await invitation.getByRole('button', { name: '查看引导', exact: true }).click({ trial: true });
  }
  await createResearch(page);
  for (const width of [1360, 760]) {
    await page.setViewportSize({ width, height: 900 });
    const central = emptyCanvas(page).getByRole('button', { name: '新建卡片', exact: true });
    const bottom = page.getByRole('button', { name: '卡片', exact: true });
    const center = (await central.boundingBox())!;
    const tools = (await bottom.boundingBox())!;
    expect(center.x + center.width / 2).toBeCloseTo(width / 2, 0);
    expect(center.y + center.height).toBeLessThan(tools.y);
    await central.click({ trial: true });
    await bottom.click({ trial: true });
  }
});

for (const object of ['空分区', '自由端连线']) {
  test(`只有${object}时，空画布提示也会退场`, async ({ page, workspace }) => {
    await createResearch(page);
    const projectId = (await workspace.state()).project.id;
    const command = object === '空分区' ? {
      type: 'frame.create',
      expected: { frame: null, groups: {}, containment: {}, poses: {} },
      payload: { id: 'empty-frame', itemIds: [], pose: { x: 130, y: 150, width: 200, height: 160 } },
    } : {
      type: 'connector.create',
      expected: null,
      payload: { id: 'free-line', path: 'straight', start: { kind: 'free', point: { x: 180, y: 170 } },
        end: { kind: 'free', point: { x: 380, y: 270 } } },
    };
    await workspace.execute(page, { ...command, projectId, commandId: 'only-object' });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    expect((await workspace.state()).cards).toEqual([]);
    await expect(emptyCanvas(page)).toHaveCount(0);
  });
}

for (const [step, endpoint] of [
  ['选择工作目录', '/api/mapping/project-directory/choose'],
  ['创建提交', '/api/mapping/execute'],
  ['创建后读取画布', '/map'],
  ['读取备份状态', '/api/workspace/backup'],
] as const) {
  test(`无项目时导航直接收到 401 · ${step}撤下入口并还焦 Logo`, async ({ page, workspace }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await expect(page.getByRole('button', { name: '查看引导' })).toBeVisible();
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const navigation = page.getByRole('dialog', { name: '项目导航' });
    const create = navigation.getByRole('button', { name: '新建研究' });
    const backup = navigation.getByRole('button', { name: '备份与恢复' });
    await logo.click();
    await expect(backup).toBeVisible();
    const creates: string[] = [];
    page.on('request', request => {
      if (request.url().endsWith('/api/mapping/execute')) creates.push(request.postDataJSON().type);
    });
    const submits = step === '创建提交' || step === '创建后读取画布';
    const denial = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(endpoint) &&
      response.status() === 401, { timeout: 5000 });
    if (step === '读取备份状态') {
      workspace.revoke();
      await backup.click();
    } else {
      await create.click();
      const dialog = page.getByRole('dialog', { name: '创建项目' });
      await expect(dialog).toBeVisible();
      if (step === '创建后读取画布') await page.route('**/api/mapping/execute', async route => {
        const accepted = await route.fetch();
        expect(accepted.ok()).toBe(true);
        workspace.revoke();
        await route.fulfill({ response: accepted });
      }, { times: 1 });
      else workspace.revoke();
      if (step === '选择工作目录') {
        // Verify the revoked session before issuing a request that could open a native picker.
        const probe = await page.request.get(workspace.origin + '/api/mapping/projects');
        expect(probe.status()).toBe(401);
        expect(await probe.json()).toMatchObject({ code: 'UNAUTHORIZED' });
        await dialog.getByRole('button', { name: '选择或新建文件夹' }).click();
      } else await dialog.getByRole('button', { name: '创建', exact: true }).click();
    }
    const denied = await denial;
    expect(denied.request().method()).toBe(step === '创建提交' || step === '选择工作目录' ? 'POST' : 'GET');
    expect(await denied.json()).toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(logo).toBeFocused();
    await expect(backup).toHaveCount(0);
    await expect(navigation.getByRole('button', { name: '画布引导' })).toHaveCount(0);
    await expect(research(page)).toHaveCount(0);
    await expect(page.getByRole('tab')).toHaveCount(0);
    await logo.click();
    await expect(create).toBeDisabled();
    await expect(navigation.getByRole('region', { name: '工作台' })).toHaveCount(0);
    await expect(navigation.getByRole('button', { name: '关闭项目导航' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(logo).toBeFocused();
    await page.setViewportSize({ width: 1360, height: 900 });
    await expect(page.getByRole('banner').getByRole('button', { name: '新建研究' })).toBeDisabled();
    if (submits) await expect(page.getByRole('button', { name: '重试保存', exact: true })).toBeDisabled();
    expect(creates).toEqual(submits ? ['project.create'] : []);
  });
}

for (const method of ['GET', 'PUT']) {
  test(`空工作台的真实引导 ${method} 返回 401 时撤下入口并提示重开`, async ({ page, workspace }) => {
    const endpoint = workspace.origin + '/api/workspace/guide';
    const requestMatches = (request: Request) => request.url() === endpoint && request.method() === method;
    const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    const invite = page.getByRole('button', { name: '查看引导', exact: true });
    await expect(invite).toBeVisible();
    if (method === 'PUT') {
      await invite.click();
      await expect(dialog).toBeVisible();
    }
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const requested = page.waitForRequest(requestMatches);
    const returned = page.waitForResponse(response => requestMatches(response.request()));
    await page.route(endpoint, async route => {
      if (route.request().method() === method) await held;
      await route.continue();
    });
    try {
      if (method === 'GET') await page.reload({ waitUntil: 'domcontentloaded' });
      else await dialog.getByRole('button', { name: '跳过引导' }).press('Enter');
      await requested;
      workspace.revoke();
    } finally { release(); }
    expect((await returned).status()).toBe(401);
    await expect(dialog).toHaveCount(0);
    await expect(research(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: '画布引导', exact: true })).toHaveCount(0);
    await expect(page.getByText('授权已失效，请从本机启动入口重新打开；未确认草稿已保留')).toBeVisible();
    await expect(page.getByRole('button', { name: '新建研究', exact: true })).toBeDisabled();
    if (method === 'PUT') await expect(navigation).toBeFocused();
  });
}


test('未携带启动凭证且无有效会话时，隐藏引导和新建研究空态', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await page.context().clearCookies();
  const endpoint = workspace.origin + '/api/mapping/projects';
  const denied = page.waitForResponse(response => response.url() === endpoint);
  await page.goto(workspace.origin);
  expect((await denied).status()).toBe(401);
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await expect(page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true })).toHaveCount(0);
  await expect(research(page)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '项目导航', exact: true })
    .getByRole('button', { name: '新建研究', exact: true })).toBeDisabled();
});

test('引导撤权后，已完成但延迟送达的研究交接不能重新显示项目', async ({ page, workspace }) => {
  const guideEndpoint = workspace.origin + '/api/workspace/guide';
  const projectsEndpoint = workspace.origin + '/api/mapping/projects';
  const guide = page.getByRole('dialog', { name: '画布引导', exact: true });
  await page.getByRole('button', { name: '查看引导', exact: true }).click();
  await expect(guide).toBeVisible();
  let releaseSave!: () => void;
  let releaseProjects!: () => void;
  let receivedProjects!: (status: number) => void;
  const heldSave = new Promise<void>(resolve => { releaseSave = resolve; });
  const heldProjects = new Promise<void>(resolve => { releaseProjects = resolve; });
  const preRevocationProjects = new Promise<number>(resolve => { receivedProjects = resolve; });
  const guideRequest = (request: Request) => request.url() === guideEndpoint && request.method() === 'PUT';
  const guideStarted = page.waitForRequest(guideRequest);
  const guideReturned = page.waitForResponse(response => guideRequest(response.request()));
  const projectsReturned = page.waitForResponse(response => response.url() === projectsEndpoint);
  await page.evaluate(endpoint => {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const value = await json.call(this);
      if (this.ok && this.url === endpoint) requestAnimationFrame(() => requestAnimationFrame(() => {
        document.documentElement.dataset.lateProjectsRead = 'received';
      }));
      return value;
    };
  }, projectsEndpoint);
  const topbarCreate = page.getByRole('button', { name: '新建研究', exact: true });
  await page.route(guideEndpoint, async route => {
    if (guideRequest(route.request())) await heldSave;
    await route.continue();
  });
  await page.route(projectsEndpoint, async route => {
    const result = await route.fetch();
    receivedProjects(result.status());
    await heldProjects;
    await route.fulfill({ response: result });
  }, { times: 1 });
  try {
    await guide.getByRole('button', { name: '跳过引导' }).press('Enter');
    await guideStarted;
    await page.keyboard.press('Escape');
    await expect(guide).toHaveCount(0);
    await research(page).getByRole('button', { name: '创建研究', exact: true }).click();
    await page.getByRole('dialog', { name: '创建项目' }).getByRole('button', { name: '创建', exact: true }).click();
    expect(await preRevocationProjects).toBe(200);
    await expect(topbarCreate).toHaveJSProperty('disabled', true);
    workspace.revoke();
    releaseSave();
    expect((await guideReturned).status()).toBe(401);
    await expect(page.getByText('授权已失效，请从本机启动入口重新打开；未确认草稿已保留')).toBeVisible();
    await expect(research(page)).toHaveCount(0);
  } finally {
    releaseSave();
    releaseProjects();
  }
  expect((await projectsReturned).status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('data-late-projects-read', 'received');
  expect(new URL(page.url()).searchParams.has('project')).toBe(false);
  await expect(page.getByRole('tab')).toHaveCount(0);
  // The command has unwound its busy state after processing the held response.
  await expect(topbarCreate).toHaveJSProperty('disabled', false);
  await expect(topbarCreate).toHaveAttribute('aria-disabled', 'true');
  await expect(emptyCanvas(page)).toHaveCount(0);
});


test('失效的启动凭证不会让顶栏新建研究接受键盘或鼠标', async ({ page, workspace }) => {
  await page.context().clearCookies();
  const denied = page.waitForResponse(response => response.url() === workspace.origin + '/api/session');
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON().type);
  });
  await page.goto('about:blank');
  await page.goto(workspace.origin + '/#token=invalid-fixture-token');
  expect((await denied).status()).toBe(401);
  await expect(page.getByRole('status')).toHaveText('保存未完成');
  const create = page.getByRole('button', { name: '新建研究', exact: true });
  await expect(create).toBeDisabled();
  await create.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  const box = (await create.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(writes).toEqual([]);
  await expect(research(page)).toHaveCount(0);
});
