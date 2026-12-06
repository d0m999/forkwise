const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM, VirtualConsole} = require(process.env.FW_JSDOM || 'jsdom');

async function demo(t) {
  const errors = [];
  const virtualConsole = new VirtualConsole().on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), {
    url: 'https://example.test/?isolated=1&agent-demo=1',
    runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole,
  });
  const w = dom.window, doc = w.document;
  t.after(() => { w.close(); assert.deepEqual(errors, []); });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.matchMedia = () => ({matches: false});
  const ready = new Promise(resolve => doc.addEventListener('DOMContentLoaded', resolve, {once: true}));
  for (const el of [...doc.scripts]) {
    w.eval(el.src ? fs.readFileSync(new URL(el.src).pathname.slice(1), 'utf8') : el.textContent);
  }
  await ready;
  const get = selector => {
    const el = doc.querySelector(selector);
    assert.ok(el, selector);
    return el;
  };
  const click = selector => get(selector).click();
  const type = (selector, value) => {
    const el = get(selector);
    el.value = value;
    el.dispatchEvent(new w.Event('input', {bubbles: true}));
  };
  const key = (selector, name) => get(selector).dispatchEvent(new w.KeyboardEvent('keydown', {key: name, bubbles: true}));
  const rows = () => [...doc.querySelectorAll('#agent-list-view [data-agent-session]')].map(row => row.dataset.agentSession);
  const heads = () => [...doc.querySelectorAll('#agent-list-view .agent-session-group-head')].map(el => el.textContent);
  return {w, doc, get, click, type, key, rows, heads};
}

test('列表视图默认关闭，点面板头部图标后主区切到按项目分组的会话列表', async t => {
  const {get, click, rows, heads} = await demo(t);
  assert.equal(get('#agent-list-view').hidden, true);
  assert.equal(get('#agent-list-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(get('#agent-transcript').hasAttribute('inert'), false);
  click('#agent-list-toggle');
  assert.equal(get('#agent-list-view').hidden, false);
  assert.equal(get('#agent-list-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal(get('#agent-transcript').hasAttribute('inert'), true);
  assert.deepEqual(heads(), ['INTC · 重新认识转型', '随手记']);
  assert.deepEqual(rows(), ['finance', 'valuation', 'external-demo', 'scratch-notes']);
  assert.equal(get('#agent-list-view [data-agent-session="finance"]').getAttribute('aria-selected'), 'true');
  click('#agent-list-toggle');
  assert.equal(get('#agent-list-view').hidden, true);
  assert.equal(get('#agent-transcript').hasAttribute('inert'), false);
});

test('搜索按标题或项目过滤，状态多选按或关系筛选，重置恢复全部', async t => {
  const {doc, get, click, type, rows} = await demo(t);
  click('#agent-list-toggle');
  type('#agent-list-query', 'Foundry');
  assert.deepEqual(rows(), ['external-demo']);
  type('#agent-list-query', '随手记');
  assert.deepEqual(rows(), ['scratch-notes']);
  assert.equal(get('[data-list-clear]').hidden, false);
  click('[data-list-clear]');
  assert.equal(get('#agent-list-query').value, '');
  assert.equal(rows().length, 4);

  click('[data-list-filter="status"]');
  assert.deepEqual([...doc.querySelectorAll('#agent-list-view [data-list-option]')].map(option => option.textContent),
    ['待审批', '生成中', '失败', '外部', '有草稿']);
  click('[data-list-option="status:failed"]');
  assert.deepEqual(rows(), []);
  assert.equal(get('#agent-list-view .agent-list-empty').textContent, '没有符合条件的会话');
  click('[data-list-option="status:pending"]');
  assert.deepEqual(rows(), ['valuation']);
  assert.equal(get('[data-list-filter="status"]').textContent, '状态 · 2');
  assert.equal(get('[data-list-reset]').hidden, false);

  click('[data-list-reset]');
  assert.equal(rows().length, 4);
  assert.equal(get('[data-list-filter="status"]').textContent, '状态');
  assert.equal(get('[data-list-reset]').hidden, true);

  click('[data-list-filter="time"]');
  assert.deepEqual([...doc.querySelectorAll('#agent-list-view [data-list-option]')].map(option => option.textContent),
    ['全部时间', '今天', '昨天', '近 7 天']);
  click('[data-list-option="time:week"]');
  assert.equal(get('[data-list-filter="time"]').textContent, '时间 · 近 7 天');
  assert.equal(get('[data-list-option="time:week"]').getAttribute('aria-pressed'), 'true');
});

test('点跨项目会话会切到该项目并回到对话视图', async t => {
  const {w, get, click} = await demo(t);
  click('#agent-list-toggle');
  click('#agent-list-view [data-agent-session="scratch-notes"]');
  assert.equal(get('#agent-list-view').hidden, true);
  assert.equal(w.FW.project().id, 'scratch');
  assert.equal(get('#agent-conversations').value, 'scratch-notes');
  assert.equal(get('.agent-conversation-title .agent-title').textContent, '研究随手记');
});

test('Esc 先收筛选菜单再回对话，审批入口从列表视图直达原请求', async t => {
  const {doc, get, click, key} = await demo(t);
  click('#agent-list-toggle');
  click('[data-list-filter="status"]');
  key('#agent-list-view', 'Escape');
  assert.equal(get('#agent-list-view').hidden, false);
  assert.equal(get('#agent-list-view .agent-list-menu').hidden, true);
  key('#agent-list-view', 'Escape');
  assert.equal(get('#agent-list-view').hidden, true);

  click('#agent-list-toggle');
  click('#agent-review-request');
  assert.equal(get('#agent-list-view').hidden, true);
  assert.equal(get('#agent-conversations').value, 'valuation');
  assert.equal(doc.activeElement, get('[data-message-id="valuation-request-1"]'));
});
