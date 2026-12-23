import { appendFileSync } from 'node:fs';
import type { Locator } from '@playwright/test';
import { test, expect } from './writing-board-fixture';
import { installJoint } from './joint-fit';

test.describe.configure({ mode: 'parallel' });
for (const touch of [false, true]) test.describe(touch ? 'mixed-touch-zh' : 'mixed-fine-zh', () => {
  test.use({ hasTouch: touch, codexStreamingFixture: true, viewport: { width: 1440, height: 900 } });
  test('固定导航与对话下切换首卡和有正文附件的第二卡', async ({ page, workspace }) => {
    test.setTimeout(90000);
    page.setDefaultTimeout(5500);
    const out = process.env.LAB_OUT + '/mixed-' + (touch ? 'touch' : 'fine') + '-zh';
    const save = (stage: string, data: unknown) =>
      appendFileSync(out + '.jsonl', JSON.stringify({ stage, data }) + '\n');
    const shot = (stage: string) => page.screenshot({ path: out + '-' + stage + '.png', caret: 'initial' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const activate = (target: Locator) => touch ? target.tap() : target.click();
    const point = (x: number, y: number) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    const saved = () => expect(page.locator('.save-state [role=status]')).toHaveText('已保存到本机');
    const settle = () => page.evaluate(() => new Promise<void>(done => {
      let frame = 0;
      const tick = () => ++frame === 10 ? done() : requestAnimationFrame(tick);
      requestAnimationFrame(tick);
    }));
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (r.url().endsWith('/api/mapping/execute')) save('request', r.postDataJSON());
    });
    await page.context().route('**/*', r => {
      if (new URL(r.request().url()).origin === workspace.origin) return r.continue();
      errors.push('external');
      return r.abort();
    });
    const alpha = '甲卡·研究起点', beta = '乙卡·正文与附件';
    const body = '本段仅作本地排版验证。' + '经营范围与观察期间分别记录，原文和个人判断分开保留。'.repeat(36) + '正文结束。';
    const file = { name: '样本.txt', mimeType: 'text/plain', buffer: Buffer.from('仅用于布局试验。\n') };
    const title = page.locator('textarea.card-title');
    const node = (name: string) => page.locator('.react-flow__node').filter({
      has: page.locator('.title-button').filter({ hasText: name }),
    });
    const record = async (stage: string, selected: string, withBody = false, withFile = false) => {
      await settle();
      const data = await page.evaluate(() => {
        const rect = (e: Element) => e.getBoundingClientRect().toJSON();
        const sample = (e: Element) => {
          const b = e.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          return { box: rect(e), ok: b.width > 0 && b.height > 0 && e.contains(hit),
            blocker: hit?.closest('.project-nav,.canvas-tool-dock,.canvas-quick-tools,.card-actions,.agent-chat')?.className ||
              hit?.getAttribute('class') || hit?.tagName || 'outside' };
        };
        const canvas = document.querySelector('.canvas')!;
        const matrix = new DOMMatrix(getComputedStyle(canvas.querySelector('.react-flow__viewport')!).transform);
        const zoom = matrix.a;
        const cards = [...canvas.querySelectorAll<HTMLElement>('.react-flow__node')].map(n => {
          const card = n.querySelector('.thought-card')!;
          const box = card.getBoundingClientRect();
          const heading = card.querySelector('.title-button')!;
          const attachment = card.querySelector('.card-attachment-name');
          const preview = card.querySelector('.preview');
          const entries = [...canvas.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry=true]')]
            .filter(e => e.dataset.connectorItem === n.dataset.id).map(e => {
              const side = e.dataset.connectorSide;
              const b = e.getBoundingClientRect();
              const x = side === 'left' ? box.left - 10 * zoom : side === 'right' ? box.right + 10 * zoom : box.x + box.width / 2;
              const y = side === 'top' ? box.top - 10 * zoom : side === 'bottom' ? box.bottom + 10 * zoom : box.y + box.height / 2;
              return { side, ...sample(e), error: Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y) };
            });
          return { id: n.dataset.id, name: heading.textContent, selected: n.matches('.selected'),
            node: rect(n), card: rect(card), title: sample(heading), entries,
            handles: [...n.querySelectorAll('.card-resize')].map(sample),
            preview: preview && sample(preview), attachment: attachment && sample(attachment) };
        });
        return { canvas: rect(canvas), flow: { x: matrix.e, y: matrix.f, zoom }, cards,
          nav: rect(document.querySelector('.project-nav')!), pinned: !!document.querySelector('.nav-heading [aria-pressed=true]'),
          chat: rect(document.querySelector('.agent-chat')!), decisions: (window as any).jointLog?.slice(-2) };
      });
      save(stage, data);
      await shot(stage);
      const target = data.cards.find(c => c.name === selected)!;
      expect.soft(data.pinned, stage + ' 导航固定').toBe(true);
      expect.soft(data.cards.filter(c => c.selected).map(c => c.name), stage + ' 选区').toEqual([selected]);
      expect.soft(target.title.ok, stage + ' 标题中心').toBe(true);
      expect.soft(target.node.height, stage + ' 节点卡面高度').toBeCloseTo(target.card.height, 1);
      expect.soft(target.entries.length, stage + ' 入口数量').toBe(4);
      expect.soft(target.entries.filter(e => !e.ok).map(e => e.side), stage + ' 入口遮挡').toEqual([]);
      expect.soft(target.entries.filter(e => e.error >= .5).map(e => e.side), stage + ' 入口几何').toEqual([]);
      if (withBody) expect.soft(target.preview?.ok, stage + ' 正文预览中心').toBe(true);
      if (withFile) expect.soft(target.attachment?.ok, stage + ' 附件中心').toBe(true);
    };
    try {
      for (let i = 0; i < 11; i++) await workspace.execute(page, {
        commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
        payload: { name: 'Research and investments · 研究 ' + i, workspaceDirectory: { mode: 'default' } },
      });
      await page.reload();
      await activate(button('Codex 对话'));
      await activate(button('新建对话'));
      await activate(page.locator('.workspace-brand'));
      await activate(button('保持展开'));
      await page.setViewportSize({ width: 800, height: 481 });
      await expect(page.locator('.chat-divider')).toHaveAttribute('aria-valuemax', '400');
      await page.locator('.chat-divider').press('End');
      await activate(page.locator('.connector-style-summary'));
      await expect(page.locator('.connector-style-summary')).toHaveAttribute('aria-expanded', 'true');
      await settle();
      await installJoint(page, true);
      await settle();
      await activate(page.locator('.workspace-empty button'));
      await point(touch ? 40 : 216, 308);
      await expect(title).toBeFocused();
      await expect.poll(async () => (await workspace.state()).cards[0]?.item.pose.height).toBe(59);
      await page.keyboard.insertText(alpha);
      await page.keyboard.press('Enter');
      await expect(node(alpha)).toHaveCount(1);
      await saved();
      await record('first', alpha);
      await page.setViewportSize({ width: 1440, height: 900 });
      await settle();
      await activate(page.locator('.canvas-tool-dock').getByRole('button', { name: '卡片', exact: true }));
      await expect.poll(() => page.evaluate(() => document.elementFromPoint(550, 440)?.matches('.react-flow__pane'))).toBe(true);
      await point(550, 440);
      await expect(title).toBeFocused();
      await page.keyboard.insertText(beta);
      await page.keyboard.press('Enter');
      await expect(node(beta)).toHaveCount(1);
      await saved();
      await record('second', beta);
      await activate(node(beta).getByRole('button', { name: '编辑正文', exact: true }));
      const editor = page.getByRole('textbox', { name: '卡片正文' });
      await expect(page.locator('.board-title')).toHaveText(beta);
      await activate(editor);
      await page.keyboard.insertText(body);
      await expect.poll(async () => (await workspace.state()).cards.find(c => c.title === beta)?.body.blocks.map(b => b.text).join('')).toBe(body);
      await activate(button('关闭正文'));
      await saved();
      await expect(node(beta).locator('.preview')).toHaveCount(1);
      await record('long-body', beta, true);
      const more = page.locator('.card-actions').getByRole('button', { name: '更多', exact: true });
      const add = page.getByRole('dialog', { name: '更多' }).getByRole('button', { name: '添加附件' });
      await page.evaluate(() => {
        const events: unknown[] = [];
        const controller = new AbortController();
        const describe = (target: EventTarget | null) => target instanceof Element ? {
          tag: target.tagName, class: target.getAttribute('class'),
          label: target.closest('button')?.getAttribute('aria-label'), type: target.getAttribute('type'),
        } : null;
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'keydown']) {
          document.addEventListener(type, event => {
            events.push({ type, trusted: event.isTrusted, target: describe(event.target),
              pointer: event instanceof PointerEvent ? event.pointerType : undefined,
              xy: event instanceof MouseEvent ? [event.clientX, event.clientY] : undefined,
              key: event instanceof KeyboardEvent ? event.key : undefined });
          }, { capture: true, signal: controller.signal });
        }
        (window as any).mixedMenu = (stop: boolean) => {
          if (stop) controller.abort();
          const sample = (selector: string) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return { box: box.toJSON(), hit: describe(hit), ok: el.contains(hit), expanded: el.getAttribute('aria-expanded') };
          };
          return { events: events.splice(0), more: sample('.card-actions [aria-label="更多"]'),
            dialog: sample('.card-popup'), add: sample('.card-popup [aria-label="添加附件"]') };
        };
      });
      const menu = async (stage: string, stop = false) => {
        await settle();
        save(stage, await page.evaluate(done => (window as any).mixedMenu(done), stop));
        await shot(stage);
      };
      await activate(more);
      await menu('more-direct');
      if (touch && !await add.isVisible()) {
        expect.soft(await add.isVisible(), '触控直点更多打开菜单').toBe(true);
        await more.press('Enter');
      }
      await expect(add).toBeVisible();
      await expect(add).toBeEnabled();
      await menu('attachment-menu');
      const [direct, action] = await Promise.allSettled([page.waitForEvent('filechooser'), activate(add)]);
      save('chooser-direct', { input: touch ? 'tap' : 'click', opened: direct.status === 'fulfilled',
        chooserError: direct.status === 'rejected' ? String(direct.reason) : null,
        actionError: action.status === 'rejected' ? String(action.reason) : null });
      await menu('attachment-direct', direct.status === 'fulfilled');
      expect.soft(action.status, '直接操作添加附件').toBe('fulfilled');
      expect.soft(direct.status, '直接打开文件选择器').toBe('fulfilled');
      if (direct.status === 'fulfilled') {
        await direct.value.setFiles(file);
      } else {
        if (!touch) throw direct.reason;
        if (!await add.isVisible()) await more.press('Enter');
        await expect(add).toBeVisible();
        await settle();
        const [fallback] = await Promise.all([page.waitForEvent('filechooser'), add.press('Enter')]);
        await menu('attachment-enter', true);
        await fallback.setFiles(file);
      }
      await expect(node(beta).getByRole('button', { name: '打开 ' + file.name, exact: true })).toBeVisible();
      await saved();
      await record('attached', beta, true, true);
      const before = await workspace.state();
      save('saved', before);
      expect(before.cards).toHaveLength(2);
      expect(before.cards.find(c => c.title === alpha)?.attachments).toBeUndefined();
      const attachments = before.cards.find(c => c.title === beta)!.attachments!.items;
      expect(attachments.map(a => a.name)).toEqual([file.name]);
      await activate(node(alpha).locator('.title-button'));
      await record('switch-first', alpha);
      await activate(node(beta).locator('.title-button'));
      await record('switch-second', beta, true, true);
      for (const [width, height] of [[800, 481], [832, 520], [1440, 900]] as const) {
        await page.setViewportSize({ width, height });
        await record('size-' + width, beta, true, true);
      }
      expect.soft(await workspace.state(), '切卡与尺寸调整不修改内容').toEqual(before);
      await page.reload();
      await expect(page.locator('.thought-card')).toHaveCount(2);
      await expect(node(beta).getByRole('button', { name: '打开 ' + file.name, exact: true })).toBeVisible();
      await saved();
      await settle();
      const after = await workspace.state();
      const response = await page.request.get(workspace.origin + '/api/mapping/projects/' + before.project.id +
        '/assets/' + attachments[0]!.assetId + '/content');
      const bytes = await response.body();
      save('reopened', { after, status: response.status(), bytes: bytes.toString('utf8'), errors });
      await shot('reopened');
      expect(after).toEqual(before);
      expect(response.ok()).toBe(true);
      expect(bytes).toEqual(file.buffer);
      expect(errors).toEqual([]);
    } finally {
      save('end', { errors, state: await workspace.state().catch(error => String(error)) });
      if (!page.isClosed()) await shot('end');
    }
  });
});
