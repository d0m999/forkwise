import { clickBlockHandle } from './block-handle-fixture';
import { test, expect, place, type Workspace } from './writing-board-fixture';
import type { Page } from '@playwright/test';
import type { Block } from '../../backend/src/mapping/contracts';
import { preserveClipboard } from './clipboard-fixture';

test.use({ actionTimeout: 6000 });

test('未输入的空正文也能粘贴同项目未知原件，不误判临时行内身份为外部修改', async ({
  page,
  workspace,
}, info) => {
  await place(page, '原件卡', 80, 120);
  await place(page, '空白目标', 420, 120);
  const state = await workspace.state(),
    source = state.cards.find((c) => c.title === '原件卡')!,
    target = state.cards.find((c) => c.title === '空白目标')!;
  const raw = {
    id: 'raw',
    type: 'listItem',
    listType: 'bullet',
    text: '旧列表原件',
    parentId: 'vendor-owner',
  };
  await workspace.installOriginalBody(source.id, [raw]);
  await workspace.open(page);
  const sourceNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByRole('button', { name: '原件卡', exact: true }) });
  const targetNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByRole('button', { name: '空白目标', exact: true }) });
  await sourceNode.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('button', { name: '与画布并排', exact: true }).click();
  const guard = await preserveClipboard(page, info, '旧列表原件');
  try {
    await page.getByRole('button', { name: '选择块：旧列表原件', exact: true }).click();
    await page.getByRole('menuitem', { name: '复制所选块', exact: true }).click();
    await guard.wrote('旧列表原件');
    await targetNode.getByRole('button', { name: '编辑正文', exact: true }).click();
    await page.getByRole('textbox', { name: '卡片正文', exact: true }).click();
    await page.keyboard.press('Meta+v');
    await expect
      .poll(
        async () =>
          (await workspace.state()).cards.find((c) => c.id === target.id)!.body.blocks.length,
      )
      .toBe(2);
    const saved = (await workspace.state()).cards.find((c) => c.id === target.id)!.body.blocks;
    expect({ ...saved[1], id: 'raw' }).toEqual(raw);
  } finally {
    await guard.restore();
  }
});
async function body(page: Page, workspace: Workspace, blocks: Block[]) {
  await place(page, '边界正文');
  const state = await workspace.state(),
    card = state.cards[0]!;
  await workspace.execute(page, {
    commandId: crypto.randomUUID(),
    projectId: state.project.id,
    type: 'body.edit',
    expected: card.body.versionId,
    payload: { id: card.id, blocks },
  });
  await workspace.open(page);
  await page.getByRole('button', { name: '边界正文', exact: true }).click();
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  return page.getByRole('textbox', { name: '卡片正文', exact: true });
}
const list: Block[] = [
  { id: 'p', inlineId: 'ip', type: 'listItem', listType: 'bullet', text: '父' },
  {
    id: 'c',
    inlineId: 'ic',
    type: 'listItem',
    listType: 'bullet',
    text: '子',
    parentId: 'p',
  },
  {
    id: 'q',
    inlineId: 'iq',
    type: 'listItem',
    listType: 'bullet',
    text: '目标父项',
  },
  { id: 'z', inlineId: 'iz', type: 'text', text: '尾段' },
];

test('合成组合输入期间块柄不启动拖动或结构历史', async ({ page, workspace }) => {
  const editor = await body(page, workspace, list),
    before = await workspace.state();
  await editor.dispatchEvent('compositionstart');
  const h = await page.getByRole('button', { name: '选择块：父', exact: true }).boundingBox();
  const z = await editor.locator('[data-block-id="z"]').boundingBox();
  await page.mouse.move(h!.x + 10, h!.y + 10);
  await page.mouse.down();
  await page.mouse.move(z!.x + 3, z!.y + z!.height - 2);
  await expect(editor.locator('[data-block-dragging="true"]')).toHaveCount(0);
  await page.mouse.up();
  await editor.dispatchEvent('compositionend');
  expect(await workspace.state()).toEqual(before);
});

test('文字操作取消旧块区，Shift柄从新锚点开始；多块不偷偷转换单块', async ({
  page,
  workspace,
}) => {
  const editor = await body(page, workspace, [
    { id: 'a', type: 'text', text: '甲' },
    { id: 'b', type: 'text', text: '乙' },
    { id: 'c', type: 'text', text: '丙' },
  ]);
  await clickBlockHandle(page.getByRole('button', { name: '选择块：甲', exact: true }));
  const nextParagraph = editor.locator('[data-block-id="b"]');
  const bounds = (await nextParagraph.boundingBox())!;
  await nextParagraph.click({ position: { x: bounds.width - 8, y: bounds.height / 2 } });
  await clickBlockHandle(page.getByRole('button', { name: '选择块：丙', exact: true }), true);
  await expect(page.getByText('已选择 1 个块', { exact: true })).toBeVisible();
  await clickBlockHandle(page.getByRole('button', { name: '选择块：乙', exact: true }), true);
  await expect(page.getByText('已选择 2 个块', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: '转为一级标题', exact: true }),
  ).toBeDisabled();
});

test('列表落点明示目标父项和层级；禁入自身后代，拖出正文与中断不写历史', async ({
  page,
  workspace,
}) => {
  const editor = await body(page, workspace, list);
  const handle = page.getByRole('button', { name: '选择块：父', exact: true });
  async function start() {
    const h = await handle.boundingBox();
    await page.mouse.move(h!.x + 10, h!.y + 10);
    await page.mouse.down();
  }
  const q = await editor.locator('[data-block-id="q"]').boundingBox();
  await start();
  await page.mouse.move(q!.x + 30, q!.y + q!.height - 2);
  await expect(page.getByLabel('块落点', { exact: true })).toContainText(
    '第 2 层 · 父项：目标父项',
  );
  await page.mouse.up();
  await expect
    .poll(async () =>
      (await workspace.state()).cards[0]!.body.blocks.map((b) => [b.id, b.parentId ?? null]),
    )
    .toEqual([
      ['q', null],
      ['p', 'q'],
      ['c', 'p'],
      ['z', null],
    ]);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks).toEqual(list);
  await expect(editor).toHaveAttribute('aria-readonly', 'false');
  await expect(editor.locator('[data-block-id="c"]')).toBeVisible();
  const before = await workspace.state();
  const c = await editor.locator('[data-block-id="c"]').boundingBox();
  await start();
  await page.mouse.move(c!.x + 28, c!.y + c!.height - 2);
  await expect(page.getByLabel('块落点', { exact: true })).toHaveCount(0);
  await page.mouse.up();
  expect(await workspace.state()).toEqual(before);
  for (const interruption of ['outside', 'pointercancel', 'blur']) {
    await start();
    await page.mouse.move(q!.x + 3, q!.y + q!.height - 2);
    if (interruption === 'outside') await page.mouse.move(100, 100);
    else if (interruption === 'pointercancel')
      await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel')));
    else await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    await expect(editor.locator('[data-block-dragging="true"]')).toHaveCount(0);
    expect(await workspace.state()).toEqual(before);
  }
});

test('长正文底部边缘持续自动滚动，取消保留同一版本', async ({ page, workspace }) => {
  const blocks: Block[] = Array.from({ length: 90 }, (_, i) => ({
    id: `p${i}`,
    type: 'text',
    text: `段落 ${i}`,
  }));
  const editor = await body(page, workspace, blocks),
    before = await workspace.state();
  const h = await page
    .getByRole('button', { name: '选择块：段落 0', exact: true })
    .boundingBox();
  const scroll = page.locator('.board-scroll'),
    clip = await scroll.boundingBox(),
    area = await editor.boundingBox();
  await page.mouse.move(h!.x + 10, h!.y + 10);
  await page.mouse.down();
  await page.mouse.move(area!.x + 3, clip!.y + clip!.height - 12);
  await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
  await page.mouse.move(100, 100);
  await page.mouse.up();
  expect(await workspace.state()).toEqual(before);
});

test('剪切等待外部写入时正文已改或编辑区关闭，晚到成功不删除新内容', async ({
  page,
  workspace,
}) => {
  const editor = await body(page, workspace, [
    { id: 'p', inlineId: 'ip', type: 'text', text: '原文' },
  ]);
  await page.evaluate(() =>
    Object.defineProperty(navigator.clipboard, 'write', {
      configurable: true,
      value: () =>
        new Promise<void>((resolve) => {
          (window as any).resolveClipboard = resolve;
        }),
    }),
  );
  await clickBlockHandle(page.getByRole('button', { name: '选择块：原文', exact: true }));
  await page.getByRole('menuitem', { name: '剪切所选块', exact: true }).click();
  await editor.fill('原文已继续输入');
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text)
    .toBe('原文已继续输入');
  const before = await workspace.state();
  await page.evaluate(() => (window as any).resolveClipboard());
  await expect(page.getByRole('alert')).toContainText('已复制但未剪切');
  expect(await workspace.state()).toEqual(before);
  await clickBlockHandle(page.getByRole('button', { name: '选择块：原文已继续输入', exact: true }));
  await page.getByRole('menuitem', { name: '剪切所选块', exact: true }).click();
  await page.getByRole('button', { name: '关闭正文', exact: true }).click();
  await page.evaluate(() => (window as any).resolveClipboard());
  expect(await workspace.state()).toEqual(before);
});

test('真实剪贴板将未知JSON与资源引用粘到同项目另一正文，原件仍完整', async ({
  page,
  workspace,
}, info) => {
  await place(page, '原件卡', 80, 120);
  await place(page, '目标卡', 420, 120);
  let state = await workspace.state();
  const source = state.cards.find((c) => c.title === '原件卡')!,
    target = state.cards.find((c) => c.title === '目标卡')!;
  const originals: Block[] = [
    {
      id: 'raw',
      type: 'vendor',
      parentId: 'vendor-owner',
      original: { text: '原文', nested: [null, true] },
    },
    { id: 'asset', type: 'image', assetId: 'saved-image', caption: '图注' },
  ];
  await workspace.installOriginalBody(source.id, originals);
  await workspace.open(page);
  const targetNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByRole('button', { name: '目标卡', exact: true }) });
  const sourceNode = page
    .locator('.react-flow__node')
    .filter({ has: page.getByRole('button', { name: '原件卡', exact: true }) });
  await targetNode.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('button', { name: '与画布并排', exact: true }).click();
  await page.getByRole('textbox', { name: '卡片正文', exact: true }).fill('目标文字');
  await expect
    .poll(
      async () =>
        (await workspace.state()).cards.find((c) => c.id === target.id)!.body.blocks[0]!.text,
    )
    .toBe('目标文字');
  await sourceNode.getByRole('button', { name: '编辑正文', exact: true }).click();
  await expect(page.getByLabel('只读正文原件')).toBeVisible();
  const guard = await preserveClipboard(page, info, '[vendor]\n[image]');
  try {
    await page.getByRole('button', { name: '选择块：vendor', exact: true }).click();
    await page
      .getByRole('button', { name: '选择块：image', exact: true })
      .click({ modifiers: ['Shift'] });
    await page.getByRole('menuitem', { name: '复制所选块', exact: true }).click();
    await guard.wrote('[vendor]\n[image]');
    await targetNode.getByRole('button', { name: '编辑正文', exact: true }).click();
    const editor = page.getByRole('textbox', { name: '卡片正文', exact: true });
    await editor.click();
    await page.keyboard.press('Meta+End');
    await page.keyboard.press('Meta+v');
    await expect
      .poll(
        async () =>
          (await workspace.state()).cards.find((c) => c.id === target.id)!.body.blocks.length,
      )
      .toBe(3);
    state = await workspace.state();
    const copied = state.cards.find((c) => c.id === target.id)!.body.blocks;
    expect({ ...copied[1], id: 'raw' }).toEqual(originals[0]);
    expect({ ...copied[2], id: 'asset' }).toEqual(originals[1]);
    expect(state.cards.find((c) => c.id === source.id)!.body.blocks).toEqual(originals);
    await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(state.project.revision));
    const snapshot = await page.locator('.workspace').getAttribute('data-snapshot');
    // The browser view and Agent expansion read the same committed revision.
    const map = await workspace.agentBody(state.project.id, target.id, snapshot!);
    expect(map.body.blocks).toEqual(copied);
    expect(map.revision).toBe(state.project.revision);
  } finally {
    await guard.restore();
  }
});

test('R1-S01 普通段落粘贴到嵌套列表后保持顶层与格式，一次撤销恢复原层级', async ({
  page,
  workspace,
}, info) => {
  const originals: Block[] = [
    {
      id: 'source',
      inlineId: 'is',
      type: 'text',
      text: '带格式原段',
      marks: [{ type: 'bold', start: 0, end: 3 }],
    },
    { id: 'a', inlineId: 'ia', type: 'listItem', listType: 'bullet', text: '外层列表' },
    {
      id: 'b',
      inlineId: 'ib',
      type: 'listItem',
      listType: 'bullet',
      text: '粘贴目标',
      parentId: 'a',
    },
    {
      id: 'c',
      inlineId: 'ic',
      type: 'listItem',
      listType: 'todo',
      checked: true,
      text: '后续同级项',
      parentId: 'a',
    },
    { id: 'tail', inlineId: 'it', type: 'text', text: '列表后原段' },
  ];
  const editor = await body(page, workspace, originals);
  const before = await workspace.state();
  const guard = await preserveClipboard(page, info, '带格式原段');
  try {
    await clickBlockHandle(page.getByRole('button', { name: '选择块：带格式原段', exact: true }));
    await page.getByRole('menuitem', { name: '复制所选块', exact: true }).click();
    await guard.wrote('带格式原段');
    expect(await workspace.state()).toEqual(before);
    await editor.locator('[data-block-id="b"]').click();
    await page.keyboard.press('Meta+v');
    await expect
      .poll(async () => (await workspace.state()).cards[0]!.body.blocks.length)
      .toBe(6);
    const pasted = (await workspace.state()).cards[0]!.body.blocks;
    expect(
      pasted.map((b) => [b.id === pasted[4]!.id ? 'copy' : b.id, b.parentId ?? null]),
    ).toEqual([
      ['source', null],
      ['a', null],
      ['b', 'a'],
      ['c', 'a'],
      ['copy', null],
      ['tail', null],
    ]);
    expect(pasted[4]!.id).not.toBe('source');
    expect(pasted[4]!.inlineId).not.toBe('is');
    expect({ ...pasted[4], id: 'source', inlineId: 'is' }).toEqual(originals[0]);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect
      .poll(async () => (await workspace.state()).cards[0]!.body.blocks)
      .toEqual(originals);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect
      .poll(async () => (await workspace.state()).cards[0]!.body.blocks)
      .toEqual(pasted);
    await workspace.restart();
    expect((await workspace.state()).cards[0]!.body.blocks).toEqual(pasted);
  } finally {
    await guard.restore();
  }
});

test('R1-S02 相邻列表同序位拖为子项显示目标层级，一次撤销；原位与Esc不写历史', async ({
  page,
  workspace,
}) => {
  const originals: Block[] = [
    { id: 'a', inlineId: 'ia', type: 'listItem', listType: 'bullet', text: '父项A' },
    { id: 'b', inlineId: 'ib', type: 'listItem', listType: 'bullet', text: '待缩进B' },
  ];
  const editor = await body(page, workspace, originals);
  async function start() {
    const h = await page
      .getByRole('button', { name: '选择块：待缩进B', exact: true })
      .boundingBox();
    await page.mouse.move(h!.x + 10, h!.y + 10);
    await page.mouse.down();
  }
  const target = await editor.locator('[data-block-id="a"]').boundingBox();
  const before = await workspace.state();
  await start();
  await page.mouse.move(target!.x + 30, target!.y + target!.height - 2);
  await expect(page.getByLabel('块落点', { exact: true })).toContainText(
    '第 2 层 · 父项：父项A',
  );
  await page.mouse.up();
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks)
    .toEqual([originals[0], { ...originals[1], parentId: 'a' }]);
  expect((await workspace.state()).project.revision).toBe(before.project.revision + 1);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks)
    .toEqual(originals);
  const restored = await workspace.state();
  await start();
  await page.mouse.move(target!.x + 30, target!.y + target!.height - 2);
  await expect(page.getByLabel('块落点', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await workspace.state()).toEqual(restored);
  const same = await editor.locator('[data-block-id="b"]').boundingBox();
  await start();
  await page.mouse.move(same!.x + 3, same!.y + 2);
  await expect(page.getByLabel('块落点', { exact: true })).toHaveCount(0);
  await page.mouse.up();
  expect(await workspace.state()).toEqual(restored);
});

test('R1-Spec 原件正文Shift选择含折叠后代时明示隐藏数量，副本保原文且单次撤销重开', async ({
  page,
  workspace,
}) => {
  await place(page, '原件隐藏范围');
  const initial = await workspace.state();
  const card = initial.cards[0]!;
  const originals: Block[] = [
    { id: 'p', inlineId: 'ip', type: 'listItem', listType: 'bullet', text: '原件列表父' },
    {
      id: 'c',
      inlineId: 'ic',
      type: 'listItem',
      listType: 'todo',
      checked: true,
      text: '隐藏子项',
      parentId: 'p',
    },
    {
      id: 'raw',
      type: 'vendor',
      original: { text: '未知原文🧠', nested: [null, { keep: true }] },
      assetId: 'saved-resource',
    },
    { id: 'z', inlineId: 'iz', type: 'text', text: '原件尾段' },
  ];
  await workspace.installOriginalBody(card.id, originals);
  await workspace.open(page);
  await page.getByRole('button', { name: '原件隐藏范围', exact: true }).click();
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  const originalBody = page.getByLabel('只读正文原件', { exact: true });
  await expect(originalBody).toBeVisible();
  const before = await workspace.state();
  await originalBody.getByRole('button', { name: '收起：原件列表父', exact: true }).click();
  await expect(
    originalBody.getByRole('button', { name: '选择块：隐藏子项', exact: true }),
  ).toBeHidden();
  await originalBody.getByRole('button', { name: '选择块：原件尾段', exact: true }).click();
  await originalBody
    .getByRole('button', { name: '选择块：原件列表父', exact: true })
    .click({ modifiers: ['Shift'] });
  const menu = page.getByRole('menu', { name: '块原件操作', exact: true });
  await expect(menu).toContainText('已选择 4 个块');
  await expect(menu).toContainText('包含 1 个隐藏块，已临时展开');
  await expect(
    originalBody.getByRole('button', { name: '选择块：隐藏子项', exact: true }),
  ).toBeVisible();
  expect(await workspace.state()).toEqual(before);
  await menu.getByRole('menuitem', { name: '创建副本', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks.length).toBe(8);
  const copied = (await workspace.state()).cards[0]!.body.blocks;
  expect(copied.slice(0, 4)).toEqual(originals);
  expect(new Set(copied.map((b) => b.id)).size).toBe(8);
  expect(copied[5]!.parentId).toBe(copied[4]!.id);
  expect({ ...copied[6], id: 'raw' }).toEqual(originals[2]);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks)
    .toEqual(originals);
  await workspace.restart();
  expect((await workspace.state()).cards[0]!.body.blocks).toEqual(originals);
});

test('R1-Gate 撤销后正文解锁即保留原光标，紧接输入不插到前一条', async ({
  page,
  workspace,
}) => {
  const editor = await body(page, workspace, [
    { id: 'a', inlineId: 'ia', type: 'listItem', listType: 'ordered', text: '一' },
    { id: 'b', inlineId: 'ib', type: 'listItem', listType: 'todo', checked: false, text: '二' },
  ]);
  await editor.locator('[data-block-id="b"]').click();
  await page.getByRole('button', { name: '标为完成', exact: true }).click();
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks[1]!.checked)
    .toBe(true);
  await page.evaluate(() => {
    const editor = document.querySelector('[aria-label="卡片正文"]')!;
    let blocked = false;
    (window as any).__undoUnlockCaret = undefined;
    const observer = new MutationObserver(() => {
      if (editor.getAttribute('aria-readonly') === 'true') blocked = true;
      else if (blocked) {
        const anchor = window.getSelection()?.anchorNode;
        const element =
          anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as Element) : anchor?.parentElement;
        (window as any).__undoUnlockCaret =
          element?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId ?? null;
        observer.disconnect();
      }
    });
    observer.observe(editor, { attributes: true, attributeFilter: ['aria-readonly'] });
  });
  await editor.press('Meta+z');
  await expect.poll(() => page.evaluate(() => (window as any).__undoUnlockCaret)).toBe('b');
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks[1]!.checked)
    .toBe(false);
  await editor.press('End');
  await editor.press('Enter');
  await editor.press('Enter');
  await page.keyboard.insertText('/分隔');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await workspace.state()).cards[0]!.body.blocks.map((b) => b.type))
    .toEqual(['listItem', 'listItem', 'divider', 'text']);
  const saved = (await workspace.state()).cards[0]!.body.blocks;
  expect(saved.slice(0, 2).map((b) => [b.id, b.text])).toEqual([
    ['a', '一'],
    ['b', '二'],
  ]);
});
