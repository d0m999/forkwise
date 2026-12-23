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
        assert.deepEqual(await page.locator('use[href="#i-edit"]')
          .evaluateAll(icons => icons.map(icon => icon.ownerSVGElement.getBoundingClientRect().width)), [16,16,16]);
        const gone = page.locator('.srcs li.gone');
        assert.match(await gone.innerText(), /这张卡已删除/);
        assert.equal(await gone.locator('button, a, [tabindex]').count(), 0);
        assert.equal(await gone.locator('.status use').getAttribute('href'), '#i-x');
        assert.equal(await page.locator('.cand-ft .candidate-status svg.ic').count(), 2);
        for (const selector of ['.vnone', '.draft.err .editor', '.draft.off .editor', '.list-i .n:has-text("已归档")'])
          assert.equal(await page.locator(`${selector} svg.ic`).count(), 1);
        assert.equal(await page.locator('.divider[data-status] .dot').count(), 2);
        assert.equal(await page.locator('.divider[data-status=interrupted] use').getAttribute('href'), '#i-x');
        assert.equal(await page.locator('.divider[data-status=failed] use').getAttribute('href'), '#i-warn');
        const ratiosOfDots = await page.locator('.list-i .run, .vstat:not(.done) .dot').evaluateAll(dots => {
          const luminance = rgb => {
            const channels = rgb.match(/\d+/g).map(value => {
              const v = Number(value) / 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
          };
          return dots.map(dot => {
            const style = getComputedStyle(dot);
            const fg = luminance(style.borderWidth === '0px' ? style.backgroundColor : style.borderColor);
            const bg = luminance(getComputedStyle(dot.closest('.list-i, .vstat')).backgroundColor);
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          });
        });
        assert.equal(ratiosOfDots.length, 2);
        assert.ok(ratiosOfDots.every(ratio => ratio >= 3), `运行状态点对比度：${ratiosOfDots}`);
        await page.getByLabel('编辑队列项').focus();
        const chips = await page.locator('.recs .scroll .chip').all();
        assert.equal(chips.length, 3);
        assert.deepEqual(await page.locator('.recs').evaluate(row => {
          const chip = row.querySelector('.chip').getBoundingClientRect();
          return [chip.top - row.previousElementSibling.getBoundingClientRect().bottom,
            row.nextElementSibling.getBoundingClientRect().top - chip.bottom];
        }), [8, 8]);
        for (const chip of chips) {
          await page.keyboard.press('Tab');
          assert.ok(await chip.evaluate(button => {
            const style = getComputedStyle(button);
            const edge = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
            const rect = button.getBoundingClientRect();
            const area = button.parentElement.getBoundingClientRect();
            return button.matches(':focus-visible') && edge === 4 &&
              rect.left - edge >= area.left && rect.right + edge <= area.right &&
              rect.top - edge >= area.top && rect.bottom + edge <= area.bottom;
          }), '追问推荐横滚后应完整显示键盘焦点环');
        }
        const items = page.locator('.confirm:has(.seg) dt');
        for (const i of [0, 1]) assert.match(await items.nth(i).innerText(), /v\d+/);
        assert.match(await page.locator('.cand.adopted .candidate-status').innerText(), /AI 推断/);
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
