const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM, VirtualConsole} = require(process.env.FW_JSDOM || 'jsdom');

async function openDemo(t, {openPanel = true} = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), {
    url: 'https://example.test/?isolated=1', runScripts: 'outside-only',
    pretendToBeVisual: true, virtualConsole,
  });
  const w = dom.window;
  const doc = w.document;
  t.after(() => { w.close(); assert.deepEqual(errors, []); });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.HTMLElement.prototype.setPointerCapture = () => {};
  w.matchMedia = () => ({matches: false});
  // Only the simulated answer stream uses intervals. Advance its ticks explicitly.
  const intervals = new Map();
  let nextTimer = 0;
  w.setInterval = fn => { intervals.set(++nextTimer, fn); return nextTimer; };
  w.clearInterval = id => intervals.delete(id);
  const ready = new Promise(resolve => doc.addEventListener('DOMContentLoaded', resolve, {once: true}));
  for (const script of [...doc.scripts]) {
    w.eval(script.src ? fs.readFileSync(new URL(script.src).pathname.slice(1), 'utf8') : script.textContent);
  }
  await ready;
  const get = selector => {
    const el = doc.querySelector(selector);
    assert.ok(el, '缺少元素 ' + selector);
    return el;
  };
  const all = selector => [...doc.querySelectorAll(selector)];
  const click = selector => get(selector).click();
  const selectNode = (id, shiftKey = false) => {
    get('[data-node="' + id + '"]').dispatchEvent(new w.PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, pointerId: 1, shiftKey,
    }));
    get('#canvasEngine').dispatchEvent(new w.PointerEvent('pointerup', {bubbles: true, pointerId: 1}));
  };
  const draft = value => {
    const input = get('#agent-draft');
    input.textContent = value;
    input.dispatchEvent(new w.Event('input', {bubbles: true}));
  };
  const finish = () => {
    for (let i = 0; intervals.size && i < 500; i++) for (const tick of [...intervals.values()]) tick();
    assert.equal(intervals.size, 0, '模拟回答应在有限回合内完成');
  };
  click(openPanel ? '#agentDemo' : '[data-fwo-action="dismiss"]');
  return {w, doc, get, all, click, selectNode, draft, finish};
}

test('右键卡片可直接加入或固定，右键多选中的卡片保留整个选区', async t => {
  const {w, doc, get, all, click, selectNode} = await openDemo(t);
  click('#agent-new');
  function rightClick(id) {
    const event = new w.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2, clientX: 210, clientY: 140,
    });
    get('[data-node="' + id + '"] h3').dispatchEvent(event);
    assert.ok(event.defaultPrevented);
    return all('#popoverHost [role="menuitem"]');
  }
  selectNode('card-1');
  rightClick('card-2').find(button => button.textContent === '加入本次提问').click();
  assert.deepEqual(Array.from(w.FW.state.selected), ['card-2']);
  assert.deepEqual(Array.from(w.FWAgent.state().pending, item => item.id), ['card-2']);
  assert.equal(doc.activeElement, get('#canvasEngine'));

  selectNode('card-3', true);
  const menu = rightClick('card-2');
  assert.deepEqual(Array.from(w.FW.state.selected), ['card-2', 'card-3']);
  menu.find(button => button.textContent === '固定到本对话').click();
  assert.deepEqual(Array.from(w.FWAgent.state().fixed, item => item.id), ['card-2', 'card-3']);
  rightClick('card-1');
  doc.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  assert.equal(all('#popoverHost [role="menu"]').length, 0);
  assert.equal(doc.activeElement, get('#canvasEngine'));
});

test('右键加入本次提问可在收起状态建立草稿，跳转后只显示行内引用', async t => {
  const {w, doc, get, all, click} = await openDemo(t);
  click('#agent-new');
  click('#agent-collapse');
  get('[data-node="card-3"] h3').dispatchEvent(new w.MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, clientX: 210, clientY: 140,
  }));
  const menu = all('#popoverHost [role="menuitem"]');
  assert.ok(!menu.some(button => button.textContent === '在提问中引用'));
  const action = menu.find(button => button.textContent === '加入本次提问');
  assert.ok(action);
  action.click();
  assert.equal(get('#agentHost').hidden, true);
  assert.equal(doc.activeElement, get('#canvasEngine'));
  click('#agentJump');
  assert.equal(doc.activeElement, get('#agent-draft'));
  assert.deepEqual(all('#agent-draft .agent-inline-ref').map(link => link.dataset.agentOpen), ['card-3']);
  assert.equal(all('details.agent-fixed').length, 0);
});

test('项目栏切换保留各自草稿、来源及后台完成的回答', async t => {
  const {get, all, click, draft, finish} = await openDemo(t);
  click('[data-agent-expand-sources]');
  const sources = all('.agent-sources [data-agent-open]').map(button => button.dataset.agentOpen);
  assert.ok(sources.length > 2);
  draft('只在 INTC 的回合里出现');
  click('#agent-primary');
  // 生成中主按钮原位变为停止，不再提供独立中断控件。
  assert.equal(get('#agent-primary').getAttribute('aria-label'), '停止生成');
  assert.equal(get('#agent-primary').disabled, false);
  assert.equal(get('#agent-interrupt').hidden, true);
  draft('INTC 的下一条草稿');
  click('[data-project="scratch"]');
  assert.equal(all('.agent-sources').length, 0);
  assert.doesNotMatch(get('#agentHost').textContent, /只在 INTC/);
  click('#agent-new');
  draft('随手记的草稿');
  finish();
  assert.equal(get('#agent-draft').textContent, '随手记的草稿');
  assert.equal(all('.agent-message').length, 0);
  click('[data-project="demo-intc"]');
  assert.equal(get('#agent-draft').textContent, 'INTC 的下一条草稿');
  assert.equal(get('#agent-primary').getAttribute('aria-label'), '发送消息');
  assert.equal(get('#agent-interrupt').hidden, true);
  assert.match(all('.agent-message-ai').at(-1).textContent, /只在 INTC 的回合里出现/);
  const restored = get('.agent-message-ai[data-message-id="finance-ai-1"]').querySelectorAll('.agent-sources [data-agent-open]');
  assert.deepEqual(Array.from(restored, el => el.dataset.agentOpen), sources);
  restored[0].click();
  assert.equal(get('#fp-title').value, restored[0].dataset.agentTitle);
  click('[data-project="scratch"]');
  assert.equal(get('#agent-draft').textContent, '随手记的草稿');
});

test('面板关闭时加入卡片可继续留在画布，显式跳转后显示句中引用', async t => {
  const {w, doc, get, click, selectNode} = await openDemo(t, {openPanel: false});
  selectNode('card-3');
  click('[data-action="agent-pending"]');
  assert.ok(get('#agentHost').hidden);
  assert.deepEqual(Array.from(w.FW.state.selected), ['card-3']);
  click('[data-agent-jump]');
  assert.equal(get('#agentHost').hidden, false);
  assert.equal(doc.activeElement, get('#agent-draft'));
  assert.ok(get('#agent-draft .agent-inline-ref[data-agent-open="card-3"]'));
});

test('选区工具栏按选择顺序插入独立标签，一次撤销整批插入，固定项单独保留', async t => {
  const {w, doc, get, all, click, selectNode, draft} = await openDemo(t);
  click('#agent-new');
  draft('用核对');
  const input = get('#agent-draft');
  input.focus();
  doc.getSelection().collapse(input.firstChild, 1);
  doc.dispatchEvent(new w.Event('selectionchange'));

  selectNode('card-2');
  selectNode('card-1', true);
  click('[data-action="agent-fixed"]');
  const fixed = get('details.agent-fixed');
  assert.equal(fixed.open, false);
  assert.equal(fixed.querySelector('summary').textContent.trim(), '固定材料已固定 2 项');
  assert.equal(input.textContent, '用核对');
  const add = '[data-action="agent-pending"]';
  get(add).focus();
  click(add);
  const ids = ['card-2', 'card-1'];
  const draftIds = () => all('#agent-draft .agent-inline-ref').map(link => link.dataset.agentOpen);
  assert.deepEqual(draftIds(), ids);
  assert.equal(input.firstChild.textContent, '用');
  assert.equal(input.lastChild.textContent, '核对');
  assert.deepEqual(Array.from(w.FW.state.selected), ids);
  assert.equal(doc.activeElement, get(add));

  click('[data-agent-jump]');
  assert.equal(doc.activeElement, input);
  const undo = () => input.dispatchEvent(new w.KeyboardEvent('keydown', {
    key: 'z', ctrlKey: true, bubbles: true, cancelable: true,
  }));
  undo();
  assert.deepEqual(draftIds(), []);
  assert.equal(input.textContent, '用核对');
  assert.deepEqual(Array.from(w.FWAgent.state().fixed, item => item.id), ids);

  click(add);
  click('[data-agent-jump]');
  const between = doc.createRange();
  between.setStartAfter(get('#agent-draft .agent-inline-ref'));
  between.collapse(true);
  doc.getSelection().removeAllRanges();
  doc.getSelection().addRange(between);
  const paste = new w.Event('paste', {bubbles: true, cancelable: true});
  Object.defineProperty(paste, 'clipboardData', {value: {getData: () => '和'}});
  input.dispatchEvent(paste);
  assert.deepEqual(Array.from(input.childNodes, node => node.dataset?.agentOpen || node.textContent),
    ['用', 'card-2', '和', 'card-1', '核对']);

  click('details.agent-fixed summary');
  click('[data-agent-remove-chip="fixed"][data-chip-index="1"]');
  assert.deepEqual(draftIds(), ids);
  click('#agent-primary');
  assert.deepEqual(all('.agent-message-user .agent-inline-ref').map(el => el.dataset.agentOpen), ids);
  assert.equal(all('.agent-attachments').length, 0);
  assert.deepEqual(draftIds(), []);
  const history = 'details.agent-turn-fixed';
  assert.equal(get(history).open, false);
  assert.equal(get(history + ' summary').textContent.trim(), '本轮固定 1 项');
  click(history + ' summary');
  assert.deepEqual(all(history + ' [data-agent-open]').map(el => el.dataset.agentOpen), ['card-2']);
  if (!get('details.agent-fixed').open) click('details.agent-fixed summary');
  click('[data-agent-remove-chip="fixed"]');
  assert.equal(all('details.agent-fixed').length, 0);
  assert.deepEqual(all(history + ' [data-agent-open]').map(el => el.dataset.agentOpen), ['card-2']);
});

for (const keepFixed of [false, true]) {
  test('退格可逐处移除重复引用并撤销，删去最后一处后' + (keepFixed ? '仍按固定项取材' : '该卡退出本轮材料'), async t => {
    const {w, get, all, click, selectNode, draft, finish} = await openDemo(t);
    click('#agent-new');
    draft('请核对');
    selectNode('card-1');
    if (keepFixed) click('[data-action="agent-fixed"]');
    const input = get('#agent-draft');
    input.focus();
    const selection = w.getSelection();
    selection.collapse(input.firstChild, input.firstChild.length);
    input.ownerDocument.dispatchEvent(new w.Event('selectionchange'));
    click('[data-action="agent-pending"]');
    click('[data-action="agent-pending"]');
    click('[data-agent-jump]');
    const refs = () => all('#agent-draft .agent-inline-ref').map(link => link.dataset.agentOpen);
    const backspace = () => input.dispatchEvent(new w.InputEvent('beforeinput', {
      inputType: 'deleteContentBackward', bubbles: true, cancelable: true,
    }));
    const title = get('#agent-draft .agent-inline-ref').textContent;
    assert.deepEqual(refs(), ['card-1', 'card-1']);
    backspace();
    assert.deepEqual(refs(), ['card-1']);
    backspace();
    assert.equal(input.textContent, '请核对');
    input.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true, cancelable: true}));
    assert.deepEqual(refs(), ['card-1']);
    backspace();
    click('#agent-primary');
    finish();
    assert.equal(get('.agent-message-user .agent-message-text').textContent, '请核对');
    assert.equal(all('details.agent-turn-fixed').length, Number(keepFixed));
    const reply = get('.agent-message-ai .agent-message-text').textContent;
    assert.ok(reply.includes('本轮材料：' + (keepFixed ? title : '无') + '。'));
  });
}

test('待批准时可写草稿但不能发送，原位停止等价于取消请求', async t => {
  const {w, get, all, click, draft} = await openDemo(t);
  const select = get('#agent-conversations');
  select.value = 'valuation';
  select.dispatchEvent(new w.Event('change', {bubbles: true}));
  const originalCount = all('.agent-message-user').length;
  const requestId = get('.agent-request').dataset.messageId;
  draft('等待审批时编辑的下一条');
  for (const modifier of ['metaKey', 'ctrlKey']) {
    get('#agent-draft').dispatchEvent(new w.KeyboardEvent('keydown', {
      key: 'Enter', [modifier]: true, bubbles: true, cancelable: true,
    }));
  }
  get('#agent-composer').dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
  assert.equal(get('.agent-request').dataset.messageId, requestId);
  assert.equal(all('.agent-message-user').length, originalCount);
  assert.equal(all('#agent-queue').length, 1, '等待审批时 Enter 进入单条队列');
  click('[data-queue-action="cancel"]');
  draft('等待审批时编辑的下一条');
  // 待批准时发送仍被状态机拦截，但主按钮原位提供停止。
  assert.equal(get('#agent-primary').getAttribute('aria-label'), '停止生成');
  assert.equal(get('#agent-primary').disabled, false);
  assert.match(get('#agent-turn-status').textContent, /等待你批准/);
  assert.equal(get('#agent-interrupt').hidden, true);
  assert.equal(get('#agent-interrupt').disabled, true);
  get('#agent-interrupt').dispatchEvent(new w.MouseEvent('click', {bubbles: true}));
  assert.equal(get('.agent-request').dataset.messageId, requestId);
  assert.equal(all('.agent-request-actions button').length, 6);
  assert.equal(all('[data-agent-decision]:not(:disabled)').length, 3);
  click('[data-agent-decision="cancel"]');
  await new Promise(resolve=>w.setTimeout(resolve,320));
  click('[data-agent-decision="cancel"]');
  await new Promise(resolve=>w.setTimeout(resolve,320));
  assert.equal(all('.agent-request:not(.processed)').length, 0);
  assert.match(get('.agent-receipt').textContent, /已取消/);
  assert.equal(get('#agent-primary').getAttribute('aria-label'), '发送消息');
  assert.equal(get('#agent-primary').disabled, false);
  assert.equal(get('#agent-interrupt').hidden, true);
  assert.equal(get('#agent-draft').textContent, '等待审批时编辑的下一条');
  assert.equal(all('.agent-message-user').length, originalCount);
});

test('固定卡片删除、撤销及移除最后一项后同步更新输入区', async t => {
  const {w, get, all, click, selectNode} = await openDemo(t);
  click('#agent-new');
  selectNode('card-4');
  selectNode('card-2', true);
  click('[data-action="agent-fixed"]');
  const summary = 'details.agent-fixed summary';
  assert.equal(get('details.agent-fixed').open, false);
  assert.equal(get(summary).textContent.trim(), '固定材料已固定 2 项');
  click(summary);
  const chip = 'details.agent-fixed [data-agent-open="card-4"]';
  const title = get(chip).textContent;
  get('#canvas').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  selectNode('card-4');
  assert.deepEqual(Array.from(w.FW.state.selected), ['card-4']);
  get('#canvas').dispatchEvent(new w.KeyboardEvent('keydown', {key:'Delete', bubbles:true, cancelable:true}));
  assert.equal(get(chip).textContent, title + ' · 不可用');
  assert.equal(get(summary).textContent.trim(), '固定材料已固定 2 项 · 1 项不可用');
  click('#undo');
  assert.equal(get(chip).textContent, title);
  assert.equal(get(summary).textContent.trim(), '固定材料已固定 2 项');
  if (!get('details.agent-fixed').open) click(summary);
  click('[data-agent-remove-chip="fixed"]');
  assert.equal(get(summary).textContent.trim(), '固定材料已固定 1 项');
  click('[data-agent-remove-chip="fixed"]');
  assert.equal(all('details.agent-fixed').length, 0);
});


for (const [label, decision, result] of [
  ['批准', 'accept', /已批准/],
  ['拒绝', 'reject', /已拒绝/],
]) {
  test('审批卡内' + label + '保留原请求回执', async t => {
    const {w, get, all, click} = await openDemo(t);
    const select = get('#agent-conversations');
    select.value = 'valuation';
    select.dispatchEvent(new w.Event('change', {bubbles: true}));
    const originalId = get('.agent-request').dataset.messageId;
    const turnId = get('.agent-message-ai').dataset.messageId;
    const originalDraft = get('#agent-draft').textContent;
    const requestIndex = all('.agent-messages-inner > *').indexOf(get('.agent-request'));
    click('[data-agent-decision="' + decision + '"]');
    await new Promise(resolve=>w.setTimeout(resolve,320));
    assert.equal(get('.agent-receipt').dataset.messageId, originalId);
    assert.match(get('.agent-receipt').textContent, result);
    assert.equal(all('.agent-request:not(.processed)').length, 1, '第二张审批在首项确认后激活');
    assert.equal(get('#agent-draft').textContent, originalDraft);
    // 原位留痕：回执占据审批卡原来的位置，不跳到消息末尾。
    assert.equal(all('.agent-messages-inner > *').indexOf(get('.agent-receipt')), requestIndex);
    if (decision === 'reject') assert.match(get('.agent-receipt').textContent, /命令未执行/);
    click('#agent-more');
    click('[data-agent-menu="details"]');
    assert.match(get('.agent-drawer').textContent, result);
    assert.ok(get('.agent-drawer').textContent.includes(turnId));
  });
}

test('跨项目触发旧工具栏按钮会说明卡片归属且保留两边上下文', async t => {
  const {w, get, all, click, selectNode} = await openDemo(t);
  const owner = get('#projectHeading').textContent;
  click('#agent-new');
  selectNode('card-1');
  const stale = get('[data-action="agent-pending"]');
  const selectedCard = w.FW.project().nodes.find(node => node.id === 'card-1');
  click('[data-project="scratch"]');
  click('#agent-new');
  // A matching card ID and an active conversation make the project boundary decisive.
  w.FW.transact('建立同 ID 测试卡', project => project.nodes.push({
    ...selectedCard, parentId: null, title: '随手记的卡片', tags: [],
  }));
  selectNode('card-1');
  assert.equal(get('[data-action="agent-pending"]').disabled, false);
  click('[data-action="agent-fixed"]');
  assert.equal(stale.isConnected, false);
  stale.click();
  assert.ok(get('#toast').textContent.includes(owner));
  assert.match(get('#toast').textContent, /无法加入|切回该项目后可加入/);
  assert.equal(all('#agent-draft .agent-inline-ref').length, 0);
  click('details.agent-fixed summary');
  assert.equal(get('details.agent-fixed [data-agent-open]').textContent, '随手记的卡片');
  assert.equal(all('[data-agent-remove-chip="fixed"]').length, 1);
  click('[data-project="demo-intc"]');
  assert.equal(all('details.agent-fixed').length, 0);
});

for (const claimBoth of [false, true]) {
  test('外部会话' + (claimBoth ? '全部' : '部分') + '归属另一项目时，初始焦点可操作且 Esc 立即关闭', async t => {
    const {w, doc, get, click} = await openDemo(t);
    const openExternal = () => {
      click('#agent-more');
      click('[data-agent-menu="external"]');
    };
    const owner = get('#projectHeading').textContent;
    for (const value of claimBoth ? ['external-a', 'external-b'] : ['external-a']) {
      openExternal();
      click('input[value="' + value + '"]');
      click('#agent-external-confirm');
    }
    click('[data-project="scratch"]');
    openExternal();
    const occupied = get('input[value="external-a"]');
    assert.ok(occupied.disabled);
    assert.ok(occupied.closest('label').textContent.includes(owner));
    const focus = doc.activeElement;
    assert.ok(get('[data-agent-overlay="external"]').contains(focus));
    assert.ok(focus.matches('button:enabled, input:enabled'));
    if (claimBoth) {
      assert.ok(get('input[value="external-b"]').disabled);
      assert.ok(focus.matches('[data-agent-close-overlay]'));
    } else {
      assert.equal(get('input[value="external-b"]').disabled, false);
    }
    focus.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    assert.equal(doc.querySelector('[data-agent-overlay="external"]'), null);
    assert.equal(doc.activeElement, get('#agent-more'));
  });
}

test('每段演示对话带所属项目快照，切项目后头部作用域不再跟着画布走', async t => {
  const {w, get, click} = await openDemo(t);
  const intcName = get('#projectHeading').textContent;
  assert.equal(get('.agent-scope').textContent, intcName);
  const state = w.FWAgent.state();
  assert.equal(state.conversation.projectId, 'demo-intc');
  assert.equal(state.conversation.projectName, intcName);
  click('[data-project="scratch"]');
  const scratchName = get('#projectHeading').textContent;
  assert.equal(scratchName, '随手记');
  // 随手记有自己的演示对话，不串用 INTC 那段。
  assert.equal(w.FWAgent.state().conversation.projectId, 'scratch');
  assert.equal(w.FWAgent.state().conversation.projectName, '随手记');
  assert.equal(get('.agent-scope').textContent, '随手记');
  assert.equal(get('.agent-scope').title, '对话所属项目：随手记 · 对话演示仅本次页面保留 · 刷新后重置');
  click('[data-project="demo-intc"]');
  assert.equal(get('.agent-scope').textContent, intcName);
});

test('对话归属与画布项目不一致时，工具栏禁用并提示切回该项目', async t => {
  const {w, get, click, selectNode} = await openDemo(t);
  const own = w.FWAgent.canAttach(['card-1'], 'demo-intc', {
    projectId: 'demo-intc',
    conversation: {projectId: 'scratch', projectName: '随手记'},
  });
  assert.equal(own.allowed, false);
  assert.equal(own.reason, '这段对话属于「随手记」，切回该项目后可加入');
  assert.equal(w.FWAgent.canAttach(['card-1']).allowed, true);
  // 工具栏按快照禁用，并把原因显示成可见文案（不只靠 title）。
  const original = w.FWAgent.target;
  w.FWAgent.target = () => ({projectId: 'scratch', conversation: {projectId: 'scratch', projectName: '随手记'}});
  selectNode('card-1');
  w.FWObjects.refresh();
  assert.equal(get('[data-action="agent-pending"]').disabled, true);
  assert.equal(get('[data-action="agent-fixed"]').disabled, true);
  assert.equal(get('#agent-selection-reason').textContent, '这段对话属于「随手记」，切回该项目后可加入');
  w.FWAgent.target = original;
  w.FWObjects.refresh();
  assert.equal(get('[data-action="agent-pending"]').disabled, false);
  click('[data-action="agent-pending"]');
  assert.equal(get('#toast').textContent.includes('切回该项目后可加入'), false);
});

test('面板收起时加卡只给 toast 与持久入口，不自动展开', async t => {
  const {w, doc, get, click, selectNode} = await openDemo(t);
  const before = w.FWAgent.state();
  const uniqueIds = new Set([...before.pending, ...before.fixed].map(item => item.id));
  uniqueIds.add('card-3');
  click('#agent-collapse');
  assert.equal(get('#agentHost').hidden, true);
  selectNode('card-3');
  click('[data-action="agent-pending"]');
  assert.equal(get('#agentHost').hidden, true, '面板不得自动展开');
  assert.match(get('#toast').textContent, /已插入〔下一次阅读，带着这些问题〕到光标处/);
  assert.ok(doc.querySelector('#toast [data-agent-jump]'), 'toast 里要有真实的去输入区按钮');
  assert.equal(get('#agentJump').hidden, false, '持久入口在面板收起时可见');
  assert.match(get('#agentJump').textContent, new RegExp('去输入区 · ' + uniqueIds.size));
  click('#agentJump');
  assert.equal(get('#agentHost').hidden, false);
  assert.equal(doc.activeElement, get('#agent-draft'));
  assert.equal(get('#agentJump').hidden, true, '面板展开后持久入口隐藏');
});

test('图片与 PDF 可加入并显示类型图标；移除后焦点按顺序移动', async t => {
  const {w, doc, get, all, click, selectNode} = await openDemo(t);
  w.FW.transact('插入演示图片与 PDF', project => {
    project.nodes.push({id: 'demo-image-1', type: 'image', x: 120, y: 760, w: 180, h: 120, title: '演示截图', src: 'assets/logo-mark.svg'});
    project.nodes.push({id: 'demo-pdf-1', type: 'pdf', x: 340, y: 760, w: 180, h: 120, title: '演示年报.pdf'});
  });
  click('#agent-new');
  selectNode('demo-image-1');
  click('[data-action="agent-pending"]');
  selectNode('demo-pdf-1');
  click('[data-action="agent-pending"]');
  assert.deepEqual(all('#agent-draft .agent-inline-ref').map(link => link.textContent), ['演示截图', '演示年报.pdf']);
  selectNode('demo-image-1');
  selectNode('demo-pdf-1', true);
  click('[data-action="agent-fixed"]');
  click('details.agent-fixed summary');
  const chips = all('details.agent-fixed .agent-chip').map(chip => ({
    kind: chip.dataset.chipKind, label: chip.querySelector('[data-agent-open]').textContent,
    icon: !!chip.querySelector('.agent-chip-icon svg'),
  }));
  assert.deepEqual(chips, [
    {kind: 'image', label: '演示截图', icon: true},
    {kind: 'pdf', label: '演示年报.pdf', icon: true},
  ]);
  const firstRemove = '[data-agent-remove-chip="fixed"][data-chip-index="0"]';
  get(firstRemove).focus();
  click(firstRemove);
  assert.equal(doc.activeElement, get(firstRemove));
  click(firstRemove);
  assert.equal(doc.activeElement, get('#agent-draft'));
  assert.equal(all('#agent-draft .agent-inline-ref').length, 2);
});

test('审批卡渲染在所属回合之后、下一段说明之前', async t => {
  const {w, get, all, click} = await openDemo(t);
  // 财报对话里已处理过的审批：回执留在原位（第 3 条），不跳到末尾。
  const financeOrder = [...get('.agent-messages-inner').children].map(el => el.dataset.messageId || el.className);
  assert.equal(financeOrder[2], 'finance-receipt-0');
  assert.equal(financeOrder[3], 'finance-user-1');
  assert.match(get('[data-message-id="finance-receipt-0"]').textContent, /已批准 · 演示/);
  // 估值对话：待批准卡在它那一轮之后，下一段说明之前。
  const select = get('#agent-conversations');
  select.value = 'valuation';
  select.dispatchEvent(new w.Event('change', {bubbles: true}));
  const order = [...get('.agent-messages-inner').children].map(el => el.dataset.messageId || el.className);
  const requestIndex = order.indexOf('valuation-request-1');
  assert.equal(order[requestIndex - 1], 'valuation-ai-1');
  assert.equal(order[requestIndex + 1], 'valuation-note-1');
  assert.equal(get('.agent-request').dataset.turnIndex, '0');
  click('[data-agent-decision="accept"]');
  await new Promise(resolve=>w.setTimeout(resolve,320));
  // 处理后仍是同一个位置，并且只占一行。
  const after = [...get('.agent-messages-inner').children].map(el => el.dataset.messageId || el.className);
  assert.equal(after[requestIndex], 'valuation-request-1');
  assert.ok(get('[data-message-id="valuation-request-1"]').classList.contains('agent-receipt'));
  assert.equal(all('.agent-request:not(.processed)').length, 1);
});

test('新项目选中不支持的形状时，两种加入操作都保留无对话状态', async t => {
  const {w, doc, get, click, selectNode} = await openDemo(t);
  const shape = w.FW.project().nodes.find(node => node.id === 'shape-1');
  click('#newProject');
  get('.fw-dialog input').value = '只有一个形状';
  click('.fw-dialog [data-confirm]');
  w.FW.transact('放入形状', project => project.nodes.push({...shape}));
  selectNode(shape.id);
  for (const action of ['agent-pending', 'agent-fixed']) {
    click('[data-action="' + action + '"]');
    assert.equal(w.FWAgent.state().conversation, null);
    assert.match(get('#toast').textContent, /形状.*暂不支持加入提问/);
    assert.equal(doc.querySelector('#toast [data-agent-jump]'), null);
  }
});

test('混合选区重复加入保留每一处引用，固定去重，分别说明不支持的对象', async t => {
  const {get, all, click, selectNode} = await openDemo(t);
  click('#agent-new');
  const ids = ['card-1', 'card-4', 'card-3'];
  selectNode('card-1');
  for (const id of [...ids.slice(1), 'shape-1']) selectNode(id, true);
  assert.equal(get('[data-action="agent-fixed"]').disabled, false);
  assert.equal(get('[data-action="agent-pending"]').disabled, false);
  for (const [added, duplicate] of [[3, 0], [0, 3]]) {
    click('[data-action="agent-fixed"]');
    const feedback = get('#toast').textContent;
    assert.match(feedback, new RegExp('新增 ' + added + ' 个'));
    if (duplicate) assert.match(feedback, /3 个已在本对话固定中/);
    assert.match(feedback, /1 个形状暂不支持加入提问/);
    assert.equal(all('[data-agent-remove-chip="fixed"]').length, 3);
  }
  for (const expected of [ids, [...ids, ...ids]]) {
    click('[data-action="agent-pending"]');
    assert.match(get('#toast').textContent, /1 个形状暂不支持加入提问/);
    assert.deepEqual(all('#agent-draft .agent-inline-ref').map(link => link.dataset.agentOpen), expected);
    assert.equal(all('[data-agent-remove-chip="fixed"]').length, 3);
  }
});

test('发送前的材料数与发送快照一致，删除与撤销更新数量并保留句中原文', async t => {
  const {w, get, click, selectNode, draft} = await openDemo(t);
  click('#agent-new');
  draft('用这两张卡核对');
  selectNode('card-1');
  click('[data-action="agent-pending"]');
  click('[data-action="agent-pending"]');
  click('[data-action="agent-fixed"]');
  selectNode('card-2');
  click('[data-action="agent-pending"]');
  const hint = () => get('#agent-turn-status').textContent;
  assert.equal(hint(), '本次发送将使用 2 份材料');
  assert.equal(get('#agent-material-detail').textContent, '句中引用 3 处 · 固定 1 项 · 已去重');
  const before = get('#agent-draft').textContent;
  w.FWCanvas.remove();
  assert.equal(hint(), '本次发送将使用 1 份材料');
  assert.equal(get('#agent-draft').textContent, before);
  click('#undo');
  assert.equal(hint(), '本次发送将使用 2 份材料');
  click('#agent-primary');
  const user = w.FWAgent.target().conversation.messages.find(message => message.role === 'user');
  assert.deepEqual(Array.from(user.materials, item => item.id).sort(), ['card-1','card-2']);
  assert.doesNotMatch(hint(), /本次发送将使用/);
  assert.equal(get('#agent-material-detail').textContent, '');
});
