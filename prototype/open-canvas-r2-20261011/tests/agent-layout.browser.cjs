// 在原型目录运行：node tests/agent-layout.browser.cjs http://127.0.0.1:48933/
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const {test} = require('node:test');
const {chromium} = require(require.resolve('playwright', {
  paths: [__dirname, path.resolve(__dirname, '../../../frontend')],
}));

const preview = new URL(process.argv[2] || 'http://127.0.0.1:48933/');
preview.searchParams.set('isolated', '1');
preview.searchParams.set('agent-demo', '1');

async function assertClickable(page, selector) {
  const hit = await page.locator(selector).evaluate(button => {
    const rect = button.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && button.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
    );
  });
  assert.ok(hit, selector + ' 的中心被遮挡或不在视口内');
}

test('实际画布、写字板和矮屏对话的操作区可以点击', async t => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}
    : {channel: 'chrome'});
  t.after(() => browser.close());
  for (const [width, height] of [[1280, 800], [1180, 720], [1179, 720], [964, 650],
    [963, 650], [390, 844], [844, 390], [700, 360]]) {
    await t.test(width + '×' + height, async () => {
      const page = await browser.newPage({viewport: {width, height}});
      try {
        await page.goto(preview.href);
        await page.locator('#agent-primary').waitFor();
        assert.equal(await page.locator('#agent-draft').innerText(), '');
        assert.equal(await page.locator('#agent-composer').getByText(/^本次提问/).count(), 0);
        const fixed = page.locator('details.agent-fixed');
        assert.equal(await fixed.evaluate(el => el.open), false);
        assert.equal((await fixed.locator('summary').innerText()).replace(/\s/g,''), '固定材料已固定1项');
        await assertClickable(page, 'details.agent-fixed summary');
        await fixed.locator('summary').click();
        assert.equal(await fixed.locator('[data-agent-remove-chip="fixed"]').isVisible(), true);
        await fixed.locator('summary').click();
        if (width >= 964) {
          for (const button of ['#undo', '#zoomIn', '[data-tool="frame"]']) {
            await assertClickable(page, button);
          }
        }
        await page.locator('.agent-message-ai .agent-sources .agent-source-open').first().click();
        await assertClickable(page, '#fp-close');
        await assertClickable(page, '#fp-expand');
        if (width === 1179) {
          const zoom = await page.locator('#zoomValue').innerText();
          await assertClickable(page, '#zoomIn');
          await page.locator('#zoomIn').click();
          assert.notEqual(await page.locator('#zoomValue').innerText(), zoom);
        }
        await page.locator('#fp-close').click();
        if (width === 1180) await assertClickable(page, '#zoomIn');
        const back = page.locator('#agent-narrow-return');
        if (await back.isVisible()) await back.click();
        await page.locator('#agent-draft').fill('检查本地布局');
        await assertClickable(page, '#agent-primary');
        await page.locator('#agent-primary').click();
        assert.match(await page.locator('.agent-message-user').last().innerText(), /检查本地布局/);
      } finally {
        await page.close();
      }
    });
  }

  for (const [width, height] of [[320, 568], [360, 400], [390, 500], [390, 844], [568, 320], [700, 360]]) {
    await t.test('触控 ' + width + '×' + height, async t => {
      const page = await browser.newPage({viewport: {width, height}, hasTouch: true, isMobile: true});
      t.after(() => page.close());
      if (width === 390) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom: 24, left: 22, right: 22}});
      }
      await page.goto(preview.href);
      const composer = page.locator('#agent-composer');
      const primary = page.locator('#agent-primary');
      const fixed = page.locator('details.agent-fixed');
      assert.ok(await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
      const scope = page.locator('.agent-scope');
      assert.equal(await scope.getAttribute('data-same-project'), '');
      assert.ok(await scope.isHidden());
      if (width === 390) {
        const padding = await composer.evaluate(el => getComputedStyle(el).paddingBottom);
        assert.ok(parseFloat(padding) >= 24);
      }
      const draft = await page.locator('#agent-draft').boundingBox();
      assert.ok(draft.height >= 40 && draft.height <= 44, '空草稿高度 ' + draft.height);
      for (const selector of ['#agent-mention-trigger', '#agent-model', '.agent-plan', '#agent-primary',
        '#agent-new', '#agent-more', '#agent-conversation-trigger', '#agent-review-request', 'details.agent-fixed summary']) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, selector + ' 命中区不足 44px');
        await assertClickable(page, selector);
      }
      const info = await page.locator('#agent-conversation-trigger').boundingBox();
      const close = await page.locator('#agent-collapse').boundingBox();
      assert.ok(info.x + info.width <= close.x, '对话标题区与关闭按钮重叠');
      await fixed.locator('summary').click();
      const remove = fixed.locator('[data-agent-remove-chip="fixed"]');
      const hit = await remove.boundingBox();
      assert.ok(hit.width >= 44 && hit.height >= 44);
      await remove.scrollIntoViewIfNeeded();
      await assertClickable(page, 'details.agent-fixed .agent-chip-remove');
      await fixed.locator('summary').click();

      await page.locator('#agent-review-request').click();
      const request = page.locator('[data-message-id="valuation-request-1"]');
      assert.equal(await request.evaluate(el => el === document.activeElement), true);
      assert.ok(await page.locator('#agent-interrupt').isHidden());
      assert.ok(await primary.isEnabled());
      assert.equal(await primary.getAttribute('aria-label'),'停止生成');
      assert.match(await page.locator('#agent-turn-status').innerText(), /等待你批准/);
      const approvalIntro = await request.evaluate(el => {
        const transcript = el.closest('.agent-transcript').getBoundingClientRect();
        const heading = el.querySelector('.agent-request-heading').getBoundingClientRect();
        return heading.top >= transcript.top && heading.bottom <= transcript.bottom;
      });
      assert.ok(approvalIntro, '直达后应先看到待批准状态和请求标题');
      if ((width === 390 && height === 500) || (width === 700 && height === 360)) {
        assert.ok(await request.evaluate(el => {
          const transcript = el.closest('.agent-transcript');
          return transcript.scrollHeight >= el.scrollHeight && transcript.clientHeight >= 48;
        }), '完整命令与动作必须在消息流内部可达，且不引发面板整体滚动');
        await request.locator('.agent-request-actions').scrollIntoViewIfNeeded();
        const actions = await request.locator('.agent-request-actions').boundingBox();
        const visible = await page.locator('.agent-transcript').boundingBox();
        assert.ok(actions.y >= visible.y && actions.y + actions.height <= visible.y + visible.height + 1, '滚动后审批动作完整可见');
      }
      await request.locator('[data-agent-decision="accept"]').scrollIntoViewIfNeeded();
      await assertClickable(page, '[data-message-id="valuation-request-1"] [data-agent-decision="accept"]');
      await assertClickable(page, '[data-message-id="valuation-request-1"] [data-agent-decision="cancel"]');
      const dir = process.env.FW_AGENT_SCREENSHOT_DIR;
      if (dir) {
        await page.locator('#agent-review-request').click();
        await fs.mkdir(dir, {recursive: true});
        await page.screenshot({path: path.join(dir, 'approval-' + width + 'x' + height + '.png')});
      }
      await request.locator('[data-agent-decision="accept"]').click();
      await page.waitForTimeout(360);
      assert.equal(await page.locator('#agent-conversations').inputValue(), 'finance');
      await page.locator('#agent-draft').fill('检查生成时的中断动作');
      const sendBefore = await primary.boundingBox();
      await primary.click();
      const send = await primary.boundingBox();
      assert.equal(send.x, sendBefore.x);
      assert.equal(send.y, sendBefore.y);
      assert.equal(send.width, sendBefore.width);
      assert.ok(await primary.isEnabled());
      assert.equal(await primary.getAttribute('aria-label'),'停止生成');
      assert.match(await page.locator('#agent-turn-status').innerText(), /正在生成/);
      assert.ok(await page.locator('#agent-interrupt').isHidden());
      await assertClickable(page, '#agent-primary');
      assert.ok((await page.locator('#agent-transcript').boundingBox()).height >= 48);
      if (width >= 560) {
        const header = await page.locator('.agent-header').boundingBox();
        assert.ok(header.height >= 48);
        assert.equal(await page.locator('.agent-session').isVisible(), false);
      }
      await page.locator('#agent-primary').click();
      await page.waitForTimeout(360);
      assert.match(await page.locator('.agent-message-ai').last().innerText(), /已中断/);
      assert.doesNotMatch(await page.locator('.agent-message-ai').last().innerText(), /已拒绝/);
    });
  }
});
