import { test, expect } from './writing-board-fixture';
import { appendFileSync } from 'node:fs';
import { measure } from './narrow-measure';
import { installNarrowFit } from './narrow-fit';

const out = process.env.LAB_OUT!;
test.use({ codexStreamingFixture: true });
test.describe.configure({ mode: 'parallel' });
for (const fit of [false, true])
  for (const touch of [false, true])
    for (const en of [false, true]) {
      for (const titleOnly of [false, true]) {
        const key =
          (titleOnly ? 'title-' : '') +
          [fit ? 'trial' : 'control', touch ? 'touch' : 'fine', en ? 'en' : 'zh'].join('-');
        test.describe(key, () => {
          test.use({ hasTouch: touch });
          test('窄屏隔离', async ({ page, workspace }) => {
            const save = (stage: string, data: unknown) =>
              appendFileSync(out + '/' + key + '.jsonl', JSON.stringify({ stage, data }) + '\n');
            const shot = (stage: string) => page.screenshot({ path: out + '/' + key + '-' + stage + '.png' });
            const settle = () =>
              page.evaluate(
                () =>
                  new Promise<void>((r) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
                  ),
              );
            const single = (x: number, y: number) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
            const cdp = await page.context().newCDPSession(page);
            const drag = async (x: number, y: number, dx: number, dy = 0, wheel = false) => {
              if (touch) {
                for (let i = 0; i <= 13; i++) {
                  await cdp.send('Input.dispatchTouchEvent', {
                    type: i === 0 ? 'touchStart' : i === 13 ? 'touchEnd' : 'touchMove',
                    touchPoints: i === 13 ? [] : [{ x: x + (i * dx) / 12, y: y + (i * dy) / 12, id: 1 }],
                  });
                  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
                }
              } else {
                await page.mouse.move(x, y);
                if (wheel) await page.mouse.wheel(-dx, -dy);
                else {
                  await page.mouse.down();
                  await page.mouse.move(x + dx, y + dy, { steps: 10 });
                  await page.mouse.up();
                }
              }
              await settle();
            };
            const q = page.locator('.canvas-quick-tools'),
              more = q.locator('button[aria-haspopup=menu]'),
              dock = page.locator('.canvas-tool-dock');
            const card = dock.getByRole('button', { name: en ? 'Card' : '卡片', exact: true });
            const div = page.locator('.chat-divider'),
              nav = page.locator('#project-navigation');
            const menus = page.locator('.canvas-snapshot-menu');
            const errors: string[] = [],
              commands: string[] = [],
              writes: string[] = [];
            page.setDefaultTimeout(3900);
            page.on('pageerror', (e) => errors.push(e.message));
            await page.context().route('**/*', (r) => {
              const url = new URL(r.request().url());
              if (url.origin !== workspace.origin) {
                errors.push('external ' + url.origin);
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
            const activate = async (l: typeof q) => (touch ? l.tap() : l.click());
            await activate(page.getByRole('button', { name: 'Codex 对话', exact: true }));
            await activate(page.locator('.workspace-brand'));
            if (en) {
              await activate(nav.getByRole('button', { name: '语言', exact: true }));
              await activate(nav.getByRole('button', { name: 'English', exact: true }));
            }
            await activate(nav.getByRole('button', { name: en ? 'Keep open' : '保持展开', exact: true }));
            await page.setViewportSize({ width: 800, height: 481 });
            await div.press('End');
            await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
            const style = page.locator('.connector-style-summary');
            await activate(style);
            await expect(style).toHaveAttribute('aria-expanded', 'true');
            await div.focus();
            await settle();
            page.on('request', (r) => {
              if (r.url().endsWith('/api/mapping/execute')) commands.push(r.postDataJSON().type);
              if (r.method() === 'PUT') writes.push(new URL(r.url()).pathname);
            });
            await page.evaluate(() => {
              (window as any).trace = [];
              for (const t of ['pointerdown', 'click'])
                window.addEventListener(
                  t,
                  (e: any) =>
                    (window as any).trace.push({
                      type: t,
                      target:
                        e.target.closest('button,.chat-divider')?.getAttribute('aria-label') ??
                        e.target.className?.toString(),
                      cta: !!e.target.closest('.workspace-empty button'),
                      trusted: e.isTrusted,
                      x: e.clientX,
                      y: e.clientY,
                      pointer: e.pointerType,
                    }),
                  true,
                );
            });
            const state = () =>
              page.evaluate(() => ({
                focus: document.activeElement?.getAttribute('aria-label'),
                selected: document.querySelectorAll('.react-flow__node.selected').length,
                transform: document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform,
                width: document.querySelector('.chat-divider')!.getAttribute('aria-valuenow'),
                theme: document.documentElement.dataset.theme,
                mode: document.documentElement.dataset.colorScheme,
                language: document.documentElement.lang,
                dpr: devicePixelRatio,
              }));
            const before = await state(),
              version = (await workspace.state()).project.revision;
            if (fit) await page.evaluate(installNarrowFit);
            await settle();
            const after = await state();
            save('installation', { before, after, version, commands, writes });
            expect(after).toEqual(before);
            expect(commands).toEqual([]);
            expect(writes).toEqual([]);
            const check = async (stage: string) => {
              await settle();
              const m = await page.evaluate(measure);
              save(stage, {
                ...m,
                fit: await page.locator('.canvas').getAttribute('data-lab-fit'),
                vars: await page.locator('.canvas').getAttribute('style'),
              });
              expect.soft(m.errors, stage).toEqual([]);
              expect.soft(m.boxes.canvas).toMatchObject({ width: 400, height: 481 });
              expect.soft(m.pointer).toBe(touch ? 'touch' : 'fine');
              expect.soft(m.expanded).toBe('true');
              const c = m.boxes.cta!,
                d = m.boxes.divider!,
                b = m.boxes.quick!;
              if (touch) expect.soft(c.height).toBeGreaterThanOrEqual(44);
              expect.soft(c.x + c.width).toBeLessThanOrEqual(d.x);
              if (c.y < b.y + b.height && c.y + c.height > b.y)
                expect.soft(b.x + b.width).toBeLessThanOrEqual(c.x);
              return m;
            };
            const add = async (last: boolean) => {
              await q.evaluate((row, last) => {
                row.querySelector('[data-lab-extra]')?.remove();
                const b = document.createElement('button');
                b.textContent = '+';
                b.className = 'canvas-tool-button';
                b.dataset.labExtra = '';
                b.setAttribute('aria-label', 'Synthetic control');
                row.insertBefore(b, last ? null : row.querySelector('button[aria-haspopup=menu]'));
              }, last);
              await settle();
            };
            const edges = async (stage: string) => {
              for (const side of ['left', 'right']) {
                const b = (await page.locator('.workspace-empty button').boundingBox())!;
                const x = b.x + (side === 'left' ? 6 : b.width - 6),
                  y = b.y + b.height / 2;
                await page.evaluate(() => {
                  (window as any).trace = [];
                });
                await single(x, y);
                await settle();
                const trace = await page.evaluate(() => (window as any).trace),
                  active = await card.getAttribute('aria-pressed');
                save(stage + '-' + side, { x, y, trace, active });
                expect.soft(trace.map((e: any) => [e.type, e.trusted, e.cta])).toEqual([
                  ['pointerdown', true, true],
                  ['click', true, true],
                ]);
                expect.soft(active).toBe('true');
                if (active === 'true') await page.keyboard.press('Escape');
                await settle();
                expect.soft((await workspace.state()).cards).toHaveLength(0);
                if ((await style.getAttribute('aria-expanded')) === 'false') await activate(style);
                await div.focus();
                await settle();
                expect(await style.getAttribute('aria-expanded')).toBe('true');
              }
            };
            const inspectMenu = async (stage: string) => {
              await expect(menus.locator('button')).toBeFocused({ timeout: 1300 });
              await settle();
              await shot(stage);
              const menuProbe = await menus.evaluate((menu) => {
                const rect = (e: Element) => e.getBoundingClientRect().toJSON();
                const option = menu.querySelector('button')!,
                  b = option.getBoundingClientRect();
                return {
                  menu: rect(menu),
                  line: rect(document.querySelector('[data-setting=lineWidth] select')!),
                  nav: rect(document.querySelector('#project-navigation')!),
                  hits: [4, b.width / 2, b.width - 4].flatMap((x) =>
                    [4, b.height / 2, b.height - 4].map((y) =>
                      option.contains(document.elementFromPoint(b.x + x, b.y + y)),
                    ),
                  ),
                };
              });
              save(stage, menuProbe);
              expect.soft(menuProbe.hits.filter(Boolean)).toHaveLength(9);
              await page.keyboard.press('Escape');
              await expect(more).toBeFocused({ timeout: 1500 });
              for (const keypress of ['Tab', 'Shift+Tab']) {
                await more.press('Enter');
                await expect(menus.locator('button')).toBeFocused({ timeout: 1300 });
                await page.keyboard.press(keypress);
                await settle();
                const focus = await page.evaluate(() => ({
                  label: document.activeElement?.getAttribute('aria-label'),
                  inMenu: !!document.activeElement?.closest('[role=menu]'),
                }));
                save(stage + '-' + keypress, focus);
                expect.soft(focus.inMenu).toBe(false);
                await expect(menus).toBeHidden({ timeout: 1300 });
              }
              await more.focus();
            };
            const zones = (selected = false) =>
              page.evaluate((selected) => {
                function inspect(parent: string, selector: string) {
                  const host = document.querySelector<HTMLElement>(parent)!,
                    b = host.getBoundingClientRect();
                  return {
                    left: host.scrollLeft,
                    top: host.scrollTop,
                    dx: host.scrollWidth - host.clientWidth,
                    dy: host.scrollHeight - host.clientHeight,
                    items: Array.from(host.querySelectorAll<HTMLElement>(selector)).map((e) => {
                      const r = e.getBoundingClientRect(),
                        x = r.x + r.width / 2,
                        y = r.y + r.height / 2;
                      const hits = [3, r.width / 2, r.width - 3]
                        .flatMap((a) =>
                          [3, r.height / 2, r.height - 3].map((d) =>
                            e.contains(document.elementFromPoint(r.x + a, r.y + d)),
                          ),
                        )
                        .filter(Boolean).length;
                      return {
                        label: e.getAttribute('aria-label') || e.innerText,
                        whole: r.left >= b.left && r.top >= b.top && r.right <= b.right && r.bottom <= b.bottom,
                        hits,
                        x,
                        y,
                        w: r.width,
                        h: r.height,
                        focus: document.activeElement === e,
                      };
                    }),
                  };
                }
                return {
                  q: inspect('.canvas-quick-tools', 'button'),
                  dock: inspect('.canvas-tool-dock', 'button.canvas-tool-button'),
                  nav: inspect('#project-navigation', '.project-nav-workspace button'),
                  style: selected ? null : inspect('.connector-style-panel', '[data-setting=lineWidth] select'),
                };
              }, selected);
            try {
              const initial = await check('initial');
              await shot('initial');
              if (!titleOnly) {
                await more.press('Enter');
                await expect(menus).toBeVisible({ timeout: 1400 });
                await inspectMenu('original-menu');
                await edges('initial');
                await add(true);
                await check('added');
                await shot('added');
                await page.evaluate(() => {
                  const b = document.querySelector('.workspace-empty button')!.getBoundingClientRect(),
                    e = document.createElement('div');
                  e.id = 'negative-cover';
                  e.style.cssText = 'position:fixed;pointer-events:auto;background:#b14222;z-index:999999';
                  Object.assign(e.style, {
                    left: b.x + 'px',
                    top: b.y + 'px',
                    width: b.width + 'px',
                    height: b.height + 'px',
                  });
                  document.body.append(e);
                });
                const covered = await page.evaluate(measure);
                save('covered', covered);
                expect(covered.hits).toBe(0);
                expect(covered.errors).toContain('hits');
                await page.locator('#negative-cover').evaluate((e) => e.remove());
                await edges('added');
                await q.locator('[data-lab-extra]').evaluate((e) => e.remove());
                await settle();
                const restored = await check('restored');
                expect.soft(restored.boxes.quick).toEqual(initial.boxes.quick);
                expect.soft(restored.boxes.cta).toEqual(initial.boxes.cta);
                await add(false);
                const reverse = await check('before-more');
                const pan = dock.getByRole('button', { name: en ? 'Pan' : '移动', exact: true });
                await pan.press('Tab');
                const hint = await check('hint');
                await shot('hint');
                expect.soft(hint.focused).toBe(true);
                expect.soft(hint.boxes.tip).toBeTruthy();
                expect.soft(hint.boxes.cta).toEqual(reverse.boxes.cta);
                await page.keyboard.press('Tab');
                await settle();
                expect.soft((await page.evaluate(measure)).boxes.tip).toBeNull();
                const start = await zones();
                save('zones', start);
                const canvasBefore = (await state()).transform;
                for (const [row, sel] of [
                  [q, 'q'],
                  [dock, 'dock'],
                ] as const) {
                  const z = (await zones())[sel],
                    b = (await row.boundingBox())!;
                  if (z.dx > 0)
                    await drag(
                      b.x + b.width - 22,
                      b.y + b.height / 2,
                      -Math.min(b.width - 45, z.dx + 65),
                      0,
                      true,
                    );
                  await expect
                    .poll(async () => (await zones())[sel].items.at(-1)?.whole, { timeout: 1800 })
                    .toBe(true);
                  const end = (await zones())[sel];
                  save('scroll-' + sel, end);
                  expect.soft(end.items.at(-1)?.hits).toBe(9);
                  expect.soft((await state()).transform).toBe(canvasBefore);
                  expect.soft(commands).toEqual([]);
                  if (z.dx > 0)
                    await drag(b.x + 20, b.y + b.height / 2, Math.min(b.width - 45, z.dx + 65), 0, true);
                  await expect
                    .poll(async () => (await zones())[sel].items[0]?.whole, { timeout: 1800 })
                    .toBe(true);
                }
                const first = (await zones()).q;
                expect.soft(first.items).toHaveLength(6);
                if (touch) expect.soft(first.items.every((i) => i.w >= 44 && i.h >= 44)).toBe(true);
                await q.locator('[data-lab-extra]').press('Tab');
                await settle();
                await expect(more).toBeFocused({ timeout: 1200 });
                const focus = (await zones()).q;
                save('focus', focus);
                await shot('focus');
                expect.soft(focus.items.at(-1)).toMatchObject({ whole: true, focus: true, hits: 9 });
                await page.keyboard.press('Enter');
                await expect(menus).toBeVisible({ timeout: 1500 });
                await inspectMenu('menu');
                await page.keyboard.press('Shift+Tab');
                await expect(q.locator('[data-lab-extra]')).toBeFocused({ timeout: 1200 });
                await settle();
                expect.soft((await zones()).q.items.at(-2)).toMatchObject({ focus: true, whole: true, hits: 9 });
                await more.focus();
                await page.keyboard.press('q');
                await settle();
                const lock = page.locator('.canvas-tool-lock');
                await expect(lock).toBeVisible({ timeout: 1500 });
                const lockData = await lock.evaluate((e) => {
                  const b = e.getBoundingClientRect();
                  const overlaps = Array.from(
                    document.querySelectorAll(
                      '.workspace-empty button,.chat-divider,.canvas-quick-tools button,.connector-style-panel,#project-navigation,.canvas-tool-dock',
                    ),
                  )
                    .filter((n) => {
                      const r = n.getBoundingClientRect();
                      return r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;
                    })
                    .map((e) => e.className);
                  return { x: b.x, y: b.y, w: b.width, h: b.height, overlaps };
                });
                save('lock', lockData);
                await shot('lock');
                await check('locked');
                expect.soft(lockData.overlaps).toEqual([]);
                expect.soft(lockData.x).toBeGreaterThanOrEqual(0);
                expect.soft(lockData.y).toBeGreaterThanOrEqual(0);
                await page.keyboard.press('q');
                await expect(lock).toHaveCount(0, { timeout: 1500 });
                const buttons = start.nav.items;
                expect.soft(buttons).toHaveLength(6);
                expect.soft(buttons.every((i) => i.whole && i.hits === 9)).toBe(true);
                await single(buttons[2]!.x, buttons[2]!.y);
                await expect(nav.locator('.language-options')).toBeVisible({ timeout: 1500 });
                await activate(nav.locator('[data-language]'));
                await expect(nav.locator('.language-options')).toBeHidden({ timeout: 1600 });
                await settle();
                const line = page.locator('[data-setting=lineWidth] select');
                const panel = (await page.locator('.connector-style-panel').boundingBox())!;
                if (!(await zones()).style!.items[0]?.whole)
                  await drag(panel.x + 12, panel.y + panel.height - 20, 0, -80, true);
                await expect
                  .poll(async () => (await zones()).style!.items[0]?.whole, { timeout: 1600 })
                  .toBe(true);
                const width = (await zones()).style!;
                save('line', width);
                expect.soft(width.items[0]?.hits).toBe(9);
                const value = await line.inputValue();
                expect(value).toBe('4');
                for (const target of ['8', '4']) {
                  const initialWrites = writes.length;
                  if (target === '4') {
                    await page.keyboard.press('Tab');
                    await page.keyboard.press('Shift+Tab');
                  }
                  await single(width.items[0]!.x, width.items[0]!.y);
                  await page.keyboard.press(target);
                  await page.keyboard.press('Enter');
                  await settle();
                  save('choose-line', {
                    target,
                    value: await line.inputValue(),
                    focus: await line.evaluate((e) => document.activeElement === e),
                    writes,
                  });
                  await expect(line).toHaveValue(target, { timeout: 1800 });
                  await expect.poll(() => writes.length, { timeout: 1800 }).toBeGreaterThan(initialWrites);
                  const readWidth = async () =>
                    (await (await page.request.get(workspace.origin + '/api/workspace/appearance')).json())
                      .recentConnector?.style?.width;
                  await expect.poll(readWidth, { timeout: 1800 }).toBe(Number(target));
                  save('read-line', { target, stored: await readWidth() });
                }
                await shot('line');
                const divider = (await div.boundingBox())!;
                expect.soft(divider.width).toBe(touch ? 24 : 8);
                const hit = await div.evaluate((e) => {
                  const b = e.getBoundingClientRect();
                  return [b.left + 1, b.x + b.width / 2, b.right - 1].flatMap((x) =>
                    [b.top + 2, 340, b.bottom - 2].map((y) => e.contains(document.elementFromPoint(x, y))),
                  );
                });
                save('divider', { divider, hit });
                expect.soft(hit.filter(Boolean)).toHaveLength(9);
                for (const x of [divider.x + 1, divider.x + divider.width - 1]) {
                  await drag(x, 340, 36);
                  const newWidth = await div.getAttribute('aria-valuenow');
                  save('drag', { x, newWidth });
                  expect.soft(newWidth).toBe('364');
                  await div.press('End');
                  await settle();
                  await check('reset');
                }
                expect(commands).toEqual([]);
                expect((await workspace.state()).project.revision).toBe(version);
              }
              expect(await q.locator('[data-lab-extra]').count()).toBe(titleOnly ? 0 : 1);
              const point = await page.evaluate(() => {
                for (let y = 308; y >= 110; y -= 3)
                  for (let x = 40; x < 380; x += 4) {
                    if (document.elementFromPoint(x, y)?.matches('.react-flow__pane')) return { x, y };
                  }
                return null;
              });
              save('point', point);
              expect(point).toBeTruthy();
              const cta = (await page.locator('.workspace-empty button').boundingBox())!;
              await single(cta.x + cta.width / 2, cta.y + cta.height / 2);
              await expect(card).toHaveAttribute('aria-pressed', 'true', { timeout: 1200 });
              await single(point!.x, point!.y);
              const title = page.getByLabel(en ? 'Card title' : '卡片标题', { exact: true });
              await expect(title).toBeFocused({ timeout: 2400 });
              await title.fill('Unique 仅一次');
              await settle();
              const visibility = async () =>
                page.evaluate(() => {
                  const n = document.querySelector('.card-title,.title-button')!,
                    r = n.getBoundingClientRect();
                  let visible = 0,
                    total = 0;
                  for (let x = r.left + 2; x < r.right; x += 4)
                    for (let y = r.top + 2; y < r.bottom; y += 4) {
                      total++;
                      if (n.contains(document.elementFromPoint(x, y))) visible++;
                    }
                  const range = document.createRange();
                  range.selectNodeContents(n);
                  const text = range.getBoundingClientRect();
                  let hitText = 0,
                    textPoints = 0;
                  for (let x = text.left + 1; x < text.right; x += 2)
                    for (let y = text.top + 1; y < text.bottom; y += 2) {
                      textPoints++;
                      if (n.contains(document.elementFromPoint(x, y))) hitText++;
                    }
                  return {
                    rect: r.toJSON(),
                    text: text.toJSON(),
                    textPoints,
                    hitText,
                    visible,
                    total,
                    fit: document.querySelector('.canvas')?.getAttribute('data-lab-fit'),
                    targets: [5, r.width / 2, r.width - 5].flatMap((x) =>
                      [5, r.height / 2, r.height - 5].map((y) => {
                        const hit = document.elementFromPoint(x + r.left, y + r.top);
                        return n.contains(hit)
                          ? 'title'
                          : hit?.closest(
                              '.canvas-quick-tools,.canvas-tool-dock,.project-nav,.card-actions,.chat-context-tools,.agent-chat,.chat-divider',
                            )?.className || hit?.className;
                      }),
                    ),
                  };
                });
              save('editing', await visibility());
              await shot('editing');
              await title.press('Enter');
              await expect
                .poll(async () => (await workspace.state()).cards.map((c) => c.title), { timeout: 3000 })
                .toEqual(['Unique 仅一次']);
              const pose = (await workspace.state()).cards[0]!.item.pose;
              await expect(page.locator('.title-button')).toHaveText('Unique 仅一次', { timeout: 2200 });
              await expect(page.locator('.save-state [role=status]')).toHaveText(
                en ? 'Saved locally' : '已保存到本机',
                { timeout: 2800 },
              );
              await settle();
              const saved = await visibility();
              save('created', saved);
              await shot('created');
              if (titleOnly) {
                expect.soft(saved.textPoints).toBeGreaterThan(0);
                expect.soft(saved.hitText, '新卡保存后标题行框实际命中').toBe(saved.textPoints);
              }
              const undo = (await zones(true)).q;
              save('undo-position', undo);
              if (!undo.items[0]!.whole) {
                const b = (await q.boundingBox())!;
                await drag(b.x + 12, b.y + b.height / 2, b.width - 32, 0, true);
                await expect.poll(async () => (await zones(true)).q.items[0]!.whole, { timeout: 1800 }).toBe(true);
              }
              const firstCommand = (await zones(true)).q.items[0]!;
              expect(firstCommand.label).toBe(en ? 'Undo' : '撤销');
              expect(firstCommand.hits).toBe(9);
              await single(firstCommand.x, firstCommand.y);
              await expect.poll(async () => (await workspace.state()).cards.length, { timeout: 3000 }).toBe(0);
              await expect(page.locator('.thought-card')).toHaveCount(0, { timeout: 2100 });
              await expect(page.locator('.workspace-empty button')).toBeVisible({ timeout: 2100 });
              await settle();
              save('undo', { point, pose, commands, writes });
              expect.soft(pose).toMatchObject(point!);
              expect(commands.filter((x) => x === 'thought.create')).toHaveLength(1);
              expect(commands.filter((x) => x === 'history.undo')).toHaveLength(1);
            } finally {
              save('finish', { errors, commands, writes, after: await state() });
              await shot('finish');
              expect.soft(errors).toEqual([]);
            }
          });
        });
      }
    }
