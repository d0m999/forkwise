import { sweep } from './adaptive-scroll';
import { installAdaptiveTools } from './adaptive-tools';
import { test, expect } from './writing-board-fixture';
import { appendFileSync } from 'node:fs';
import { observe } from './adaptive-observe';
import { fitTitle } from './viewport-fit';
import { installSelectionDock } from './viewport-dock';
import { installAdaptiveHeight } from './adaptive-height';

const out = process.env.LAB_OUT!;
test.use({ codexStreamingFixture: true });
test.describe.configure({ mode: 'parallel' });

function geometry() {
  const rect = (s: string) => document.querySelector(s)?.getBoundingClientRect().toJSON();
  const card = document.querySelector('.thought-card')!;
  return {
    yielding: !!document.querySelector('.workspace[data-lab-yield]'),
    saveState: rect('.save-state'),
    credit: rect('.react-flow__attribution'),
    card: rect('.thought-card'),
    node: rect('.react-flow__node'),
    handle: rect('.card-resize.s'),
    marked: card.hasAttribute('data-lab-auto-title'),
    heading: rect('.card-heading'),
  };
}
for (const mode of ['wideControl', 'wideAuto', 'fixed', 'early', 'yield', 'coordinated', 'coordinatedScaled'])
  for (const touch of [false, true])
    for (const en of [false, true]) {
      const room = mode.startsWith('wide'),
        key = mode + '-' + (touch ? 'touch' : 'fine') + '-' + (en ? 'en' : 'zh');
      test.describe(key, () => {
        test.use({ hasTouch: touch });
        test('编辑高度与让位', async ({ page, workspace }) => {
          const save = (stage: string, data: unknown) =>
            appendFileSync(out + '/' + key + '.jsonl', JSON.stringify({ stage, data }) + '\n');
          const shot = (name: string, caret: 'initial' | 'hide' = 'hide') =>
            page.screenshot({ path: out + '/' + key + '-' + name + '.png', caret });
          const settle = () =>
            page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
                ),
            );
          const single = (x: number, y: number) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
          const activate = (b: ReturnType<typeof page.locator>) => (touch ? b.tap() : b.click());
          const errors: string[] = [],
            writes: string[] = [],
            commands: { type: string; stage: string; height?: number }[] = [];
          let stage = 'setup';
          page.setDefaultTimeout(3800);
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
          await page.evaluate(() => {
            const events: unknown[] = [];
            (window as any).labEvents = events;
            window.addEventListener('lab-pane-received', (e) => events.push((e as CustomEvent).detail));
          });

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
          await page.setViewportSize({ width: room ? 1440 : 800, height: room ? 900 : 481 });
          const divider = page.locator('.chat-divider');
          await divider.press('End');
          const style = page.locator('.connector-style-summary');
          await activate(style);
          await expect(style).toHaveAttribute('aria-expanded', 'true');
          await divider.focus();
          await settle();
          const zoom = mode.endsWith('Scaled') ? 0.8 : 1;
          if (zoom !== 1)
            await page.evaluate((z) => (window as any).__viewportLab.setViewport({ x: 0, y: 0, zoom: z }), zoom);
          const point = room ? { x: 485, y: 400 } : { x: touch ? 40 : 216, y: 308 };
          const label = 'Unique 仅一次',
            second = 'Second line 第二行',
            multi = label + '\n' + second,
            auto = '标题自动折行验证标题自动折行验证标题自动折行';
          const title = page.locator('textarea.card-title');
          const read = async () => {
            const w = await workspace.state(),
              c = w.cards[0]!;
            return {
              title: c.title,
              pose: c.item.pose,
              version: c.item.versionId,
              policy: c.item.heightPolicy,
              revision: w.project.revision,
            };
          };
          const count = (type: string) => commands.filter((c) => c.type === type).length;
          page.on('request', (r) => {
            if (r.url().endsWith('/api/mapping/execute')) {
              const c = r.postDataJSON();
              commands.push({ stage, type: c.type, height: c.payload.necessaryHeight });
              save('request', commands.at(-1));
            }
            if (r.method() === 'PUT') writes.push(new URL(r.url()).pathname);
          });
          let release!: () => void;
          const gate = new Promise<void>((r) => {
            release = r;
          });
          await page.route('**/api/mapping/execute', async (r) => {
            if (r.request().postDataJSON().type === 'thought.title') await gate;
            await r.continue();
          });
          const sample = async (name: string, lines: number, editing = true) => {
            stage = name;
            await settle();
            const fit = await page.evaluate(fitTitle);
            save(name + '-fit', fit);
            await settle();
            const s = await page.evaluate(observe),
              g = await page.evaluate(geometry);
            save(name, { ...s, ...g, db: await read() });
            expect.soft(s.flow.zoom).toBe(zoom);
            if (room) expect.soft(s.flow).toEqual({ x: 0, y: 0, zoom });
            expect.soft(s.pinned).toBe(true);
            expect.soft(s.coarse).toBe(touch);
            expect.soft(s.obstacles['.canvas'].width).toBe(room ? 920 : 400);
            expect.soft(s.editor).toBe(editing);
            if (editing) {
              expect.soft(s.focused).toBe(true);
              expect.soft(s.selection?.[3]).toBe(0);
            }
            expect.soft(Math.round((s.band.bottom - s.band.top) / s.line), name + ' 行数').toBe(lines);
            expect.soft(g.card.height, name + ' 外层节点').toBeCloseTo(g.node.height, 1);
            expect.soft(g.card.height + 0.01, name + ' 标题高度').toBeGreaterThanOrEqual(s.box.height + 2 * zoom);
            if (editing) expect.soft(g.card.height, name + ' 自适应').toBeCloseTo(s.box.height + 2 * zoom, 1);
            if (g.handle) expect.soft(g.handle.top, name + ' 手柄').toBeGreaterThanOrEqual(s.band.bottom);
            expect.soft(s.area.count).toBeGreaterThan(0);
            expect.soft(s.area.hit, name + ' 输入区').toBe(s.area.count);
            if (s.text) {
              expect.soft(s.text.count).toBeGreaterThan(0);
              expect.soft(s.text.hit, name + ' 文字').toBe(s.text.count);
            }
            if (s.selected)
              for (const group of ['card-actions', 'chat-context-tools']) {
                const button = s.tools.find((b) => b.group.includes(group));
                expect.soft(button?.hits, name + ' ' + group).toBe(9);
                expect.soft(button?.disabled).toBe(false);
              }
            return s;
          };
          const waitSaved = async (value: string) => {
            await expect(page.locator('.title-button')).toHaveText(value);
            await expect.poll(async () => (await page.evaluate(observe)).tools.find(
              b => b.group.includes('card-actions'))?.disabled).toBe(false);
            await expect
              .poll(async () => {
                const d = await read();
                const height = await page
                  .locator('.title-button')
                  .evaluate((e) => (e as HTMLElement).offsetHeight + 2);
                return d.pose.height === height && d.title === value &&
                  (await page.locator('.title-button').textContent()) === value;
              })
              .toBe(true);
            await expect.poll(async () => (await read()).title).toBe(value);
            await expect(page.locator('.save-state [role=status]')).toHaveText(
              en ? 'Saved locally' : '已保存到本机',
            );
            await settle();
          };
          const clickTool = async (name: string) => {
            await expect
              .poll(async () => (await page.evaluate(observe)).tools.find((o) => o.name === name)?.disabled)
              .toBe(false);
            const b = (await page.evaluate(observe)).tools.find((o) => o.name === name)!;
            expect(b.hits).toBe(9);
            expect(b.disabled).toBe(false);
            await single(b.x, b.y);
          };
          try {
            stage = 'create';
            const cta = (await page.locator('.workspace-empty button').boundingBox())!;
            await single(cta.x + cta.width / 2, cta.y + cta.height / 2);
            await expect(
              page.locator('.canvas-tool-dock').getByRole('button', { name: en ? 'Card' : '卡片', exact: true }),
            ).toHaveAttribute('aria-pressed', 'true');
            expect(
              await page.evaluate(
                ({ x, y }) => document.elementFromPoint(x, y)?.matches('.react-flow__pane'),
                point,
              ),
            ).toBeTruthy();
            await single(point.x, point.y);
            await expect(title).toBeFocused();
            await expect.poll(async () => (await read()).policy?.necessaryHeight ?? 0).toBeGreaterThan(0);
            await settle();
            const base = await read();
            expect(base.policy?.manualHeight).toBeNull();
            expect(base.policy?.previewFloor ?? 0).toBe(0);
            expect(base.pose).toMatchObject({ x: point.x / zoom, y: point.y / zoom, width: 280 });
            save('base', { base, commands, point, zoom, geometry: await page.evaluate(geometry) });
            const initialLayouts = count('card.layout');
            if (mode !== 'wideControl') {
              await page.locator('.thought-card').evaluate((c) => c.setAttribute('data-lab-auto-title', ''));
              await page.evaluate(installAdaptiveHeight);
            }
            if (!room) {
              save('dock', await page.evaluate(installSelectionDock));
              await settle();
            }
            if (!room && mode !== 'fixed')
              expect(
                await page.evaluate<'installed' | 'outside-sample', Parameters<typeof installAdaptiveTools>[0]>(
                  installAdaptiveTools,
                  mode === 'early' ? 'early' : mode === 'yield' ? 'yield' : 'coordinated',
                ),
              ).toBe('installed');
            const initial = await sample('empty', 1);
            const received=await page.evaluate(()=>(window as any).labEvents);
            save('creationEvents',received);
            // 建卡点击由画布 onClickCapture 消费，后续普通空白点击才走 onPaneClick。
            expect(received).toHaveLength(0);
            stage = 'type';
            await page.keyboard.insertText(label);
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.insertText(second);
            await expect(title).toHaveValue(multi);
            const editing = await sample('editing', 2);
            expect.soft(editing.selection).toEqual([multi.length, multi.length, multi.length, 0]);
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowRight');
            await shot('input', 'initial');
            await shot('hidden');
            await page.keyboard.press('Home');
            await shot('home', 'initial');
            await page.keyboard.press('End');
            await expect.poll(() => count('thought.title')).toBe(1);
            expect(await read()).toEqual(base);
            expect(count('card.layout')).toBe(initialLayouts);
            save('held', { db: await read(), commands });
            stage = 'save';
            await page.keyboard.press('Enter');
            await expect(page.locator('.title-button')).toHaveText(multi);
            await settle();
            save('before-ack', { ...await page.evaluate(geometry), ...await page.evaluate(observe) });
            await shot('pending');
            release();
            await waitSaved(multi);
            const saved = await sample('saved', 2, false);
            await shot('saved');
            const first = await read();
            expect.soft(first.version).not.toBe(base.version);
            expect.soft(first.pose).toMatchObject({ x: base.pose.x, y: base.pose.y, width: 280 });
            expect.soft(first.pose.height).toBeGreaterThan(base.pose.height);
            if (mode.startsWith('coordinated')) {
              expect.soft(saved.selected).toBe(true);
              expect.soft(saved.flow).toEqual(editing.flow);
              const start = commands.length;
              await sweep(page, touch, save, shot);
              expect.soft(commands.length).toBe(start);
              expect.soft(await read()).toEqual(first);
            }
            const edit = en ? 'Edit title' : '编辑标题',
              undo = en ? 'Undo' : '撤销';
            await clickTool(edit);
            await expect(title).toBeFocused();
            await expect(title).toHaveValue(multi);
            await sample('reopened', 2);
            stage = 'delete-line';
            await page.keyboard.press('End');
            await title.selectText();
            await page.keyboard.insertText(label);
            await sample('deleted', 1);
            stage = 'auto-wrap';
            await title.selectText();
            await page.keyboard.insertText(auto);
            await expect(title).toHaveValue(auto);
            await sample('automatic', 2);
            await shot('automatic', 'initial');
            stage = 'shrink';
            await title.selectText();
            await page.keyboard.insertText(label);
            const short = await sample('short', 1);
            await shot('short', 'initial');
            stage = 'escape';
            await page.keyboard.press('Escape');
            await waitSaved(label);
            await expect(page.locator('.title-button')).toHaveText(label);
            const escaped = await sample('escaped', 1, false);
            for (const sel of [
              '.canvas-tool-dock',
              '.canvas-quick-tools',
              '.canvas-zoom-tools',
              '.card-actions',
              '.chat-context-tools',
              '#project-navigation',
              '.chat-divider',
            ]) {
              if (room && sel === '.card-actions') {
                // 有直接拉线入口时，原浮栏留白从 12 增至 20。两个状态各自做精确比较。
                expect.soft(short.obstacles[sel]).toEqual(initial.obstacles[sel]);
                expect.soft(escaped.obstacles[sel]).toEqual(saved.obstacles[sel]);
                expect.soft(escaped.obstacles[sel].top - initial.obstacles[sel].top).toBe(-8);
              } else {
                expect.soft(escaped.obstacles[sel], sel + ' 恢复').toEqual(initial.obstacles[sel]);
              }
            }
            await shot('escaped');
            expect.soft((await read()).pose).toEqual(base.pose);
            stage = 'undo-edit';
            await page.evaluate(() => {
              const samples: unknown[] = [];
              const capture = () => {
                const title = document.querySelector('.title-button'), notice = document.querySelector('.history-notice');
                if (title && notice && title.textContent?.includes('第二行') && notice.checkVisibility({opacityProperty:true,visibilityProperty:true})) {
                  const range = new Range();
                  range.selectNodeContents(title);
                  const r = [...range.getClientRects()].at(-1)!, n = notice.getBoundingClientRect();
                  if (r) samples.push({ text: r.toJSON(), notice: n.toJSON(), overlap:
                    Math.max(0,Math.min(r.right,n.right)-Math.max(r.left,n.left)) *
                    Math.max(0,Math.min(r.bottom,n.bottom)-Math.max(r.top,n.top)) });
                }
                token = requestAnimationFrame(capture);
              };
              let token = requestAnimationFrame(capture);
              (window as any).readUndo = () => {cancelAnimationFrame(token); return samples};
            });
            await clickTool(undo);
            await waitSaved(multi);
            await sample('undone', 2, false);
            await shot('undone');
            const notice = await page.evaluate(() => (window as any).readUndo()) as {overlap:number}[];
            save('undoNotice',notice);
            expect.soft(notice.length,'观察到撤销提示与双行标题').toBeGreaterThan(0);
            expect.soft(notice.some(x=>x.overlap>0),'撤销提示挡住第二行').toBe(false);
            if (!room) {
              const blank = await page.evaluate(() => {
                const box = document.querySelector('.canvas')!.getBoundingClientRect();
                for (let y = 299; y < box.bottom - 16; y += 6)
                  for (let x = 36; x < box.right - 16; x += 8)
                    if (
                      [-14, 0, 14].every((dx) =>
                        [-14, 0, 14].every((dy) =>
                          document.elementFromPoint(x + dx, y + dy)?.matches('.react-flow__pane'),
                        ),
                      )
                    )
                      return { x, y };
                return null;
              });
              save('blank', blank);
              expect(blank).toBeTruthy();
              await page.evaluate(() =>
                window.addEventListener(
                  'click',
                  (e) => {
                    (window as any).labBlank = [
                      e.clientX,
                      e.clientY,
                      (e.target as Element).getAttribute('class'),
                      e.isTrusted,
                    ];
                  },
                  { capture: true, once: true },
                ),
              );
              await single(blank!.x, blank!.y);
              await settle();
              save('blankClick', await page.evaluate(() => (window as any).labBlank));
              await expect.soft(page.locator('.react-flow__node.selected')).toHaveCount(0, { timeout: 1200 });
              const paneEvents = await page.evaluate(() => (window as any).labEvents);
              save('paneEvents', paneEvents);
              expect.soft(paneEvents, '空白点击送达应用').toEqual([[blank!.x, blank!.y, expect.any(String)]]);
              await sample('deselected', 2, false);
              await shot('deselected');
            }
            expect.soft((await read()).pose).toEqual(first.pose);
            stage = 'undo-create';
            await clickTool(undo);
            await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
            await expect(page.locator('.thought-card')).toHaveCount(0);
            await settle();
            const reset = await page.evaluate(() => ({
              yielding: !!document.querySelector('.workspace[data-lab-yield]'),
              primary: document.querySelector('.canvas-tool-dock')!.getBoundingClientRect().toJSON(),
            }));
            expect.soft(reset.yielding).toBe(false);
            expect.soft(reset.primary).toEqual(initial.obstacles['.canvas-tool-dock']);
            save('end', {
              commands,
              errors,
              writes,
              reset,
              flow: await page.evaluate(() => (window as any).__viewportLab.getViewport()),
            });
            expect(count('thought.create')).toBe(1);
            expect(count('history.undo')).toBe(2);
            expect(
              commands.filter(
                (c) => !['thought.create', 'thought.title', 'card.layout', 'history.undo'].includes(c.type),
              ),
            ).toEqual([]);
            expect
              .soft(commands.filter((c) => c.type === 'card.layout').map((c) => c.height))
              .toEqual([59, 83, 59, 83]);
            expect(errors).toEqual([]);
            expect(writes).toEqual([]);
          } finally {
            release();
            await shot('end');
          }
        });
      });
    }
