(() => {
  'use strict';

  let nextId = 0;

  function mount(editor, {getQuery, getOptions, onPick, onDismiss}) {
    const list = document.createElement('div');
    list.id = 'agent-mention-list-' + ++nextId;
    list.className = 'agent-mention-picker';
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '引用项目对象');
    document.body.append(list);

    const previousRole = editor.getAttribute('role');
    editor.setAttribute('role', 'combobox');
    editor.setAttribute('aria-autocomplete', 'list');
    editor.setAttribute('aria-expanded', 'false');
    editor.setAttribute('aria-controls', list.id);

    const listeners = new AbortController();
    const {signal} = listeners;
    let current = null;
    let dismissed = null;
    let options = [];
    let rows = [];
    let active = 0;
    let composing = false;
    let lastCompositionEnd = -Infinity;

    const sameQuery = (a, b) => a && b && a.start === b.start && a.end === b.end && a.query === b.query;

    function hide() {
      current = null;
      list.hidden = true;
      editor.setAttribute('aria-expanded', 'false');
      editor.removeAttribute('aria-activedescendant');
    }

    function close() {
      if (!current) return;
      dismissed = current;
      hide();
      onDismiss?.();
    }

    function position() {
      if (list.hidden) return;
      const selection = window.getSelection();
      const range = selection?.rangeCount && selection.getRangeAt(0).cloneRange();
      if (!range || !editor.contains(range.commonAncestorContainer)) return hide();
      range.collapse(true);
      const field = editor.getBoundingClientRect();
      const caret = range.getClientRects?.()[0] || field;
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft || 0) + 8;
      const top = (viewport?.offsetTop || 0) + 8;
      const right = left + (viewport?.width || window.innerWidth) - 16;
      const bottom = top + (viewport?.height || window.innerHeight) - 16;
      const below = Math.max(0, bottom - caret.bottom - 4);
      const above = Math.max(0, caret.top - top - 4);
      // 输入区上沿：选择器宽度跟随输入框（左右各留 12px），向上展开时底部不压住输入框。
      const anchor = editor.closest('.agent-compose-box') || editor;
      const anchorBox = anchor.getBoundingClientRect();
      const width = Math.min(right - left, Math.max(200, anchorBox.width - 24));
      list.style.width = width + 'px';
      const height = Math.min(list.scrollHeight + 2, 288);
      const placeAbove = below < height && above > below;
      list.style.maxHeight = Math.min(288, placeAbove ? Math.min(above, anchorBox.top - top - 8) : below) + 'px';
      list.style.left = Math.max(left, Math.min(anchorBox.left + 12, right - list.offsetWidth)) + 'px';
      list.style.top = (placeAbove ? Math.min(caret.top - list.offsetHeight - 4, anchorBox.top - list.offsetHeight - 8) : caret.bottom + 4) + 'px';
    }

    function select(index) {
      rows[active]?.setAttribute('aria-selected', 'false');
      active = index;
      const row = rows[index];
      if (!row) {
        editor.removeAttribute('aria-activedescendant');
        return;
      }
      row.setAttribute('aria-selected', 'true');
      editor.setAttribute('aria-activedescendant', row.id);
      const bounds = list.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top - 4;
      else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom + 4;
    }

    function update(force = true) {
      const query = document.activeElement === editor && !composing ? getQuery() : null;
      if (!query || sameQuery(query, dismissed)) {
        if (!query) dismissed = null;
        return hide();
      }
      dismissed = null;
      const unchanged = sameQuery(current, query);
      if (unchanged && !force) return position();
      const previousId = unchanged && options[active]?.id;
      current = query;
      options = getOptions(query.query);
      rows = [];
      const content = document.createDocumentFragment();
      let group;
      for (const [index, option] of options.entries()) {
        if (group !== option.group) {
          group = option.group;
          const heading = document.createElement('div');
          heading.className = 'agent-mention-group';
          heading.setAttribute('role', 'presentation');
          heading.textContent = group;
          content.append(heading);
        }
        const row = document.createElement('div');
        row.id = list.id + '-' + index;
        row.className = 'agent-mention-option';
        row.dataset.index = index;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        const title = document.createElement('strong');
        title.textContent = option.title;
        row.append(title);
        if (option.summary) {
          const summary = document.createElement('small');
          summary.textContent = option.summary;
          row.append(summary);
        }
        row.title = [group, option.title, option.summary].filter(Boolean).join(' · ');
        row.setAttribute('aria-label', row.title);
        rows.push(row);
        content.append(row);
      }
      if (!options.length) {
        const empty = document.createElement('div');
        empty.className = 'agent-mention-empty';
        empty.setAttribute('role', 'status');
        empty.textContent = '没有匹配的对象';
        content.append(empty);
      }
      list.replaceChildren(content);
      if (!unchanged) list.scrollTop = 0;
      list.hidden = false;
      editor.setAttribute('aria-expanded', 'true');
      position();
      if (!list.hidden) select(Math.max(0, options.findIndex(option => option.id === previousId)));
    }

    function pick(index) {
      if (!current || !options[index]) return;
      const range = current;
      const option = options[index];
      dismissed = current;
      hide();
      onPick(option, range);
    }

    editor.addEventListener('keydown', event => {
      if (composing || event.isComposing || event.keyCode === 229) {
        if (event.key === 'Enter') event.stopImmediatePropagation();
        return;
      }
      // Safari can dispatch the IME-confirming Enter just after compositionend.
      if (event.key === 'Enter' && performance.now() - lastCompositionEnd < 40) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!current || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') close();
      else if (event.key === 'ArrowDown' && rows.length) select((active + 1) % rows.length);
      else if (event.key === 'ArrowUp' && rows.length) select((active + rows.length - 1) % rows.length);
      else if (event.key === 'Enter' && rows.length) pick(active);
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, {capture: true, signal});
    editor.addEventListener('input', () => update(), {signal});
    editor.addEventListener('compositionstart', () => { composing = true; hide(); }, {signal});
    editor.addEventListener('compositionend', () => {
      composing = false;
      lastCompositionEnd = performance.now();
      update();
    }, {signal});
    editor.addEventListener('focus', () => { dismissed = null; update(); }, {signal});
    editor.addEventListener('blur', close, {signal});
    list.addEventListener('pointerdown', event => event.preventDefault(), {signal});
    list.addEventListener('click', event => {
      const row = event.target.closest('[role="option"]');
      if (row) pick(Number(row.dataset.index));
    }, {signal});
    document.addEventListener('selectionchange', () => update(false), {signal});
    document.addEventListener('pointerdown', event => {
      if (!list.contains(event.target) && !editor.contains(event.target)) close();
    }, {capture: true, signal});
    window.addEventListener('resize', position, {signal});
    window.addEventListener('scroll', event => {
      if (event.target !== list) position();
    }, {capture: true, passive: true, signal});
    window.visualViewport?.addEventListener('resize', position, {signal});
    window.visualViewport?.addEventListener('scroll', position, {signal});
    update();
    return {
      update(force = true) {
        if (force) dismissed = null;
        update(force);
      },
      close,
      destroy() {
        listeners.abort();
        list.remove();
        for (const attribute of ['aria-autocomplete', 'aria-expanded', 'aria-controls', 'aria-activedescendant']) {
          editor.removeAttribute(attribute);
        }
        if (previousRole) editor.setAttribute('role', previousRole);
        else editor.removeAttribute('role');
      }
    };
  }

  window.FWMentionPicker = {mount};
})();
