import type { Page } from '@playwright/test';
import { expect } from './writing-board-fixture';
import { observe } from './adaptive-observe';

// 只用浏览器输入事件滚动。记录首、中、末项实际九点可达的滚动位置。
export async function sweep(
  page: Page,
  touch: boolean,
  save: (s: string, d: unknown) => void,
  shot: (s: string) => Promise<unknown>,
) {
  const cdp = await page.context().newCDPSession(page);
  const before = await page.evaluate(observe);
  const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  for (const name of ['canvas-tool-dock', 'card-actions', 'chat-context-tools']) {
    const host = page.locator('.' + name);
    const info = () =>
      host.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const buttons = Array.from(el.querySelectorAll('button')).filter(
          (b) =>
            b.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
            b.offsetWidth &&
            (b.getAttribute('aria-label') || b.innerText),
        );
        const sample = buttons.map((b) => {
          const p = b.getBoundingClientRect();
          const xs = [4, p.width / 2, p.width - 4],
            ys = [4, p.height / 2, p.height - 4];
          const hits = xs
            .flatMap((x) => ys.map((y) => b.contains(document.elementFromPoint(p.left + x, p.top + y))))
            .filter(Boolean).length;
          return {
            name: b.getAttribute('aria-label') || b.innerText,
            hits,
            width: p.width,
            height: p.height,
            disabled: b.disabled,
          };
        });
        return { rect: r.toJSON(), max: el.scrollWidth - el.clientWidth, left: el.scrollLeft, sample };
      });
    const first = await info(),
      all = [first];
    const go = async (dir: number) => {
      for (let i = 0; i < 8; i++) {
        const cur = await info(),
          gap = dir === 1 ? cur.max - cur.left : cur.left;
        if (gap <= 1) break;
        const x = dir === 1 ? cur.rect.right - 12 : cur.rect.left + 12,
          y = cur.rect.top + cur.rect.height / 2;
        if (touch) {
          const d = Math.min(gap + 34, dir === 1 ? x - 6 : 390 - x, 180);
          const steps = Math.ceil(d / 7);
          for (let j = 0; j <= steps + 1; j++) {
            await cdp.send('Input.dispatchTouchEvent', {
              type: j === 0 ? 'touchStart' : j > steps ? 'touchEnd' : 'touchMove',
              touchPoints: j > steps ? [] : [{ x: x - (dir * d * j) / steps, y, id: 1 }],
            });
            await frame();
            if (dir === 1) all.push(await info());
          }
        } else {
          await page.mouse.move(x, y);
          await page.mouse.wheel(dir * (dir === 1 ? Math.min(52, gap + 2) : gap + 4), 0);
        }
        await frame();
        await frame();
        await frame();
        all.push(await info());
      }
    };
    await go(1);
    const last = await info();
    all.push(last);
    await shot('last-' + name);
    await go(-1);
    const back = await info();
    const hit = first.sample.map((b, i) => ({
      name: b.name,
      left: all.find((s) => s.sample[i]?.hits === 9)?.left ?? null,
    }));
    save('scroll-' + name, { first, last, back, hit });
    expect.soft(first.sample[0]?.hits, name + ' 首项').toBe(9);
    expect.soft(last.sample.at(-1)?.hits, name + ' 末项').toBe(9);
    expect.soft(last.left, name + ' 右端').toBeCloseTo(last.max, 0);
    expect.soft(back.left, name + ' 左端').toBe(0);
    expect
      .soft(
        hit.filter((b) => b.left === null),
        name + ' 未完整命中项',
      )
      .toEqual([]);
    expect.soft((await page.evaluate(observe)).flow).toEqual(before.flow);
  }
  await cdp.detach();
}
