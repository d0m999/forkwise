import { test, expect } from './writing-board-fixture';
import { appendFileSync } from 'node:fs';
import { installSelectionDock } from './viewport-dock';
import { fitTitle } from './viewport-fit';
import { installNarrowFit } from './narrow-fit';
const out = process.env.LAB_OUT!;

function observe() {
  const get = (s: string) => document.querySelector<HTMLElement>(s);
  const t = get('.thought-card .card-title,.thought-card .title-button')!;
  const box = t.getBoundingClientRect(),
    css = getComputedStyle(t);
  const flow = (window as any).__viewportLab.getViewport(),
    z = flow.zoom;
  const editor = t instanceof HTMLTextAreaElement;
  const pad = (n: string) => parseFloat(n) * z;
  const line = pad(css.lineHeight);
  const band = {
    left: box.left + pad(css.paddingLeft),
    top: box.top + pad(css.paddingTop),
    right: box.right - pad(css.paddingRight),
    bottom: box.bottom - pad(css.paddingBottom),
  };
  function probe(r: typeof band) {
    let hit = 0,
      count = 0;
    const miss = new Set<string>();
    for (let x = r.left + 1; x < r.right; x += 2)
      for (let y = r.top + 1; y < r.bottom; y += 2) {
        const obj = document.elementFromPoint(x, y);
        count++;
        if (t.contains(obj)) hit++;
        else
          miss.add(
            obj?.closest(
              '.chat-divider,.card-actions,.chat-context-tools,.canvas-tool-dock,.canvas-quick-tools,.project-nav,.agent-chat',
            )?.className || String(obj?.className),
          );
      }
    return { hit, count, miss: [...miss] };
  }
  const range = new Range();
  range.selectNodeContents(t);
  const text = range.getBoundingClientRect();
  const obstacles: Record<string, any> = {};
  for (const s of [
    '.canvas',
    '.chat-divider',
    '#project-navigation',
    '.canvas-quick-tools',
    '.canvas-tool-dock',
    '.canvas-zoom-tools',
    '.card-actions',
    '.chat-context-tools',
    '.save-state',
    '.connector-style-panel',
  ]) {
    const el = get(s);
    if (el) obstacles[s] = el.getBoundingClientRect().toJSON();
  }
  const tools = [
    ...document.querySelectorAll<HTMLElement>(
      '.card-actions button,.chat-context-tools button,.canvas-quick-tools button,.canvas-tool-dock button',
    ),
  ]
    .map((e) => {
      const b = e.getBoundingClientRect();
      if (!b.width || !b.height) return null;
      const x = b.left + b.width / 2,
        y = b.top + b.height / 2;
      const hits = [4, b.width / 2, b.width - 4]
        .flatMap((i) =>
          [4, b.height / 2, b.height - 4].map((j) => e.contains(document.elementFromPoint(b.left + i, b.top + j))),
        )
        .filter(Boolean).length;
      const name = e.getAttribute('aria-label') || e.innerText;
      return {
        name,
        x,
        y,
        hits,
        group: e.closest('.card-actions,.chat-context-tools,.canvas-quick-tools,.canvas-tool-dock')!.className,
        touch: e.contains(document.elementFromPoint(x, y)),
        disabled: e.matches(':disabled,[aria-disabled=true]'),
        coveredBy: String(document.elementFromPoint(x, y)?.className),
      };
    })
    .filter((o) => o !== null);
  return {
    flow,
    editor,
    box: box.toJSON(),
    band,
    line,
    area: probe(band),
    text: editor ? null : { ...probe(text), rect: text.toJSON() },
    obstacles,
    tools,
    selection: editor ? [t.selectionStart, t.selectionEnd, t.value.length, t.scrollTop] : null,
    focused: document.activeElement === t,
    selected: !!document.querySelector('.react-flow__node.selected'),
    pinned: !!get('.nav-heading [aria-pressed=true]'),
    fit: get('.canvas')?.getAttribute('data-lab-fit'),
    language: document.documentElement.lang,
    theme: document.documentElement.dataset.theme,
    light: document.documentElement.dataset.colorScheme,
    coarse: matchMedia('(pointer:coarse)').matches,
  };
}

test.use({ codexStreamingFixture: true });
test.describe.configure({ mode: 'parallel' });
for (const mode of ['original', 'pan', 'together', 'wrap', 'room', 'roomWrap', 'scaled', 'dock', 'dockScaled', 'dockWrap'])
  for (const touch of [false, true])
    for (const en of [true, false]) {
      const key = mode + '-' + (touch ? 'touch' : 'fine') + '-' + (en ? 'en' : 'zh');
      test.describe(key, () => {
        test.use({ hasTouch: touch });
        test('视野及标题', async ({ page, workspace }) => {
          const save = (stage: string, data: unknown) =>
            appendFileSync(out + '/' + key + '.jsonl', JSON.stringify({ stage, data }) + '\n');
          const shot = (k: string, caret: 'initial' | 'hide' = 'hide') =>
            page.screenshot({ path: out + '/' + key + '-' + k + '.png', caret });
          const settle = () =>
            page.evaluate(
              () =>
                new Promise<void>((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
                ),
            );
          const single = (x: number, y: number) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
          const activate = (b: ReturnType<typeof page.locator>) => (touch ? b.tap() : b.click());
          const errors: string[] = [],
            commands: string[] = [],
            writes: string[] = [];
          page.setDefaultTimeout(3200);
          page.on('pageerror', (e) => errors.push(e.message));
          await page.context().route('**/*', (r) => {
            if (new URL(r.request().url()).origin !== workspace.origin) {
              errors.push('external');
              return r.abort();
            }
            return r.continue();
          });
          for (let i = 0; i < 11; i++)
            await workspace.execute(page, {
              commandId: crypto.randomUUID(),
              projectId: crypto.randomUUID(),
              type: 'project.create',
              expected: null,
              payload: { name: 'Research and investments · 研究 ' + i, workspaceDirectory: { mode: 'default' } },
            });
          await page.reload();
          await page.route('**/api/agent-chat/status*', (r) =>
            r.fulfill({ json: { loggedIn: false, modelAvailable: false } }),
          );
          await activate(page.getByRole('button', { name: 'Codex 对话', exact: true }));
          await activate(page.locator('.workspace-brand'));
          const nav = page.locator('#project-navigation');
          if (en) {
            await activate(nav.getByRole('button', { name: '语言', exact: true }));
            await activate(nav.getByRole('button', { name: 'English', exact: true }));
          }
          await activate(nav.getByRole('button', { name: en ? 'Keep open' : '保持展开', exact: true }));
          const room = mode.startsWith('room'),
            zoom = mode.toLowerCase().endsWith('scaled') ? 0.8 : 1,
            wrap = mode.toLowerCase().endsWith('wrap');
          await page.setViewportSize({ width: room ? 1440 : 800, height: room ? 900 : 481 });
          const divider = page.locator('.chat-divider');
          await divider.press('End');
          if (!room) await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
          const style = page.locator('.connector-style-summary');
          await activate(style);
          await expect(style).toHaveAttribute('aria-expanded', 'true');
          await divider.focus();
          await settle();
          if (mode === 'together') await page.evaluate(installNarrowFit);
          if (zoom !== 1)
            await page.evaluate((z) => (window as any).__viewportLab.setViewport({ x: 0, y: 0, zoom: z }), zoom);
          await settle();
          const initial = await page.evaluate(() => (window as any).__viewportLab.getViewport());
          expect(initial).toEqual({ x: 0, y: 0, zoom });
          const baseline = (await workspace.state()).project.revision;
          page.on('request', (r) => {
            if (r.url().endsWith('/api/mapping/execute')) commands.push(r.postDataJSON().type);
            if (r.method() === 'PUT') writes.push(new URL(r.url()).pathname);
          });
          const sample = async (stage: string) => {
            await settle();
            const s = await page.evaluate(observe);
            save(stage, s);
            expect.soft(s.flow.zoom).toBe(zoom);
            expect.soft(s.pinned).toBeTruthy();
            expect.soft(s.coarse).toBe(touch);
            if (!room) expect.soft(s.obstacles['.canvas']).toMatchObject({ width: 400, height: 481 });
            return s;
          };
          const apply = async (stage: string) => {
            if (mode === 'original') return;
            const d = await page.evaluate(fitTitle);
            save(stage, d);
            await settle();
          };
          const point = room ? { x: 485, y: 400 } : { x: touch ? 40 : 216, y: 308 };
          const label = 'Unique 仅一次';
          const title = page.getByLabel(en ? 'Card title' : '卡片标题', { exact: true });
          const cta = (await page.locator('.workspace-empty button').boundingBox())!;
          await single(cta.x + cta.width / 2, cta.y + cta.height / 2);
          await expect(
            page.locator('.canvas-tool-dock').getByRole('button', { name: en ? 'Card' : '卡片', exact: true }),
          ).toHaveAttribute('aria-pressed', 'true');
          const valid = await page.evaluate(
            ({ x, y }) => document.elementFromPoint(x, y)?.matches('.react-flow__pane'),
            point,
          );
          save('start', { point, valid, initial, baseline });
          expect(valid).toBe(true);
          try {
            await single(point.x, point.y);
            await expect(title).toBeFocused({ timeout: 2600 });
            await sample('opening');
            if (mode.startsWith('dock')) {
              const dock = await page.evaluate(installSelectionDock);
              save('dock', dock);
              expect.soft(dock.decision).toBe(touch ? 'unchanged' : 'docked');
              await settle();
            }
            await apply('entry');
            const empty = await sample('empty');
            await expect(title).toBeFocused();
            await shot('empty', 'initial');
            await page.keyboard.insertText(label);
            if (wrap) {
              await page.keyboard.press('Shift+Enter');
              await page.keyboard.insertText('Second line 第二行');
            }
            const expected = wrap ? label + '\nSecond line 第二行' : label;
            await expect(title).toHaveValue(expected);
            await settle();
            if (wrap) {
              const stable = await title.evaluate(async (el) => {
                const card = el.closest('.thought-card')!;
                const frames: number[][] = [];
                for (let i = 0; i < 90; i++) {
                  await new Promise((r) => requestAnimationFrame(r));
                  frames.push([card.getBoundingClientRect().height, el.getBoundingClientRect().height]);
                  if (
                    frames.length >= 12 &&
                    frames.slice(-12).every((v) => v[0] === frames.at(-1)![0] && v[1] === frames.at(-1)![1])
                  )
                    return frames;
                }
                return null;
              });
              save('stable', stable);
              expect(stable).not.toBeNull();
            }
            await apply('input');
            const editing = await sample('editing');
            await expect(title).toBeFocused();
            expect.soft(editing.selection).toEqual([expected.length, expected.length, expected.length, 0]);
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowRight');
            await shot('input', 'initial');
            await shot('hidden');
            await page.keyboard.press('Home');
            save('home', await title.evaluate(el => (el as HTMLTextAreaElement).selectionStart));
            await shot('home', 'initial');
            await page.keyboard.press('End');
            await expect(title).toHaveValue(expected);
            await page.keyboard.press('Enter');
            await expect(page.locator('.title-button')).toHaveText(expected, { timeout: 2600 });
            await expect
              .poll(async () => (await workspace.state()).cards.map((c) => c.title), { timeout: 3200 })
              .toEqual([expected]);
            await expect(page.locator('.save-state [role=status]')).toHaveText(
              en ? 'Saved locally' : '已保存到本机',
              { timeout: 3000 },
            );
            await sample('after-enter');
            await apply('save');
            const saved = await sample('saved');
            await shot('saved');
            const pose = (await workspace.state()).cards[0]!.item.pose;
            const desired = { x: point.x / zoom, y: point.y / zoom };
            save('pose', { desired, pose, commands, writes });
            expect.soft(pose.x).toBeCloseTo(desired.x, 3);
            expect.soft(pose.y).toBeCloseTo(desired.y, 3);
            expect.soft(saved.selected).toBe(true);
            for (const s of [empty, editing, saved]) {
              for (const group of ['card-actions', 'chat-context-tools']) {
                const button = s.tools.find(b => b.group.includes(group));
                expect.soft(button?.hits, group + ' 与标题同时可用').toBe(9);
                expect.soft(button?.disabled).toBe(false);
              }
              expect.soft(s.area.count).toBeGreaterThan(0);
              expect.soft(s.area.hit, '整行正文输入区域命中').toBe(s.area.count);
            }
            expect.soft(saved.text!.hit, '保存后文字行框').toBe(saved.text!.count);
            expect.soft(saved.text!.count).toBeGreaterThan(0);
            if (room) expect.soft(saved.flow).toEqual(initial);
            const active = saved.tools.filter(
              (o) => o.group.includes('card-actions') || o.group.includes('chat-context-tools'),
            );
            save('tools', active);
            const group = (s: string) => active.filter((o) => o.group.includes(s));
            for (const name of ['card-actions', 'chat-context-tools']) {
              expect
                .soft(
                  group(name).some((o) => o.touch && !o.disabled),
                  name + ' 至少一项可用',
                )
                .toBe(true);
            }
            const edit = group('card-actions')[0]!;
            expect.soft(edit.hits, '编辑标题九点').toBe(9);
            if (edit.hits === 9) {
              await single(edit.x, edit.y);
              await expect(title).toBeFocused();
              await expect(title).toHaveValue(expected);
              const again = await sample('reopened');
              expect.soft(again.flow).toEqual(saved.flow);
              expect.soft(again.area.hit, '再次进入标题').toBe(again.area.count);
              await page.keyboard.press('Enter');
              await expect(page.locator('.title-button')).toHaveText(expected);
              await settle();
            }
            const cdp = await page.context().newCDPSession(page);
            for (const name of ['card-actions', 'chat-context-tools']) {
              const host = page.locator('.' + name);
              const info = () =>
                host.evaluate((e) => {
                  const b = e.getBoundingClientRect();
                  return {
                    left: e.scrollLeft,
                    max: e.scrollWidth - e.clientWidth,
                    x: b.right - 10,
                    y: b.top + b.height / 2,
                  };
                });
              const start = await info();
              const read = async () => (await page.evaluate(observe)).tools.filter((t) => t.group.includes(name));
              const first = await read();
              expect.soft(first[0]!.hits, name + ' 首项').toBe(9);
              if (first[0]!.hits === 9 && start.max > 0) {
                for (let n = 0; n < 3; n++) {
                  const pos = await info();
                  if (pos.left >= pos.max - 1) break;
                  if (touch) {
                    const dx = Math.min(pos.x - 8, pos.max - pos.left + 32);
                    for (let i = 0; i <= 13; i++) {
                      await cdp.send('Input.dispatchTouchEvent', {
                        type: i === 0 ? 'touchStart' : i === 13 ? 'touchEnd' : 'touchMove',
                        touchPoints: i === 13 ? [] : [{ x: pos.x - (i * dx) / 12, y: pos.y, id: 1 }],
                      });
                      await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
                    }
                  } else {
                    await page.mouse.move(pos.x, pos.y);
                    await page.mouse.wheel(pos.max + 20, 0);
                  }
                  await settle();
                }
              }
              const last = await read();
              save('scroll-' + name, { start, finish: await info(), first, last });
              expect.soft(last.at(-1)!.hits, name + ' 末项').toBe(9);
              expect.soft(last.at(-1)!.disabled).toBe(false);
            }
            await cdp.detach();
            await shot('tools');
            const scrolled = await sample('scrolled');
            expect.soft(scrolled.flow).toEqual(saved.flow);
            expect.soft((await workspace.state()).cards[0]!.item.pose).toEqual(pose);
            const undo = scrolled.tools.find((o) => o.name === (en ? 'Undo' : '撤销'))!;
            expect(undo.hits).toBe(9);
            await single(undo.x, undo.y);
            await expect.poll(async () => (await workspace.state()).cards.length, { timeout: 3000 }).toBe(0);
            await expect(page.locator('.thought-card')).toHaveCount(0, { timeout: 2000 });
            await settle();
            const end = await page.evaluate(() => (window as any).__viewportLab.getViewport());
            save('end', { end, commands, writes, errors });
            expect(commands.filter((x) => x === 'thought.create')).toHaveLength(1);
            expect(commands.filter((x) => x === 'history.undo')).toHaveLength(1);
            expect(commands.filter((x) => x !== 'card.layout')).toEqual([
              'thought.create',
              'thought.title',
              'history.undo',
            ]);
            expect(end).toEqual(saved.flow);
            expect(writes).toEqual([]);
            expect(errors).toEqual([]);
          } finally {
            await shot('end');
          }
        });
      });
    }
