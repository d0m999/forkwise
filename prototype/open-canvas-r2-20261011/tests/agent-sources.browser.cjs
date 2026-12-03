// 在原型目录运行：node tests/agent-sources.browser.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {chromium} = require(require.resolve('playwright', {paths:[__dirname, path.resolve(__dirname, '../../../frontend')]}));
const preview = new URL(process.argv[2] || 'http://127.0.0.1:48933/');
preview.searchParams.set('agent-demo', '1');
preview.searchParams.set('isolated', '1');

test('来源动作可回到原消息的相同来源和滚动位置', async t => {
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  for (const width of [1440,390]) {
    for (const locate of [true,false]) {
      await t.test(width+'px '+(locate?'定位画布':'打开正文'), async t => {
        const page = await browser.newPage({viewport:{width,height:800}});
        t.after(() => page.close());
        await page.goto(preview.href);
        await page.locator('[data-agent-expand-sources]').click();
        const article = page.locator('[data-message-id="finance-ai-1"]');
        const source = article.locator(locate?'[data-agent-locate="card-3"]':'[data-agent-open="card-3"]');
        await source.scrollIntoViewIfNeeded();
        const log = page.locator('#agent-transcript');
        const original = await log.evaluate(el => el.scrollTop);
        await source.click();
        if (locate) {
          await page.locator('[data-node="card-3"].agent-target-highlight').waitFor({state:'attached'});
          assert.deepEqual(await page.evaluate(() => window.FW.state.selected), ['card-3']);
        } else {
          assert.equal(await page.locator('#fp-title').inputValue(), '下一次阅读，带着这些问题');
        }
        const back = page.locator('#agent-narrow-return');
        assert.match(await back.innerText(), /返回回答/);
        if (width>1000 && !locate) await page.locator('#fp-close').click();
        else await back.click();
        assert.equal(await source.evaluate(el=>el===document.activeElement),true);
        assert.ok(Math.abs((await log.evaluate(el=>el.scrollTop))-original)<=2);
      });
    }
  }
});
