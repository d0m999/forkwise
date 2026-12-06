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
  const w = dom.window, doc = dom.window.document;
  t.after(() => { w.close(); assert.deepEqual(errors, []); });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.matchMedia = () => ({matches: false});
  const intervals = new Map();
  let nextTimer = 0;
  w.setInterval = fn => { intervals.set(++nextTimer, fn); return nextTimer; };
  w.clearInterval = id => intervals.delete(id);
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
  const draft = value => {
    const input = get('#agent-draft');
    input.textContent = value;
    input.dispatchEvent(new w.Event('input', {bubbles: true}));
  };
  const stream = () => {
    for (let i = 0; intervals.size && i < 500; i++) for (const tick of [...intervals.values()]) tick();
    assert.equal(intervals.size, 0, '模拟回答应在有限回合内完成');
  };
  const status = () => ({
    texts: [...doc.querySelectorAll('.agent-status-bar .agent-status-text')].map(el => el.textContent),
    percent: Number(get('.agent-context-value').textContent.replace('%', '')),
    fill: get('.agent-context-fill').style.width,
  });
  return {w, doc, get, click, draft, stream, status};
}

test('底部状态栏显示对话所属工作区、演示分支与上下文进度', async t => {
  const {doc, get, status} = await demo(t);
  assert.equal(doc.querySelector('.agent-compose-box .agent-status-bar'), null, '状态栏应在输入卡片之外');
  assert.equal(get('.agent-status-bar').parentElement.className, 'agent-composer-inner');
  assert.deepEqual(status().texts, ['INTC · 重新认识转型', 'codex/local-delivery']);
  const {percent, fill} = status();
  assert.ok(percent > 0 && percent < 100, '初始进度应落在 0 与 100 之间');
  assert.equal(fill, percent + '%');
  assert.match(get('.agent-status-item:nth-child(2)').title, /演示数据/);
  assert.match(get('.agent-context').title, /演示预算/);
});

test('草稿与生成都会推高上下文进度', async t => {
  const {click, draft, stream, status} = await demo(t);
  const before = status().percent;
  draft('量产节点与良率'.repeat(60));
  const typed = status().percent;
  assert.ok(typed > before, '草稿变长后进度应上升');
  click('#agent-primary');
  stream();
  assert.ok(status().percent > typed, '回答生成后进度应继续上升');
});

test('切换会话与项目后状态栏跟随对话所属项目', async t => {
  const {click, get, status} = await demo(t);
  const finance = status();
  click('#agent-list-toggle');
  click('#agent-list-view [data-agent-session="valuation"]');
  assert.deepEqual(status().texts, finance.texts);
  assert.notEqual(status().percent, finance.percent, '不同会话的上下文占用应分别计算');
  click('#agent-list-toggle');
  click('#agent-list-view [data-agent-session="scratch-notes"]');
  assert.equal(get('.agent-conversation-title .agent-title').textContent, '研究随手记');
  assert.deepEqual(status().texts, ['随手记', 'scratch/notes']);
});
