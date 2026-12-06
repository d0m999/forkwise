// 在原型目录运行：node tests/agent-mentions.browser.cjs http://127.0.0.1:48933/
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

const sharedTitle = '同名研究卡';
const cards = [
  {id: 'card-1', body: '库存正在减少'},
  {id: 'card-2', body: '订单正在增加'},
];

async function newConversation(page, fixtures = cards) {
  page.setDefaultTimeout(5000);
  await page.goto(preview.href);
  await page.locator('#agent-new').click();
  // 仅准备本页的卡片夹具，后续选择、引用、撤销、发送均经过界面。
  await page.evaluate(({sharedTitle, cards}) => {
    window.FW.transact('准备浏览器验收用卡片', project => {
      for (const {id, title = sharedTitle, body} of cards) {
        const card = project.nodes.find(item => item.id === id);
        Object.assign(card, {title, body, bodyHtml: '<p>' + body + '</p>'});
      }
    });
  }, {sharedTitle, cards: fixtures});
  return page.locator('#agent-draft[contenteditable="true"]');
}

async function selectConversation(page,id){
  await page.locator('#agent-list-toggle').click();
  await page.locator('#agent-list-view [data-agent-session="'+id+'"]').click();
}

async function pick(page, card) {
  await page.keyboard.insertText('@' + sharedTitle);
  const options = page.getByRole('listbox').getByRole('option');
  await options.filter({hasText: cards[0].body}).waitFor();
  assert.equal(await options.count(), 2);
  await options.filter({hasText: card.body}).click();
}

function tokenIds(locator) {
  return locator.locator('.agent-inline-ref').evaluateAll(links => links.map(link => link.dataset.agentOpen));
}

function contentWithIds(locator) {
  return locator.evaluate(el => {
    const copy = el.cloneNode(true);
    for (const link of copy.querySelectorAll('.agent-inline-ref')) link.replaceWith('[' + link.dataset.agentOpen + ']');
    return copy.textContent;
  });
}

function sentMaterials(page) {
  return page.evaluate(() => window.FWAgent.target().conversation.messages
    .findLast(message => message.role === 'user').materials.map(item => item.id).sort());
}

async function capture(page, filename) {
  const dir = process.env.FW_AGENT_SCREENSHOT_DIR;
  if (!dir) return;
  await page.locator('#toast').waitFor({state: 'hidden', timeout: 11000});
  await fs.mkdir(dir, {recursive: true});
  await page.screenshot({path: path.join(dir, filename)});
}

async function rightClickAction(page, id, name) {
  await page.locator('[data-node="' + id + '"] h3').click({button: 'right'});
  const menu = page.getByRole('menu');
  assert.equal(await menu.getByRole('menuitem', {name: '在提问中引用', exact: true}).count(), 0);
  await menu.getByRole('menuitem', {name, exact: true}).click();
}

test('实际浏览器中的行内卡片引用', async t => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}
    : {channel: 'chrome'});
  t.after(() => browser.close());

  await t.test('句中的 @ 查询只替换查询段，两张同名卡发送后各自打开对应正文', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await draft.fill('前后');
    await draft.press('Home');
    await draft.press('ArrowRight');
    await pick(page, cards[1]);
    await page.keyboard.insertText('和');
    await pick(page, cards[0]);
    await page.keyboard.press('Control+Enter');

    const sent = page.locator('.agent-message-user').last();
    await sent.waitFor();
    assert.deepEqual(await tokenIds(sent), ['card-2', 'card-1']);
    const body = await contentWithIds(sent.locator('.agent-message-text'));
    assert.equal(body, '前[card-2]和[card-1]后');
    assert.equal(await sent.locator('.agent-attachments [data-agent-open]').count(), 0);
    assert.equal(await sent.locator('details.agent-turn-fixed').count(), 0);
    for (const {id, body} of [cards[1], cards[0]]) {
      await sent.locator('.agent-inline-ref[data-agent-open="' + id + '"]').click();
      assert.deepEqual(await page.evaluate(() => window.FW.state.selected), [id]);
      await page.locator('[data-node="' + id + '"].agent-target-highlight').waitFor({state:'attached'});
      await page.locator('#objectBar [data-action="edit"]').click();
      assert.equal(await page.locator('#fp-body').innerText(), body);
      await page.locator('#fp-close').click();
    }
  });

  await t.test('显式 @ 按钮保留原文，可从拉丁数字与中文之间插入，并替换反向选区', async t => {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    const trigger = page.locator('#agent-mention-trigger');
    const option = page.getByRole('listbox').getByRole('option').filter({hasText: cards[1].body});
    await draft.fill('Q1同比');
    await draft.press('Home');
    await draft.press('ArrowRight');
    await draft.press('ArrowRight');
    await trigger.click();
    await option.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await contentWithIds(draft), 'Q1同比');
    assert.equal(await option.isVisible(), false);
    await trigger.click();
    await option.click();
    assert.equal(await contentWithIds(draft), 'Q1[card-2]同比');

    await draft.press('End');
    await draft.press('Shift+ArrowLeft');
    await draft.press('Shift+ArrowLeft');
    assert.equal(await page.evaluate(() => getSelection().toString()), '同比');
    await trigger.click();
    await page.getByRole('listbox').getByRole('option').filter({hasText: cards[0].body}).click();
    assert.equal(await contentWithIds(draft), 'Q1[card-2][card-1]');
  });

  await t.test('删卡后保留草稿和发送原句，只在点击时提示，材料按身份跳过已删卡', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page, [
      {id: 'card-1', title: '财报', body: '报告期收入'},
      {id: 'card-2', title: '指引', body: '最初的预期'},
      {id: 'card-3', title: '指引', body: '同名的另一份预期'},
    ]);
    await draft.fill('用');
    await draft.press('End');
    await rightClickAction(page, 'card-1', '加入本次提问');
    await page.getByRole('button', {name: '去输入区', exact: true}).click();
    await page.keyboard.insertText('核对');
    await rightClickAction(page, 'card-2', '加入本次提问');
    await rightClickAction(page, 'card-2', '删除所选对象');
    assert.equal(await draft.textContent(), '用财报核对指引');
    const deleted = draft.locator('[data-agent-open="card-2"]');
    const notice = page.locator('#toast').filter({hasText: /^这张卡已删除$/});
    assert.equal(await notice.isVisible(), false);
    await deleted.click();
    await notice.waitFor();
    await notice.waitFor({state: 'hidden'});
    await page.locator('#agent-primary').click();
    const sent = page.locator('.agent-message-user .agent-message-text');
    assert.equal(await sent.textContent(), '用财报核对指引');
    assert.equal(await contentWithIds(sent), '用[card-1]核对[card-2]');
    assert.deepEqual(await sentMaterials(page), ['card-1']);
    const reply = page.locator('.agent-message-ai:not(.agent-message-streaming)');
    await reply.waitFor();
    assert.match(await reply.innerText(), /缺少.{0,15}指引|指引.{0,15}缺失/);
    assert.equal(await notice.isVisible(), false);
    await page.setViewportSize({width: 390, height: 844});
    await capture(page, 'narrow-deleted-reference.png');
    await sent.locator('[data-agent-open="card-2"]').click();
    await notice.waitFor();
    assert.equal(await page.locator('#fp-body').isVisible(), false);
    await page.setViewportSize({width: 1600, height: 900});
    await page.locator('#undo').click();
    await sent.locator('[data-agent-open="card-2"]').click();
    assert.deepEqual(await page.evaluate(() => window.FW.state.selected), ['card-2']);
    await page.locator('#objectBar [data-action="edit"]').click();
    assert.equal(await page.locator('#fp-body').innerText(), '最初的预期');
    assert.deepEqual(await sentMaterials(page), ['card-1']);
  });

  await t.test('输入、换行、插入引用和替换选区可逐步撤销及重做', async t => {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await draft.click();
    await page.keyboard.insertText('甲');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('乙');

    const initial = ['甲', '甲\n', '甲\n乙'];
    assert.equal(await contentWithIds(draft), initial[2]);
    for (const step of [initial[1], initial[0], '']) {
      await page.keyboard.press('ControlOrMeta+z');
      assert.equal(await contentWithIds(draft), step);
    }
    for (const step of initial) {
      await page.keyboard.press('ControlOrMeta+Shift+z');
      assert.equal(await contentWithIds(draft), step);
    }

    const trigger = page.locator('#agent-mention-trigger');
    const options = page.getByRole('listbox').getByRole('option');
    await trigger.click();
    await options.filter({hasText: cards[0].body}).click();
    assert.equal(await contentWithIds(draft), '甲\n乙[card-1]');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await contentWithIds(draft), initial[2]);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await contentWithIds(draft), '甲\n乙[card-1]');
    await draft.press('ArrowLeft');
    await draft.press('Shift+ArrowLeft');
    assert.equal(await page.evaluate(() => getSelection().toString()), '乙');
    await trigger.click();
    await options.filter({hasText: cards[1].body}).click();
    assert.equal(await contentWithIds(draft), '甲\n[card-2][card-1]');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await contentWithIds(draft), '甲\n乙[card-1]');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await contentWithIds(draft), '甲\n[card-2][card-1]');
  });

  await t.test('重复引用各自可删，删最后一处后仅固定项继续供本轮使用', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await rightClickAction(page, 'card-1', '固定到本对话');
    await draft.fill('核对');
    await draft.press('End');
    for (const card of [cards[0], cards[1], cards[1]]) await pick(page, card);
    await draft.press('Backspace');
    assert.deepEqual(await tokenIds(draft), ['card-1', 'card-2']);
    await draft.press('ControlOrMeta+z');
    assert.deepEqual(await tokenIds(draft), ['card-1', 'card-2', 'card-2']);
    await page.locator('#agent-primary').click();
    assert.deepEqual(await tokenIds(page.locator('.agent-message-user')), ['card-1', 'card-2', 'card-2']);
    assert.deepEqual(await sentMaterials(page), ['card-1', 'card-2']);
    await page.locator('.agent-message-ai:not(.agent-message-streaming)').waitFor();

    await draft.fill('再核对');
    await draft.press('End');
    await pick(page, cards[0]);
    await pick(page, cards[1]);
    await draft.press('Backspace');
    await draft.press('Backspace');
    assert.equal(await contentWithIds(draft), '再核对');
    await page.locator('#agent-primary').click();
    assert.deepEqual(await sentMaterials(page), ['card-1']);
  });

  await t.test('当前固定项可展开、打开和取消，历史保留发送时的清单', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page, [
      {...cards[0], title: '财报'},
      {...cards[1], title: '指引'},
    ]);
    const fixed = page.locator('details.agent-fixed');
    assert.equal(await fixed.count(), 0);
    await rightClickAction(page, 'card-1', '固定到本对话');
    await rightClickAction(page, 'card-2', '固定到本对话');
    await rightClickAction(page, 'card-2', '删除所选对象');
    const summary = fixed.locator('summary');
    assert.equal((await summary.innerText()).replace(/\s/g,''), '固定材料已固定2项·1项不可用');
    assert.equal(await fixed.evaluate(el => el.open), false);
    await summary.click();
    await fixed.locator('[data-agent-open="card-1"]').click();
    assert.equal(await page.locator('#fp-body').innerText(), cards[0].body);
    await page.locator('#fp-close').click();
    await draft.fill('查看当轮固定');
    await page.locator('#agent-primary').click();
    assert.deepEqual(await sentMaterials(page), ['card-1']);
    const turn = page.locator('.agent-message-user details.agent-turn-fixed');
    assert.match(await turn.locator('summary').innerText(), /本轮固定 2 项/);
    assert.equal(await turn.evaluate(el => el.open), false);
    await turn.locator('summary').click();
    const snapshot = await turn.innerText();
    assert.match(snapshot, /不可用/);
    await page.locator('.agent-message-ai:not(.agent-message-streaming)').waitFor();
    await page.setViewportSize({width: 390, height: 844});
    if (await fixed.evaluate(el => el.open)) await summary.click();
    await capture(page, 'narrow-fixed-snapshot.png');
    await page.setViewportSize({width: 1600, height: 900});
    await page.locator('#undo').click();
    assert.equal((await summary.innerText()).replace(/\s/g,''), '固定材料已固定2项');
    if (!await fixed.evaluate(el => el.open)) await summary.click();
    await fixed.locator('[data-agent-remove-chip="fixed"]').last().click();
    if (!await fixed.evaluate(el => el.open)) await summary.click();
    await fixed.locator('[data-agent-remove-chip="fixed"]').click();
    assert.equal(await fixed.count(), 0);
    if (!await turn.evaluate(el => el.open)) await turn.locator('summary').click();
    assert.equal(await turn.innerText(), snapshot);
    assert.equal(await page.locator('.agent-message-ai .agent-sources').count(), 0);
  });

  await t.test('键盘可浏览和取消候选，确认后退格只移除紧邻的整枚引用', async t => {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await draft.fill('甲');
    await draft.press('End');
    await page.keyboard.insertText('@' + sharedTitle);
    const options = page.getByRole('listbox').getByRole('option');
    await options.first().waitFor();
    const first = await draft.getAttribute('aria-activedescendant');
    await page.keyboard.press('ArrowDown');
    assert.notEqual(await draft.getAttribute('aria-activedescendant'), first);
    await page.keyboard.press('Escape');
    assert.equal(await draft.innerText(), '甲@' + sharedTitle);
    assert.deepEqual(await tokenIds(draft), []);
    await draft.fill('甲');
    await draft.press('End');
    await page.keyboard.insertText('@' + sharedTitle);
    await options.first().waitFor();
    await page.keyboard.press('ArrowDown');
    const selected = await page.getByRole('listbox').getByRole('option', {selected: true}).innerText();
    await page.keyboard.press('Enter');
    assert.deepEqual(await tokenIds(draft), [cards.find(card => selected.includes(card.body)).id]);
    assert.equal(await page.locator('.agent-message-user').count(), 0);
    await page.keyboard.press('Backspace');
    assert.equal(await draft.innerText(), '甲');
    assert.deepEqual(await tokenIds(draft), []);
  });

  await t.test('右键在保存的光标处引用后焦点留在画布，回编辑器仍能正常退格', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await draft.fill('AB');
    await draft.press('Home');
    await draft.press('ArrowRight');
    await rightClickAction(page, 'card-2', '加入本次提问');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'canvasEngine');
    assert.deepEqual(await tokenIds(draft), ['card-2']);
    const parts = await draft.evaluate(el => {
      const token = el.querySelector('.agent-inline-ref'), before = new Range(), after = new Range();
      before.selectNodeContents(el);
      before.setEndBefore(token);
      after.selectNodeContents(el);
      after.setStartAfter(token);
      return [before, after].map(part => part.toString().replace(/[\s\u200b]/g, ''));
    });
    assert.deepEqual(parts, ['A', 'B']);
    await draft.press('End');
    await page.keyboard.insertText('xy');
    await page.keyboard.press('Backspace');
    assert.match(await draft.innerText(), /Bx$/);
    assert.deepEqual(await tokenIds(draft), ['card-2']);
  });

  await t.test('画布加入提示保持简短，空对话随引用草稿更新', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const title = '很长的材料标题'.repeat(12);
    const draft = await newConversation(page, [{...cards[0], title}]);
    const toast = page.locator('#toast');
    await rightClickAction(page, 'card-1', '加入本次提问');
    assert.match(await toast.innerText(), /已插入〔[^〕]+…〕到光标处/);
    assert.equal(await page.locator('#agent-first-message').innerText(), '卡片已放入草稿，补充问题后发送');
    assert.equal(await contentWithIds(draft), '[card-1]');
    await page.locator('#agent-new').click();
    await draft.fill('ABCDEFGHIJK');
    await draft.press('Home');
    await rightClickAction(page, 'card-1', '加入本次提问');
    assert.match(await toast.innerText(), /到光标处/);
    assert.equal(await contentWithIds(draft), '[card-1]ABCDEFGHIJK');
    await draft.press('End');
    await rightClickAction(page, 'card-1', '加入本次提问');
    assert.doesNotMatch(await toast.innerText(), /ABCDEFGHIJK|已保留原文/);
    assert.equal(await contentWithIds(draft), '[card-1]ABCDEFGHIJK[card-1]');
  });

  for (const [mode, backward] of [['打开面板', false], ['收起面板', true], ['切回原对话', true]]) {
    await t.test(mode + '后从画布加入引用，保留 CD 并能撤销恢复原选区方向', async t => {
      const page = await browser.newPage({viewport: {width: 1600, height: 900}});
      t.after(() => page.close());
      const draft = await newConversation(page);
      await draft.fill('ABCDEF');
      await draft.press(backward ? 'End' : 'Home');
      const arrow = backward ? 'ArrowLeft' : 'ArrowRight';
      for (const key of [arrow, arrow, 'Shift+' + arrow, 'Shift+' + arrow]) await draft.press(key);
      const selection = () => page.evaluate(() => {
        const s = getSelection();
        return [s.toString(), s.anchorOffset, s.focusOffset];
      });
      const original = ['CD', backward ? 4 : 2, backward ? 2 : 4];
      assert.deepEqual(await selection(), original);
      if (mode === '收起面板') await page.locator('#agent-collapse').click();
      if (mode === '切回原对话') {
        const conversations = page.locator('#agent-conversations');
        const first = await conversations.inputValue();
        await page.locator('#agent-new').click();
        await draft.fill('另一段草稿');
        await selectConversation(page, first);
      }
      await rightClickAction(page, 'card-1', '加入本次提问');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'canvasEngine');
      if (mode === '收起面板') assert.equal(await page.locator('#agentHost').isVisible(), false);
      const notice = await page.locator('#toast').innerText();
      await page.getByRole('button', {name: '去输入区', exact: true}).click();
      assert.equal(await contentWithIds(draft), 'AB[card-1]CDEF');
      assert.match(notice, /已保留原文/);
      await page.keyboard.press('ControlOrMeta+z');
      assert.equal(await contentWithIds(draft), 'ABCDEF');
      assert.deepEqual(await selection(), original);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      assert.equal(await contentWithIds(draft), 'AB[card-1]CDEF');
      await page.keyboard.insertText('!');
      assert.equal(await contentWithIds(draft), 'AB[card-1]!CDEF');
    });
  }

  for (const collapsed of [false, true]) {
    await t.test((collapsed ? '收起面板' : '打开面板') + '时按选择顺序一次加入两张卡，可整批撤销且能在标签间写字', async t => {
      const page = await browser.newPage({viewport: {width: 1600, height: 900}});
      t.after(() => page.close());
      const draft = await newConversation(page);
      await draft.fill('前后');
      await draft.press('Home');
      await draft.press('ArrowRight');
      if (collapsed) await page.locator('#agent-collapse').click();
      await page.locator('[data-node="card-2"] h3').click();
      await page.locator('[data-node="card-1"] h3').click({modifiers: ['Shift']});
      await rightClickAction(page, 'card-1', '加入本次提问');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'canvasEngine');
      if (collapsed) {
        assert.equal(await page.locator('#agentHost').isVisible(), false);
        await page.locator('#agentJump').click();
      } else {
        await page.getByRole('button', {name: '去输入区', exact: true}).click();
      }
      assert.equal(await contentWithIds(draft), '前[card-2][card-1]后');
      await page.keyboard.press('ControlOrMeta+z');
      assert.equal(await contentWithIds(draft), '前后');
      await page.keyboard.press('ControlOrMeta+Shift+z');
      assert.equal(await contentWithIds(draft), '前[card-2][card-1]后');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.insertText('与');
      assert.equal(await contentWithIds(draft), '前[card-2]与[card-1]后');
      await page.keyboard.press('Delete');
      assert.equal(await contentWithIds(draft), '前[card-2]与后');
    });
  }

  await t.test('切换对话及项目恢复各自草稿和引用，并按当前项目提供候选', async t => {
    const page = await browser.newPage({viewport: {width: 1600, height: 900}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    const conversation = page.locator('#agent-conversations');
    const first = await conversation.inputValue();
    await draft.click();
    await pick(page, cards[0]);
    await page.locator('#agent-new').click();
    const second = await conversation.inputValue();
    assert.deepEqual(await tokenIds(draft), []);
    await draft.fill('第二段');
    await selectConversation(page, first);
    assert.deepEqual(await tokenIds(draft), ['card-1']);
    await page.locator('[data-project="scratch"]').click();
    await page.locator('#agent-new').click();
    await draft.click();
    await page.keyboard.insertText('@' + sharedTitle);
    assert.equal(await page.getByRole('option').filter({hasText: cards[0].body}).count(), 0);
    assert.deepEqual(await tokenIds(draft), []);
    await page.locator('[data-project="demo-intc"]').click();
    assert.deepEqual(await tokenIds(draft), ['card-1']);
    await selectConversation(page, second);
    assert.equal(await draft.innerText(), '第二段');
    assert.deepEqual(await tokenIds(draft), []);
  });

  await t.test('窄屏候选能看见并点选，可从已发送引用打开写字板并返回', async t => {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    t.after(() => page.close());
    const draft = await newConversation(page);
    await draft.click();
    await page.keyboard.insertText('@' + sharedTitle);
    const option = page.getByRole('listbox').getByRole('option').filter({hasText: cards[0].body});
    await option.waitFor();
    const bounds = await option.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844);
    await capture(page, 'narrow-picker.png');
    await option.click();
    assert.deepEqual(await tokenIds(draft), ['card-1']);
    await page.locator('#agent-primary').click();
    const link = page.locator('.agent-message-user .agent-inline-ref');
    await link.click();
    assert.deepEqual(await page.evaluate(() => window.FW.state.selected), ['card-1']);
    await page.locator('[data-node="card-1"].agent-target-highlight').waitFor({state:'attached'});
    await page.locator('#agent-narrow-return').click();
    assert.equal(await link.isVisible(), true);
  });
});
