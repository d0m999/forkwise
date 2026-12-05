// 草稿的坐标与 DOM 文字偏移一致。一个卡片引用占一个位置。
(() => {
'use strict';

const size = part => typeof part === 'string' ? part.length : 1;
const length = parts => parts.reduce((total, part) => total + size(part), 0);

function append(parts, part) {
  if (part === '') return;
  if (typeof part === 'string' && typeof parts.at(-1) === 'string') {
    parts[parts.length - 1] += part;
  } else {
    parts.push(part);
  }
}

function slice(parts, start, end) {
  const result = [];
  let offset = 0;
  for (const part of parts) {
    const next = offset + size(part);
    if (start < next && end > offset) {
      append(result, typeof part === 'string'
        ? part.slice(Math.max(0, start - offset), end - offset)
        : part);
    }
    offset = next;
    if (offset >= end) break;
  }
  return result;
}

function splice(parts, start, end, insertParts) {
  const result = slice(parts, 0, start);
  for (const part of insertParts) append(result, part);
  for (const part of slice(parts, end, Infinity)) append(result, part);
  return result;
}

function mount(el, {parts = [], selection: initial, history = {undo: [], redo: []}, onChange, onSelection, onQuery} = {}) {
  const doc = el.ownerDocument;
  const listeners = new doc.defaultView.AbortController();
  const references = new WeakMap();
  const end = length(parts);
  let saved = initial ? {
    start: Math.max(0, Math.min(initial.start, end)),
    end: Math.max(0, Math.min(initial.end, end)),
    backward: !!initial.backward,
  } : {start: end, end};
  let composing = false;
  const {undo, redo} = history;
  let previousParts = parts, beforeInput = null, beforeComposition = null, typingEnd = null;

  el.setAttribute('contenteditable', 'true');
  el.setAttribute('role', 'textbox');
  el.setAttribute('aria-multiline', 'true');

  function render(next) {
    const fragment = doc.createDocumentFragment();
    for (const part of next) {
      if (typeof part === 'string') {
        fragment.append(doc.createTextNode(part));
        continue;
      }
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = part.kind === 'quote' ? 'agent-inline-ref agent-quote-ref' : 'agent-inline-ref';
      button.setAttribute('contenteditable', 'false');
      // Chrome 的 Home / End 必须能越过整张标签，不能把光标放进按钮文字。
      button.style.userSelect = 'none';
      if (part.kind === 'quote') {
        button.dataset.agentQuote = part.messageId;
        button.title = part.text;
        button.setAttribute('aria-label', '定位 Luna 回答：' + part.text);
      } else {
        button.dataset.agentOpen = part.id;
        button.dataset.agentProject = part.projectId;
        button.dataset.agentTitle = part.title;
        button.setAttribute('aria-label', '打开' + part.title);
      }
      const title = doc.createElement('span');
      title.textContent = part.kind === 'quote' ? 'Luna 回答｜' + part.text.slice(0, 26) : part.title;
      button.append(title);
      references.set(button, part);
      fragment.append(button);
    }
    // 让最后一个换行后也有可见的光标位置。末尾这个 BR 不属于消息。
    if (typeof next.at(-1) === 'string' && next.at(-1).endsWith('\n')) {
      fragment.append(doc.createElement('br'));
    }
    el.replaceChildren(fragment);
    el.toggleAttribute('data-empty', length(next) === 0);
  }

  // 同一次遍历同时记录 DOM 边界和消息内容。浏览器输入法可生成临时的行内节点。
  function contents() {
    const parts = [], leaves = [], positions = new Map();
    let cursor = 0;
    function visit(node) {
      const start = cursor;
      let part;
      if (references.has(node)) part = references.get(node);
      else if (node.nodeType === 3) part = node.data;
      else if (node.nodeName === 'BR') part = node === el.lastChild ? '' : '\n';
      else {
        const offsets = [start];
        for (const child of node.childNodes) {
          visit(child);
          offsets.push(cursor);
        }
        positions.set(node, offsets);
        return;
      }
      append(parts, part);
      cursor += size(part);
      positions.set(node, start);
      if (cursor > start) leaves.push({node, start, end: cursor});
    }
    visit(el);

    function offset(node, at) {
      const position = positions.get(node);
      if (Array.isArray(position)) return position[at];
      if (node.nodeType === 3 && position !== undefined) return position + at;
      // 通过鼠标选择时浏览器也可能返回引用按钮内部的文字位置。
      const ref = node.nodeType === 1 ? node : node.parentElement;
      const boundary = positions.get(ref?.closest('.agent-inline-ref'));
      return boundary === undefined ? position : boundary + (at > 0 ? 1 : 0);
    }
    function point(at) {
      for (const {node, start, end} of leaves) {
        if (at > end) continue;
        if (node.nodeType === 3) return [node, at - start];
        const index = Array.prototype.indexOf.call(node.parentNode.childNodes, node);
        return [node.parentNode, index + (at > start ? 1 : 0)];
      }
      return [el, el.childNodes.length];
    }
    return {parts, offset, point};
  }

  function readSelection(model) {
    const dom = doc.getSelection();
    if (dom?.rangeCount) {
      const range = dom.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        saved = {
          start: model.offset(range.startContainer, range.startOffset),
          end: model.offset(range.endContainer, range.endOffset),
          backward: !range.collapsed && dom.anchorNode === range.endContainer && dom.anchorOffset === range.endOffset,
        };
      }
    }
    return {...saved};
  }
  function selection(model) {
    return doc.activeElement === el ? readSelection(model || contents()) : {...saved};
  }
  function restoreSelection() {
    const model = contents();
    const start = model.point(saved.start), end = model.point(saved.end);
    if (saved.backward) doc.getSelection().setBaseAndExtent(...end, ...start);
    else doc.getSelection().setBaseAndExtent(...start, ...end);
  }
  function focus() {
    if (doc.activeElement === el) restoreSelection();
    else el.focus();
  }
  function query() {
    if (doc.activeElement === el) onQuery?.({composing});
  }
  function snapshot() {
    const model = contents();
    return {parts: model.parts, selection: selection(model)};
  }
  // 原生输入和程序插入的引用共用同一段草稿历史。连续键入可一起撤销。
  function record(before, after, typing = false) {
    if (after.parts.length === before.parts.length &&
        after.parts.every((part, i) => part === before.parts[i])) return;
    const {start, end} = before.selection;
    if (!typing || start !== end || start !== typingEnd) undo.push(before);
    redo.length = 0;
    typingEnd = typing ? after.selection.end : null;
  }
  function apply(state, shouldFocus) {
    beforeInput = null;
    previousParts = state.parts;
    saved = state.selection;
    render(state.parts);
    if (shouldFocus || doc.activeElement === el) focus();
    onChange?.(state.parts, {...saved});
    if (shouldFocus) query();
  }
  function replace(start, end, insertParts, {focus: shouldFocus = true} = {}) {
    const before = snapshot();
    const caret = Math.min(start, length(before.parts)) + length(insertParts);
    const after = {parts: splice(before.parts, start, end, insertParts), selection: {start: caret, end: caret}};
    record(before, after);
    apply(after, shouldFocus);
  }
  function restoreEdit(isRedo) {
    const from = isRedo ? redo : undo;
    const to = isRedo ? undo : redo;
    if (!from.length) return;
    typingEnd = null;
    to.push(snapshot());
    apply(from.pop(), true);
  }
  function listen(target, type, handler) {
    target.addEventListener(type, handler, {signal: listeners.signal});
  }
  listen(el, 'focus', restoreSelection);
  listen(el, 'blur', () => {
    typingEnd = null;
    onSelection?.(readSelection(contents()));
  });
  listen(doc, 'selectionchange', () => {
    if (doc.activeElement !== el) return;
    const previous = saved;
    const current = selection();
    if (previous.start === current.start && previous.end === current.end && !!previous.backward === current.backward) return;
    onSelection?.(current);
    query();
  });
  listen(el, 'input', event => {
    const before = beforeInput || {parts: previousParts, selection: {...saved}};
    const after = snapshot();
    if (!composing && !event.isComposing) record(before, after, event.inputType === 'insertText');
    beforeInput = null;
    previousParts = after.parts;
    el.toggleAttribute('data-empty', !after.parts.length);
    onChange?.(after.parts, after.selection);
    query();
  });
  listen(el, 'compositionstart', () => {
    beforeComposition = snapshot();
    composing = true;
    query();
  });
  listen(el, 'compositionend', () => {
    composing = false;
    if (beforeComposition) record(beforeComposition, snapshot());
    beforeComposition = null;
    query();
  });

  listen(el, 'keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229 || event.altKey ||
        !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    event.stopPropagation();
    restoreEdit(key === 'y' || event.shiftKey);
  });
  listen(el, 'beforeinput', event => {
    if (composing || event.isComposing || !event.cancelable) return;
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      restoreEdit(event.inputType === 'historyRedo');
      return;
    }
    beforeInput = snapshot();
    const newline = ['insertParagraph', 'insertLineBreak'].includes(event.inputType);
    // 一次文字输入也可以包含多行（例如听写）。保留每一个换行的位置。
    const multiline = event.inputType === 'insertText' && /[\r\n]/.test(event.data);
    const backwards = event.inputType === 'deleteContentBackward';
    const forwards = event.inputType === 'deleteContentForward';
    if (!newline && !multiline && !backwards && !forwards) return;
    let {start, end} = beforeInput.selection;
    if ((backwards || forwards) && start === end) {
      const adjacent = backwards ? start - 1 : end;
      const [neighbor] = slice(beforeInput.parts, adjacent, adjacent + 1);
      // 普通文字交给浏览器按字素删除（包括 emoji 和组合字符）。
      if (!neighbor || typeof neighbor === 'string') return;
      start = adjacent;
      end = adjacent + 1;
    }
    event.preventDefault();
    const inserted = multiline ? [event.data.replace(/\r\n?/g, '\n')] : newline ? ['\n'] : [];
    replace(start, end, inserted);
  });
  listen(el, 'paste', event => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    const {start, end} = selection();
    replace(start, end, [text.replace(/\r\n?/g, '\n')]);
  });
  listen(el, 'drop', event => event.preventDefault());

  render(parts);
  return {
    replace, selection, read: () => contents().parts, focus,
    get composing() { return composing; },
    destroy: () => listeners.abort(),
  };
}

window.FWDraft = {mount, splice};
})();
