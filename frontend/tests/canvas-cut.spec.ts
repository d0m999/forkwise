import { createTestProject } from "./project-fixture";
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Request } from '@playwright/test';
import { expect, test, type Workspace } from './writing-board-fixture';
import { type NativeCanvasClipboard, withNativeCanvasClipboard } from './container-copy-clipboard-fixture';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const artifacts = join(repo, 'backend/artifacts/issue33-20261107');
const evidenceName = 'issue-33-same-project-cut-2026-11-07.json';
const systemClipboard = process.env.FORKWISE_SYSTEM_CLIPBOARD === '1';
const artifact = (name: string) => join(artifacts, name);
const artifactRef = (name: string) => relative(repo, artifact(name));
type CheckStatus = 'EXECUTED' | 'NOT_RUN';

// 阶段回执：ac 只能引用本次真正跑过（EXECUTED）的检查。NOT_RUN 进 ac 等于把未运行记成 PASS。
function writeStageReceipt(name: string, scope: string,
  checks: Record<string, { status: CheckStatus; via: string }>, ac: Record<string, string[]>,
  unverified: string[], extra: Record<string, unknown> = {}) {
  expect(Object.values(ac).flat().every(id => checks[id]?.status === 'EXECUTED')).toBe(true);
  const receipt = { issue: 33, scope, run: systemClipboard ? 'headed' : 'headless',
    at: new Date().toISOString(), ac, checks, unverified, ...extra };
  writeFileSync(artifact(name), JSON.stringify(receipt, null, 2));
}

async function runCutFlow(page: Page, workspace: Workspace, native?: NativeCanvasClipboard) {
  const system = !!native;
  const flowArtifact = system ? (name: string) => test.info().outputPath(name) : artifact;
  const checks: Record<string, { status: CheckStatus; via: string }> = {};
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: unknown, expected: unknown = null) =>
    workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type, expected, payload });
  const read = () => workspace.state();
  const paste = () => {
    const action = () => page.locator('.canvas').press('Meta+v');
    return native ? native.paste(action) : action();
  };
  // 历史按钮是异步命令：等到项目 revision 前进再断言，避免点击落在保存阻塞窗口里。
  const travel = async (name: '撤销' | '重做') => {
    const before = (await read()).project.revision;
    await page.getByRole('button', { name, exact: true }).click();
    await expect.poll(async () => (await read()).project.revision, { timeout: 20000 }).toBeGreaterThan(before);
  };
  const cutState = async (cutId: string) => {
    const response = await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/cuts/${cutId}`);
    return { status: response.status(), body: await response.json() };
  };
  await execute('thought.create', { id: 'a', title: '甲', text: '甲的正文', x: 120, y: 160 });
  await execute('thought.create', { id: 'b', title: '乙', text: '乙的正文', x: 620, y: 160 });
  const seeded = await read();
  const a = seeded.cards.find(card => card.id === 'a')!;
  const b = seeded.cards.find(card => card.id === 'b')!;
  await execute('connector.create', { id: 'line', start: { kind: 'bound', itemId: a.item.id, side: 'right' },
    end: { kind: 'bound', itemId: b.item.id, side: 'left' }, path: 'straight' });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  mkdirSync(artifacts, { recursive: true });

  if (system) {
    checks.clipboardDenied = { status: 'NOT_RUN', via: '真实系统剪贴板流程只允许已声明的画布写入；权限拒绝回归在 headless 内存剪贴板单独验证' };
  } else {
    // AC1 写失败分支：CDP 在浏览器级上下文上真实拒绝 clipboard.write，不改写 navigator.clipboard.write、
    // 不靠 JS 打桩。denied/granted 双向 probe 证明拒绝来自权限层，而不是「环境本来写不进去」。
    // 必须在浏览器级 CDP 上开并显式带本 page 的 browserContextId：Playwright 的 context 不是默认浏览器
    // 上下文，缺 browserContextId 时拒绝不生效——headless 会因「基线本来就写不进」而假通过。
    const browserCdp = await page.context().browser()!.newBrowserCDPSession();
    const pageTarget = (await browserCdp.send('Target.getTargets')).targetInfos
      .find(target => target.type === 'page' && target.url.startsWith(workspace.origin))!;
    const browserContextId = pageTarget.browserContextId!;
    const clipboardPermission = { name: 'clipboard-write' };
    const setClipboardPermission = (setting: 'denied' | 'granted') => browserCdp.send('Browser.setPermission',
      { permission: clipboardPermission, setting, origin: workspace.origin, browserContextId });
    const probeWrite = () => page.evaluate(async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['probe'], { type: 'text/plain' }) })]);
        return true;
      } catch { return false; }
    });
    await setClipboardPermission('denied');
    expect(await probeWrite()).toBe(false);
    await setClipboardPermission('granted');
    expect(await probeWrite()).toBe(true);
    // headless 无系统剪贴板：这段只证明浏览器侧 write 失败会走「原对象未改变」，不充当 AC1 的系统剪贴板证据。
    await setClipboardPermission('denied');
    await page.getByRole('button', { name: '甲', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect(page.getByRole('alert')).toContainText('无法写入剪贴板');
    const afterDenied = await read();
    expect(afterDenied.cards.map(card => card.id).sort()).toEqual(['a', 'b']);
    expect(afterDenied.connectors!.map(line => line.id)).toEqual(['line']);
    const deniedHistory = await (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`)).json();
    expect(deniedHistory.undo.some((action: { label: string }) => action.label === 'canvas.cut')).toBe(false);
    checks.clipboardDenied = { status: 'EXECUTED', via: 'headless：CDP Browser.setPermission(clipboard-write=denied, 带 browserContextId) 让真实 navigator.clipboard.write reject（denied/granted 双向 probe 对照），Meta+x 后对象/连线/历史不变；headless 无系统剪贴板，不计入 AC1' };
    await browserCdp.detach();
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);

  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  await page.mouse.move(pane.x + 380, pane.y + 420);
  await page.getByRole('button', { name: '甲', exact: true }).click();
  const cutA = () => page.locator('.canvas').press('Meta+x');
  let nativeRaw: string | undefined;
  if (native) {
    let requestSeen = false;
    const observe = (request: Request) => {
      if (request.method() === 'POST' && request.url() === `${workspace.origin}/api/mapping/execute` &&
          request.postDataJSON()?.type === 'canvas.cut') requestSeen = true;
    };
    page.on('request', observe);
    try {
      nativeRaw = await native.write(await read(), 'a', 'cut', cutA, [], async () => {
        expect((await read()).cards.map(card => card.id).sort()).toEqual(['a', 'b']);
        expect(requestSeen).toBe(false);
        checks.writeBeforeRemove = { status: 'EXECUTED', via: '剪切信封已准备，真实 Clipboard API 调用前 HTTP 仍含甲，未发 canvas.cut' };
      });
    } finally { page.off('request', observe); }
  }
  if (!native) await cutA();
  await expect.poll(async () => (await read()).cards.map(card => card.id)).toEqual(['b']);
  const cut = await read();
  expect(cut.connectors).toEqual([]);
  checks.remove = { status: 'EXECUTED', via: 'Meta+x 后 read(project) 只剩乙且连线消失' };

  const readPageClipboard = () => page.evaluate(async () => {
    const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
    return item ? await (await item.getType('web application/x-forkwise-canvas')).text() : '';
  });
  if (!native) await expect.poll(async () => await readPageClipboard()).toContain('"cut"');
  const raw = nativeRaw ?? await readPageClipboard();
  const payloadFile = native ? 'verified-native-clipboard-cut.json' : 'browser-clipboard-cut.json';
  const payloadPath = flowArtifact(payloadFile);
  writeFileSync(payloadPath, raw);
  const envelope = JSON.parse(raw);
  expect(envelope.cut).toMatchObject({ sourceProjectId: projectId });
  expect(typeof envelope.cut.cutId).toBe('string');
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'eligible', revision: 0 });
  checks.envelope = { status: 'EXECUTED', via: `${system ? 'Swift 守卫确认的预声明系统字节' : '页面剪贴板读回值'}含 cut.sourceProjectId/cutId，服务端记录 eligible；${relative(repo, payloadPath)}` };
  checks.systemClipboard = system
    ? { status: 'EXECUTED', via: 'NSPasteboard 完整核对预声明剪切信封、来源与格式，服务端确认同一 cutId' }
    : { status: 'NOT_RUN', via: 'headless 无系统剪贴板；AC5 系统侧需 FORKWISE_SYSTEM_CLIPBOARD=1 的 headed 项目' };

  // AC2 + AC3：首次粘贴恢复原身份与外线，第二次粘贴生成副本。
  await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
  await paste();
  await expect.poll(async () => (await read()).cards.length).toBe(2);
  const restored = await read();
  const back = restored.cards.find(card => card.id === 'a')!;
  expect(back.item.id).toBe(a.item.id);
  expect(back.versionId).not.toBe(a.versionId);
  expect(restored.connectors!.map(line => line.id)).toEqual(['line']);
  expect(restored.connectors![0]!.start).toMatchObject({ kind: 'bound', itemId: a.item.id });
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'consumed', revision: 1 });
  checks.firstMove = { status: 'EXECUTED', via: 'Meta+v 后原 id/item id 恢复、版本更新、外线恢复，服务端 consumed' };

  // SQLite has committed before the browser finishes publishing the new
  // canvas and accepts another clipboard event.
  await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
  await paste();
  await expect.poll(async () => (await read()).cards.length).toBe(3);
  const copied = await read();
  const extra = copied.cards.filter(card => card.id !== 'a' && card.id !== 'b');
  expect(extra).toHaveLength(1);
  expect(copied.connectors!.map(line => line.id)).toEqual(['line']);
  const identity = await page.request.get(
    `${workspace.origin}/api/mapping/projects/${projectId}/cards/${extra[0]!.id}/identity`);
  expect(await identity.json()).toMatchObject({ availability: 'available' });
  checks.secondPaste = { status: 'EXECUTED', via: '第二次 Meta+v 生成新身份副本且不复制外线' };

  // AC3 + AC5：撤销首次粘贴回到可首次搬动，撤销剪切回到原件，重做重新消费。
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.length).toBe(2);
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.map(card => card.id)).toEqual(['b']);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'eligible', revision: 2 });
  await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
  await paste();
  await expect.poll(async () => (await read()).cards.length).toBe(2);
  expect((await read()).cards.some(card => card.id === 'a')).toBe(true);
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.map(card => card.id)).toEqual(['b']);
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.map(card => card.id).sort()).toEqual(['a', 'b']);
  expect((await read()).connectors!.map(line => line.id)).toEqual(['line']);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'cut-undone' });
  checks.undoCut = { status: 'EXECUTED', via: '撤销首次粘贴→eligible 且重试恢复原身份；撤销剪切→原件与外线回来且 cut-undone' };

  // 重做按撤销的逆序回放：先剪切、再首次搬动；资格随对象一起回到 eligible→consumed。
  await travel('重做');
  await expect.poll(async () => (await read()).cards.length).toBe(1);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'eligible' });
  await travel('重做');
  await expect.poll(async () => (await read()).cards.length).toBe(2);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'consumed' });
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.length).toBe(1);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'eligible' });
  await travel('重做');
  await expect.poll(async () => (await read()).cards.length).toBe(2);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'consumed' });
  checks.redo = { status: 'EXECUTED', via: '重做按逆序恢复剪切(eligible)→首次搬动(consumed)，再撤销/重做仍同步' };

  // 菜单入口的可访问性：首项自动聚焦、Tab/Shift+Tab 在菜单项间移动、Esc 关闭并归还焦点、IME 组合期间的 Esc 不误关。
  const copyTrigger = page.getByRole('button', { name: '复制', exact: true });
  const copyMenu = page.getByRole('menu', { name: '复制操作' });
  await page.getByRole('button', { name: '甲', exact: true }).click();
  await copyTrigger.click();
  await expect(copyMenu).toBeVisible();
  const menuItems = copyMenu.getByRole('menuitem');
  await expect(menuItems.first()).toBeFocused();
  // Tab 不被菜单拦截，应落到下一项；Shift+Tab 回到首项。选中对象后菜单至少有剪切/复制/粘贴多项。
  expect(await menuItems.count()).toBeGreaterThan(1);
  await page.keyboard.press('Tab');
  await expect(menuItems.nth(1)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(menuItems.first()).toBeFocused();
  // 对照：不带组合状态的合成 Esc 确实能到达处理器并关闭菜单，排除「事件没派发到」的假阳性。
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await expect(copyMenu).toBeHidden();
  await copyTrigger.click();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })));
  await expect(copyMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(copyMenu).toBeHidden();
  await expect(copyTrigger).toBeFocused();
  checks.menuKeyboard = { status: 'EXECUTED', via: '真实键盘 Esc 关闭并归还焦点，菜单首项自动聚焦；Tab/Shift+Tab 在菜单项间前后移动；合成 Esc 对照确认事件可达处理器' };
  checks.menuImeGuard = { status: 'NOT_RUN', via: '只有合成 KeyboardEvent(isComposing) 的守卫断言；Playwright 只能派发 CDP/DOM 合成事件，真实 OS 输入法组合需系统 IME 参与，headless 与 headed 均无法在自动化内构造，按规格不计 PASS' };

  // AC4：替换剪贴板不复活原件，撤销剪切仍可用。
  await page.getByRole('button', { name: '乙', exact: true }).click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  const cutB = () => page.getByRole('menuitem', { name: '剪切到剪贴板' }).click();
  const menuRaw = native ? await native.write(await read(), 'b', 'cut', cutB) : undefined;
  if (!native) await cutB();
  await expect.poll(async () => (await read()).cards.some(card => card.id === 'b')).toBe(false);
  if (menuRaw) expect((await cutState(JSON.parse(menuRaw).cut.cutId)).body).toMatchObject({ state: 'eligible', revision: 0 });
  await expect(page.getByRole('button', { name: '乙', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '甲', exact: true }).click();
  const copyA = () => page.locator('.canvas').press('Meta+c');
  if (native) await native.write(await read(), 'a', 'copy', copyA);
  else await copyA();
  await expect.poll(async () => (await read()).cards.some(card => card.id === 'b')).toBe(false);
  // 替换后粘贴必须走普通副本路径，不能把乙的原件复活成新副本。
  await paste();
  await expect.poll(async () => (await read()).cards.some(card => card.id === 'b')).toBe(false);
  await travel('撤销');
  await travel('撤销');
  await expect.poll(async () => (await read()).cards.some(card => card.id === 'b')).toBe(true);
  checks.menu = { status: 'EXECUTED', via: '菜单「剪切到剪贴板」走同一 canvas.cut 命令' };
  checks.replaceClipboard = { status: 'EXECUTED', via: '剪切乙后复制甲并 Meta+v：乙不复活，副本可撤销，源历史撤销仍恢复乙' };

  await workspace.restart();
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const reopened = await read();
  expect(reopened.cards.map(card => card.id).sort()).toEqual(['a', 'b']);
  expect((await cutState(envelope.cut.cutId)).body).toMatchObject({ state: 'consumed' });
  checks.reopen = { status: 'EXECUTED', via: 'workspace.restart() + reload 后对象、连线与资格一致' };

  // ac 只登记本次 run 真正跑过、且能覆盖该条款的检查：AC1 的写失败分支是系统剪贴板条款，
  // headless 没有系统剪贴板（clipboardDenied 在那里只是浏览器侧回归），headed 又不可达，故两处都不登记。
  const ac: Record<string, string[]> = {
    AC1: ['remove', ...(system ? ['writeBeforeRemove'] : [])],
    AC2: ['firstMove'],
    AC3: ['firstMove', 'secondPaste', 'undoCut', 'redo'],
    AC4: ['replaceClipboard', 'menu'],
    AC5: [...(system ? ['systemClipboard'] : []), 'reopen', 'redo'],
  };
  expect(Object.values(ac).flat().every(id => checks[id]?.status === 'EXECUTED')).toBe(true);
  const receipt = { issue: 33, scope: system ? 'system-clipboard' : 'page-clipboard-only',
    run: system ? 'headed' : 'headless', at: new Date().toISOString(),
    ac,
    checks,
    unverified: [
      '写入期间源版本变化的浏览器侧失败时序未单独构造（后端真实 SQLite 的 VERSION_CONFLICT 已覆盖）',
      'AC1 系统写失败未构造。headless 的权限拒绝只覆盖内存剪贴板，不计入 AC1',
      '真实 OS IME 组合输入未构造：自动化只能派发 CDP/DOM 合成事件，守卫证据已与真实键盘证据分开记录',
      '辅助技术（屏幕阅读器/语音控制）未接入：菜单与画布的可访问性只有键盘、焦点与角色断言，无真实 AT 证据',
      '丢 ACK 用 route.fetch + 503 构造（服务端已提交、客户端响应失败）；真实网络分区与进程被杀未构造',
      '40/41 步裁剪由后端真实 SQLite 用例覆盖，浏览器未重复',
    ],
    sources: system ? { verifiedNativeClipboard: relative(repo, payloadPath) } : { browserClipboard: artifactRef(payloadFile) },
    linkedReceipts: { outerChanged: artifactRef('outer-end-changed.json'),
      outerFrameChanged: artifactRef('outer-frame-changed.json'),
      outerGroupChanged: artifactRef('outer-group-changed.json') } };
  return () => {
    writeFileSync(flowArtifact(system ? evidenceName : 'headless-paths.json'), JSON.stringify(receipt, null, 2));
    const stateFile = flowArtifact(system ? 'headed-state.json' : 'headless-state.json');
    writeFileSync(stateFile, JSON.stringify(reopened, null, 2));
    expect(readFileSync(stateFile, 'utf8')).toContain('"cards"');
  };
}

test.describe('页面剪贴板剪切状态机', () => {
  test.skip(systemClipboard, 'headed 项目由系统剪贴板用例覆盖完整流程');
  test('菜单与真实键盘剪切、首次搬动、副本、撤销、重开', async ({ page, workspace }) => {
    test.setTimeout(240000);
    await workspace.open(page);
    await expect(page.getByRole('button', { name: '复制', exact: true })).toBeVisible();
    (await runCutFlow(page, workspace))();
  });
});

test.describe('AC5 系统剪贴板剪切验收', () => {
  test.skip(!systemClipboard, '系统剪贴板专项的运行参数见 frontend/playwright.config.ts');
  test('真实系统剪贴板剪切、首次搬动、副本、撤销与重开', async ({ page, workspace }) => {
    test.setTimeout(240000);
    await workspace.open(page);
    (await withNativeCanvasClipboard(page, workspace.origin, guard => runCutFlow(page, workspace, guard)))();
  });
});

test.describe('跨项目剪切包边界', () => {
  test.skip(systemClipboard, '系统剪贴板验收只跑主流程');
  test('源剪切记录不可用时，异项目粘贴仍按冻结快照写入目标并使用独立身份', async ({ page, workspace }) => {
    test.setTimeout(180000);
    await workspace.open(page);
    const sourceId = (await workspace.state()).project.id;
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: sourceId, type: 'thought.create',
      expected: null, payload: { id: 'moved', title: '待搬动', text: '正文', x: 160, y: 200 } });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: '待搬动', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
    // 保留同一份 schema 合法信封，只把 cutId 换成来源项目没有提交过的编号：
    // AC1／AC3 要求目标动作与源项目状态独立，源记录缺失或无权访问不得阻止目标粘贴。
    const envelope = await page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
      return JSON.parse(await (await item!.getType('web application/x-forkwise-canvas')).text());
    });
    envelope.cut = { ...envelope.cut, cutId: crypto.randomUUID() };
    await page.evaluate(async value => {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob(['待搬动'], { type: 'text/plain' }),
        'web application/x-forkwise-canvas': new Blob([JSON.stringify(value)], { type: 'web application/x-forkwise-canvas' }),
      })]);
    }, envelope);
    const listProjects = async () => (await page.request.get(`${workspace.origin}/api/mapping/projects`)).json() as Promise<{ id: string }[]>;
    const before = await listProjects();
    await createTestProject(page);
    await expect.poll(async () => (await listProjects()).length).toBe(before.length + 1);
    const targetId = (await listProjects()).find(project => !before.some(previous => previous.id === project.id))!.id;
    await expect(page.locator(`[role="tab"][data-project-id="${targetId}"]`)).toHaveAttribute('aria-selected', 'true');
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.move(pane.x + 420, pane.y + 300);
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
    await page.locator('.canvas').press('Meta+v');
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await expect.poll(async () => (await (await page.request.get(`${workspace.origin}/api/mapping/projects/${targetId}`)).json()).cards.length).toBe(1);
    const target = await (await page.request.get(`${workspace.origin}/api/mapping/projects/${targetId}`)).json();
    expect(target.cards[0].id).not.toBe('moved');
    expect(target.cards[0].title).toBe('待搬动');
    expect(target.connectors ?? []).toHaveLength(0);
  });
});

test.describe('外端在剪切后被修改', () => {
  test.skip(systemClipboard, '这三个剪切回归只使用默认浏览器内存剪贴板');

  async function expectRejectedPaste(page: Page, cutId: string) {
    const [response] = await Promise.all([
      page.waitForResponse(response => {
        if (!response.url().endsWith('/api/mapping/execute')) return false;
        const command = response.request().postDataJSON();
        return command?.type === 'canvas.paste-cut' && command.payload.cutId === cutId;
      }, { timeout: 20000 }),
      page.locator('.canvas').press('Meta+v'),
    ]);
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'CUT_OUTER_CHANGED' });
    await expect(page.getByRole('alert')).toContainText('剪切后外部连线端点已变化');
  }

  test('首次粘贴前外端被移动时经真实入口拒绝，画布与剪切资格不变', async ({ page, workspace }) => {
    test.setTimeout(180000);
    const checks: Record<string, { status: CheckStatus; via: string }> = {};
    mkdirSync(artifacts, { recursive: true });
    await workspace.open(page);
    const projectId = (await workspace.state()).project.id;
    const execute = (type: string, payload: unknown, expected: unknown = null) =>
      workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type, expected, payload });
    await execute('thought.create', { id: 'a', title: '甲', text: '甲的正文', x: 120, y: 160 });
    await execute('thought.create', { id: 'b', title: '乙', text: '乙的正文', x: 620, y: 160 });
    const seeded = await workspace.state();
    const a = seeded.cards.find(card => card.id === 'a')!;
    await execute('connector.create', { id: 'line', start: { kind: 'bound', itemId: a.item.id, side: 'right' },
      end: { kind: 'bound', itemId: seeded.cards.find(card => card.id === 'b')!.item.id, side: 'left' }, path: 'straight' });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: '甲', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.id)).toEqual(['b']);
    const envelope = JSON.parse(await page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
      return item ? await (await item.getType('web application/x-forkwise-canvas')).text() : '';
    }));
    await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
    const cutUrl = `${workspace.origin}/api/mapping/projects/${projectId}/cuts/${envelope.cut.cutId}`;
    // 外端在剪切之后被移动：首次粘贴必须经真实 UI 拒绝，而不是按当前几何静默恢复连线。
    const moved = (await workspace.state()).cards.find(card => card.id === 'b')!;
    await execute('card.edit', { id: 'b', text: '乙的新正文，长度明显增加以触发增高', x: 640, y: 480 },
      { body: moved.body.versionId, pose: moved.item.versionId });
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
    await expectRejectedPaste(page, envelope.cut.cutId);
    const after = await workspace.state();
    expect(after.cards.map(card => card.id)).toEqual(['b']);
    expect(after.connectors ?? []).toEqual([]);
    expect(await (await page.request.get(cutUrl)).json()).toMatchObject({ state: 'eligible', revision: 0 });
    checks.outerChanged = { status: 'EXECUTED', via: '真实 UI：Meta+x → card.edit 移动外端 → Meta+v 被 CUT_OUTER_CHANGED 拒绝；alert 文案、画布对象/连线、cut 资格均核验' };

    // AC5：服务重开后拒绝结论与在途资格仍成立，不因重启倒灌成可粘贴。
    await workspace.restart();
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    const reopened = await workspace.state();
    expect(reopened.cards.map(card => card.id)).toEqual(['b']);
    expect(reopened.connectors ?? []).toEqual([]);
    expect(await (await page.request.get(cutUrl)).json()).toMatchObject({ state: 'eligible', revision: 0 });
    checks.outerChangedReopen = { status: 'EXECUTED', via: 'workspace.restart() + reload 后对象、连线与 eligible/revision 0 一致，拒绝结论跨重启保持' };

    // 每阶段一份汇总：本用例只读页面剪贴板，所以 scope 固定 page-clipboard-only，不随 run 环境改名。
    writeStageReceipt('outer-end-changed.json', 'page-clipboard-only', checks,
      { AC5: ['outerChanged', 'outerChangedReopen'] },
      ['OS 层系统剪贴板写入失败与真实 OS IME 组合输入未构造，见主回执 unverified'],
      { sources: { cutId: envelope.cut.cutId } });
  });

  test('外端是分区时改名后首次粘贴经真实入口拒绝', async ({ page, workspace }) => {
    test.setTimeout(180000);
    await workspace.open(page);
    const projectId = (await workspace.state()).project.id;
    const execute = (type: string, payload: unknown, expected: unknown = null) =>
      workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type, expected, payload });
    await execute('frame.create', { id: 'frame', itemIds: [], pose: { x: 0, y: 0, width: 300, height: 200 } },
      { frame: null, groups: {}, containment: {}, poses: {} });
    // 卡片放在分区外，避免被自动归属成成员；分区本身作为连线外端。
    await execute('thought.create', { id: 'a', title: '甲', text: '甲的正文', x: 900, y: 700 });
    const card = (await workspace.state()).cards.find(value => value.id === 'a')!;
    await execute('connector.create', { id: 'line', start: { kind: 'bound', itemId: card.item.id, side: 'right' },
      end: { kind: 'bound', targetKind: 'frame', itemId: 'frame', side: 'left' }, path: 'straight' });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: '甲', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
    const envelope = JSON.parse(await page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
      return item ? await (await item.getType('web application/x-forkwise-canvas')).text() : '';
    }));
    await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
    const cutUrl = `${workspace.origin}/api/mapping/projects/${projectId}/cuts/${envelope.cut.cutId}`;
    const frame = (await workspace.state()).frames!.find(value => value.id === 'frame')!;
    await execute('frame.edit', { id: 'frame', name: '改过名', background: null }, frame.versionId);
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
    await expectRejectedPaste(page, envelope.cut.cutId);
    const after = await workspace.state();
    expect(after.cards).toEqual([]);
    expect(after.connectors ?? []).toEqual([]);
    // 分区改名换了版本，外端指纹必须随之变化；拒绝后画布与资格都不动。
    expect(after.frames!.find(value => value.id === 'frame')!.versionId).not.toBe(frame.versionId);
    expect(await (await page.request.get(cutUrl)).json()).toMatchObject({ state: 'eligible', revision: 0 });
    writeStageReceipt('outer-frame-changed.json', 'page-clipboard-only',
      { outerFrameChanged: { status: 'EXECUTED', via: '真实 UI：Meta+x → frame.edit 改名 → Meta+v 被 CUT_OUTER_CHANGED 拒绝；alert 文案、画布、分区版本与 cut 资格均核验' } },
      { AC5: ['outerFrameChanged'] },
      ['OS 层系统剪贴板写入失败与真实 OS IME 组合输入未构造，见主回执 unverified']);
  });

  test('外端是组合时成员移动后首次粘贴经真实入口拒绝', async ({ page, workspace }) => {
    test.setTimeout(180000);
    await workspace.open(page);
    const projectId = (await workspace.state()).project.id;
    const execute = (type: string, payload: unknown, expected: unknown = null) =>
      workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type, expected, payload });
    for (const [id, x] of [['a', 120], ['b', 620], ['c', 920]] as const)
      await execute('thought.create', { id, title: id === 'a' ? '甲' : `成员${id}`, text: `${id} 的正文`, x, y: 160 });
    const seeded = await workspace.state();
    const [a, b, c] = ['a', 'b', 'c'].map(id => seeded.cards.find(card => card.id === id)!);
    // 组合轮廓由成员 pose 派生：移动成员改指纹，而组合自身 versionId 不变。
    await execute('group.create', { id: 'g', itemIds: [b!.item.id, c!.item.id] },
      { groups: { g: null }, containment: { [b!.item.id]: null, [c!.item.id]: null } });
    const group = (await workspace.state()).groups!.find(value => value.id === 'g')!;
    await execute('connector.create', { id: 'line', start: { kind: 'bound', itemId: a!.item.id, side: 'right' },
      end: { kind: 'bound', targetKind: 'group', itemId: group.itemId, side: 'left' }, path: 'straight' });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: '甲', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.id).sort()).toEqual(['b', 'c']);
    const envelope = JSON.parse(await page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
      return item ? await (await item.getType('web application/x-forkwise-canvas')).text() : '';
    }));
    await expect(page.getByRole('button', { name: '甲', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
    const cutUrl = `${workspace.origin}/api/mapping/projects/${projectId}/cuts/${envelope.cut.cutId}`;
    const moved = (await workspace.state()).cards.find(card => card.id === 'b')!;
    await execute('card.edit', { id: 'b', text: '成员 b 的新正文，长度明显增加以触发增高', x: 660, y: 520 },
      { body: moved.body.versionId, pose: moved.item.versionId });
    await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
    await expectRejectedPaste(page, envelope.cut.cutId);
    const after = await workspace.state();
    expect(after.cards.map(card => card.id).sort()).toEqual(['b', 'c']);
    expect(after.connectors ?? []).toEqual([]);
    expect(await (await page.request.get(cutUrl)).json()).toMatchObject({ state: 'eligible', revision: 0 });
    writeStageReceipt('outer-group-changed.json', 'page-clipboard-only',
      { outerGroupChanged: { status: 'EXECUTED', via: '真实 UI：Meta+x → card.edit 移动组合成员 → Meta+v 被 CUT_OUTER_CHANGED 拒绝；alert 文案、画布与 cut 资格均核验' } },
      { AC5: ['outerGroupChanged'] },
      ['OS 层系统剪贴板写入失败与真实 OS IME 组合输入未构造，见主回执 unverified']);
  });
});

test.describe('剪切 ACK 丢失后的 journal 重放', () => {
  test.skip(systemClipboard, '系统剪贴板验收只跑主流程');
  test('丢 ACK 后重开按原请求重放剪切，不重复删除也不降级剪贴板', async ({ page, workspace }) => {
    test.setTimeout(180000);
    await workspace.open(page);
    await expect(page.getByRole('button', { name: '复制', exact: true })).toBeVisible();
    const projectId = (await workspace.state()).project.id;
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'thought.create',
      expected: null, payload: { id: 'replay', title: '待重放', text: '正文', x: 160, y: 200 } });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    let dropped = true;
    await page.route('**/api/mapping/execute', async route => {
      if (dropped && route.request().postDataJSON().type === 'canvas.cut') {
        // 请求真正到达服务端并提交，再把响应换成失败：构造「服务端已执行、客户端丢 ACK」。
        await route.fetch();
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'ACK lost' }) });
      } else await route.continue();
    });
    await page.getByRole('button', { name: '待重放', exact: true }).click();
    await page.locator('.canvas').press('Meta+x');
    await expect(page.getByRole('alert')).toBeVisible();
    // 服务端已提交：原件已移除、剪切记录已建立；客户端因丢 ACK 保留原 commandId 的 journal。
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.id)).toEqual([]);
    const raw = await page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find(value => value.types.includes('web application/x-forkwise-canvas'));
      return item ? await (await item.getType('web application/x-forkwise-canvas')).text() : '';
    });
    const envelope = JSON.parse(raw);
    expect(envelope.cut).toMatchObject({ sourceProjectId: projectId });
    expect(await page.evaluate(() => localStorage.getItem('forkwise.cut-pending.v1'))).toContain(envelope.cut.cutId);
    dropped = false;
    await page.unroute('**/api/mapping/execute');
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    // 重放同一 commandId：后端 receipt 幂等，不重复删除、不重复推进资格、不重复写历史。
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.id)).toEqual([]);
    const cut = await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/cuts/${envelope.cut.cutId}`);
    expect(await cut.json()).toMatchObject({ state: 'eligible', revision: 0 });
    const history = await (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`)).json();
    expect(history.undo.filter((action: { label: string }) => action.label === 'canvas.cut')).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem('forkwise.cut-pending.v1'))).toBeNull();
  });
});
