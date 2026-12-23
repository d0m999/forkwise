// 仓库根目录：node --test prototype/agent-chat-20261219/visual-board.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const { chromium } = require('../../frontend/node_modules/@playwright/test');

test('对话视觉板：浅深主题、触控命中、确认与候选归属', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [390, 800, 320, 1440]) {
    const hasTouch = width !== 1440;
    const page = await browser.newPage({ hasTouch, viewport: { width, height: 844 } });
    await page.goto(pathToFileURL(join(__dirname, 'visual-board.html')).href);
    for (const theme of ['light', 'dark']) {
      await t.test(`${width}px · ${theme}`, async () => {
        if (theme === 'dark') await page.locator('.theme-toggle').click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
        const stop = page.getByRole('button', { name: '停止生成' });
        // 只滚动页面，避免 scrollIntoView 横向滚动 overflow:hidden 的示例框。
        await stop.evaluate(button => window.scrollBy(0, button.getBoundingClientRect().top - 320));
        assert.ok(await stop.evaluate(button => {
          const rect = button.getBoundingClientRect();
          const frame = button.closest('.frame').getBoundingClientRect();
          return rect.left >= frame.left && rect.right <= frame.right && rect.bottom <= frame.bottom &&
            button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }), '停止生成应完整可见且可命中');
        if (hasTouch) {
          const undersized = await page.locator('button:visible, input:visible, [role=button]:visible').evaluateAll(elements =>
            elements.filter(el => el.offsetWidth < 44 || el.offsetHeight < 44).map(el => el.outerHTML.slice(0, 100)));
          assert.deepEqual(undersized, []);
          assert.ok(await page.locator('.editor, input:visible').evaluateAll(inputs =>
            inputs.every(input => getComputedStyle(input).fontSize === '16px')));
        }
        if (width <= 640) {
          for (const actions of await page.locator('.confirm .acts').all()) {
            assert.ok(await actions.evaluate(group => {
              const boxes = [...group.querySelectorAll('button')].map(b => b.getBoundingClientRect());
              const primary = group.lastElementChild.getBoundingClientRect();
              return new Set(boxes.map(b => b.y)).size === 2 && primary.y === Math.min(...boxes.map(b => b.y))
                && primary.width === group.getBoundingClientRect().width;
            }), '主操作应独占第一行');
          }
        }
        const processed = page.locator('.confirm:is(.ok,.no)');
        assert.deepEqual((await processed.locator('h3').allTextContents()).sort(),
          ['外传确认','公开查证确认','工具审批','回退确认'].sort());
        assert.equal(await processed.locator('button').count(), 0);
        assert.ok(await page.locator('.confirm').evaluateAll(cards => cards.every(card =>
          card.getAttribute('role') === 'group' &&
          document.getElementById(card.getAttribute('aria-labelledby')) === card.querySelector('h3'))));
        assert.deepEqual(await processed.evaluateAll(cards =>
          cards.map(card => card.querySelectorAll('dl dt').length)), [4, 4, 3, 3]);
        assert.match(await processed.nth(2).innerText(), /数据中心毛利率/);
        assert.equal(await page.getByRole('button', { name: /运行中.*英伟达数据中心毛利推演/ }).count(), 1);
        assert.deepEqual(await page.locator('button:visible').evaluateAll(buttons =>
          buttons.filter(button => button.scrollWidth > button.clientWidth + 1).map(button => button.innerText)), []);
        assert.deepEqual(await page.locator('.usage').evaluateAll(labels => labels.map(label =>
          [label.dataset.level, label.querySelector('circle:last-child').getAttribute('stroke-dasharray')])),
          [['normal','62 100'], ['normal','18 100'], ['warning','84 100'], ['danger','97 100']]);
        assert.ok(await page.locator('.usage').evaluateAll(labels => labels.every(label => {
          const [track, arc] = label.querySelectorAll('circle');
          const token = level => getComputedStyle(label).getPropertyValue('--chat-' + level).trim();
          const color = level => {
            const sample = document.createElement('span');
            sample.style.color = token(level);
            label.append(sample);
            const rgb = getComputedStyle(sample).color;
            sample.remove();
            return rgb;
          };
          return getComputedStyle(track).stroke === color('border-strong') &&
            getComputedStyle(arc).stroke === color(label.dataset.level === 'normal' ? 'accent' : label.dataset.level);
        })));
        assert.deepEqual(await page.locator('.msg-ops use[href="#i-copy"], .hover-ops use[href="#i-copy"]')
          .evaluateAll(copies => copies.map(copy => copy.ownerSVGElement.getBoundingClientRect().width)), [16,16]);
        const items = page.locator('.confirm:has(.seg) dt');
        for (const i of [0, 1]) assert.match(await items.nth(i).innerText(), /v\d+/);
        assert.match(await page.locator('.cand.adopted .unadopted').innerText(), /AI 推断/);
        assert.equal(await page.locator('.cand.adopted').getByText(/个人论证/).count(), 0);
        assert.ok(await page.locator('svg.ic:visible').evaluateAll(icons => icons.every(icon => {
          const { width, height } = icon.getBoundingClientRect();
          return [16,20,24].includes(width) && height === width && icon.querySelector('use').getBBox().width > 0
            && getComputedStyle(icon).color === getComputedStyle(icon.parentElement).color;
        })));
        const ratios = await page.locator('#contrast-rows').innerText();
        for (const value of ['6.97', '5.69', '7.31']) assert.ok(ratios.includes(value + ' : 1'));
      });
    }
    await page.close();
  }
});
