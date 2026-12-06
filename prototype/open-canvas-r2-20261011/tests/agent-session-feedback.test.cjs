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
  const timers = new Map();
  let next = 0;
  w.setInterval = tick => { timers.set(++next, tick); return next; };
  w.clearInterval = id => timers.delete(id);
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
  function select(id) {
    const list = get('#agent-conversations');
    list.value = id;
    list.dispatchEvent(new w.Event('change', {bubbles: true}));
  }
  function draft(value) {
    const el = get('#agent-draft');
    el.focus(); el.textContent = value;
    el.dispatchEvent(new w.Event('input', {bubbles: true}));
    return el;
  }
  const tick = () => [...timers.values()].forEach(fn => fn());
  const finish = () => {
    for (let i = 0; i < 500 && timers.size; i++) tick();
    assert.equal(timers.size, 0);
  };
  const option = id => get('#agent-conversations option[value="' + id + '"]').textContent;
  return {w, doc, get, click, select, draft, tick, finish, option};
}

test('后台审批直达原请求，处理后返回原对话的草稿和选区', async t => {
  const {w, doc, get, click, draft, option} = await demo(t);
  assert.equal(option('valuation'), 'INTC｜最新披露核对 · 待批准 · 草稿');
  const input = draft('请区分原文和假设');
  const range = doc.createRange();
  range.setStart(input.firstChild, 3); range.setEnd(input.firstChild, 5);
  const selection = doc.getSelection();
  selection.removeAllRanges(); selection.addRange(range);
  get('#agent-review-request').focus();
  click('#agent-review-request');
  assert.equal(get('#agent-conversations').value, 'valuation');
  assert.equal(doc.activeElement, get('[data-message-id="valuation-request-1"]'));
  click('[data-agent-decision="accept"]');
  await new Promise(resolve=>w.setTimeout(resolve,320));
  assert.equal(get('#agent-conversations').value, 'finance');
  assert.equal(doc.activeElement, get('#agent-draft'));
  assert.equal(get('#agent-draft').textContent, '请区分原文和假设');
  assert.equal(selection.toString(), '原文');
  assert.equal(option('valuation'), 'INTC｜最新披露核对 · 待批准 · 草稿');
  assert.match(get('#agent-feedback').textContent, /已批准.*已返回「INTC｜外部代工订单能否转成量产收入」/);
});

test('流字留在消息区，后台完成只播报终态，打开会话消除未读并保留草稿', async t => {
  const {doc, get, click, select, draft, tick, finish, option} = await demo(t);
  const live = get('#agent-feedback');
  assert.equal(live.getAttribute('aria-live'), 'polite');
  assert.equal(get('#agent-transcript').getAttribute('aria-live'), 'polite');
  draft('区分披露事实和预测');
  click('#agent-primary');
  assert.equal(live.textContent, 'INTC｜外部代工订单能否转成量产收入，正在生成回答');
  tick(); tick();
  assert.ok(get('.agent-message-streaming .agent-message-text').textContent);
  assert.equal(live.textContent, 'INTC｜外部代工订单能否转成量产收入，正在生成回答');
  draft('下一问');
  assert.equal(option('finance'), 'INTC｜外部代工订单能否转成量产收入 · 生成中 · 草稿');
  select('valuation');
  const activeDraft = draft('暂留估值输入');
  finish();
  assert.equal(doc.activeElement, activeDraft);
  assert.equal(option('finance'), 'INTC｜外部代工订单能否转成量产收入 · 已完成（未读） · 草稿');
  assert.equal(live.textContent, 'INTC｜外部代工订单能否转成量产收入，回答已完成');
  select('finance');
  assert.equal(option('finance'), 'INTC｜外部代工订单能否转成量产收入 · 草稿');
  assert.equal(get('#agent-draft').textContent, '下一问');
});

test('可预置或取消失败模拟，失败原回合和详情记录原因并保留下一条草稿', async t => {
  const {get, click, draft, select, finish, option} = await demo(t);
  function toggleFailure() {
    click('#agent-more'); click('[data-agent-menu="simulate-failure"]');
  }
  toggleFailure(); toggleFailure();
  assert.doesNotMatch(get('#agent-turn-status').textContent, /模拟失败|演示回答失败/);
  toggleFailure();
  assert.match(get('#agent-turn-status').textContent, /演示回答失败/);
  draft('核对第一季与第二季'); click('#agent-primary');
  draft('留到下一轮');
  select('valuation'); finish();
  assert.equal(option('finance'), 'INTC｜外部代工订单能否转成量产收入 · 失败 · 草稿');
  assert.match(get('#agent-feedback').textContent, /INTC｜外部代工订单能否转成量产收入，回答失败，模拟连接中断/);
  select('finance');
  assert.doesNotMatch(get('#agent-turn-status').textContent, /本轮失败/);
  assert.match(get('.agent-error').textContent, /模拟连接中断/);
  assert.equal(get('#agent-draft').textContent, '留到下一轮');
  toggleFailure();
  assert.match(get('#agent-turn-status').textContent, /下次发送将演示回答失败/);
  click('#agent-more'); click('[data-agent-menu="details"]');
  assert.match(get('.agent-drawer').textContent, /thread-demo-0ffd2edd/);
  assert.match(get('.agent-drawer').textContent, /失败回执.*模拟连接中断/);
});
