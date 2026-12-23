// 仅装到带 viewport-bridge 的实验副本。只分配展开导航的覆盖区，不改工作台状态。
export function installSpaceFit() {
  const workspace = document.querySelector<HTMLElement>('.workspace');
  if (!('__viewportLab' in window) || !workspace) return 'outside-sample';
  const lab = window.__viewportLab as { requestDock?: () => { decision: string; release?: () => void } };

  const style = document.createElement('style');
  style.textContent = `
    #root .body-editor > .board-resizer { z-index: 6; }
    #root .workspace:has(> .project-nav[data-lab-host=board]) .body-editor.board-full > .board-scroll,
    #root .workspace:has(> .project-nav[data-lab-host=chat]) .agent-chat-transcript {
      margin-top: var(--lab-reading-gap, 0px);
    }
    #root .workspace > .project-nav[data-lab-space]:not([aria-modal]) {
      top: var(--lab-nav-top) !important;
      bottom: auto !important;
      min-height: 0 !important;
      min-width: 0 !important;
      max-height: var(--lab-nav-height) !important;
      max-width: var(--lab-nav-width) !important;
      overflow: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
    }
    #root .project-nav[data-lab-space] .project-nav-list { min-height: var(--lab-nav-row); }
    #root .project-nav[data-lab-space] .project-nav-workspace { flex-wrap: wrap; }
    #root .project-nav[data-lab-space] .project-nav-workspace > button { flex: none; }
  `;
  document.head.append(style);
  const visible = (el: HTMLElement) => !el.closest('[hidden],[inert]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const all = (selector: string) => [...workspace.querySelectorAll<HTMLElement>(selector)].filter(visible);
  const top = '.topbar, .workspace-projects, .main-views, .workspace-actions, .workspace-controls, .workspace-search';
  const sides = '.chat-divider, .board-resizer';
  const tools = [
    '.canvas-quick-tools', '.canvas-tool-dock', '.canvas-zoom-tools', '.canvas-tool-lock',
    '.canvas-history-tools', '.workspace-empty button', '.card-actions', '.chat-context-tools',
    '.canvas-tool-feedback', '.canvas-placement-feedback', '.save-state', '.recovery-panel',
    '.canvas > .creation-tools', '.canvas > .connector-style-panel',
  ].join(',');
  const watched = [top, sides, tools, '.canvas', '.body-editor', '.board-toolbar', '.board-document',
    '.board-list', '.agent-chat', '.agent-chat-header', '.agent-chat-compose', '.project-nav'].join(',');
  let previous = '';
  let current: HTMLElement | null = null;
  let docked: { bar: HTMLElement; release: () => void } | undefined;
  const update = () => {
    const nav = workspace.querySelector<HTMLElement>(':scope > .project-nav');
    if (!nav || !nav.matches(':not([aria-modal]):has(.nav-heading [aria-pressed=true])')) {
      docked?.release();
      docked = undefined;
      if (nav?.dataset.labSpace) {
        delete nav.dataset.labSpace;
        delete nav.dataset.labHost;
        delete nav.dataset.labConflict;
      }
      current = null;
      return;
    }
    const canvas = all('.canvas')[0];
    const board = all('.body-editor')[0];
    const chat = all('.agent-chat')[0];
    const host = canvas ?? board ?? chat;
    if (!host) {
      docked?.release();
      docked = undefined;
      nav.dataset.labSpace = 'no-fit';
      nav.dataset.labConflict = 'missing-host';
      current = null;
      return;
    }
    const bounds = host.getBoundingClientRect();
    const root = workspace.getBoundingClientRect();
    const hostName = canvas ? 'canvas' : board ? 'board' : 'chat';
    const headers = all(canvas ? top : top + (board ? ',.board-toolbar' : ',.agent-chat-header'));
    const limits = all(sides);
    // 编辑样本先保留下沿，交由 viewport-dock 按真实命中决定是否停靠。
    // 停靠成功后保持到选区或宿主切换，不能因为碰撞已解除就立即撤回。
    const short = bounds.width === 400 && bounds.height === 481 &&
      !!canvas?.querySelector('textarea.card-title,.thought-card[data-lab-auto-title]');
    const bar = short ? all('.card-actions.card-floating')[0] : undefined;
    if (docked && docked.bar !== bar) {
      docked.release();
      docked = undefined;
    }
    const rows = all(canvas ? tools : tools + ',.agent-chat-compose');
    const content = canvas ? [] : all(board
      ? '.board-document,.board-list,.board-reading,.board-save-failure'
      : '.agent-chat-sign-in,.agent-chat-transcript,.agent-chat-error');
    const boxes = [...headers, ...limits, ...rows].map(el => el.getBoundingClientRect());
    const list = nav.querySelector<HTMLElement>('.project-nav-list')!;
    const key = JSON.stringify([hostName, bounds, root, boxes, short, workspace.dataset.labYield,
      workspace.style.getPropertyValue('--canvas-dock-height'),
      workspace.dataset.labCoordinated, document.documentElement.lang, list.childElementCount,
      matchMedia('(pointer: coarse)').matches, nav.querySelector('.project-switch-error')?.textContent]);
    if (current === nav && previous === key) return;
    previous = key;
    current = nav;

    // 先量未受上轮限制的原始面板，保留原本为标题让出的下沿。只在输入改变时
    // 暂停本样式表，避免复制业务节点；同一任务内完成，恢复两级滚动位置。
    const outerScroll = nav.scrollTop, innerScroll = list.scrollTop;
    style.disabled = true;
    const original = nav.getBoundingClientRect();
    const rowHeight = list.querySelector('button')?.getBoundingClientRect().height ?? 0;
    const minRow = rowHeight + 2 * list.clientTop;
    style.disabled = false;
    const left = original.left;
    let right = Math.min(innerWidth, bounds.right, original.right);
    let y = Math.max(0, bounds.top, original.top);
    const bottom = Math.min(innerHeight, bounds.bottom, short ? original.bottom : Infinity);
    const conflicts: string[] = [];
    for (const el of headers) {
      const b = el.getBoundingClientRect();
      if (b.left < right && b.right > left) y = Math.max(y, b.bottom);
    }
    for (const el of limits) {
      const b = el.getBoundingClientRect();
      if (b.top < bottom && b.bottom > y && b.right > left)
        right = Math.min(right, b.left);
    }
    // 导航沿左边缘停放。各障碍提供两个新起点，试其左侧或下方，
    // 同样能容纳原尺寸时优先靠上。只保留有效行高，避免把面板压成一条。
    const occupied = rows.filter(el => !short || !el.matches('.card-actions,.chat-context-tools'))
      .map(el => el.getBoundingClientRect()).filter(b =>
      b.width && b.height && b.left < right && b.right > left && b.top < bottom && b.bottom > y);
    const starts = [y, ...occupied.map(b => b.bottom + 4)];
    const ends = [right, ...occupied.map(b => b.left - 4)];
    let plan = { top: y, width: right - left, height: Math.min(original.height, bottom - y), stop: bottom, area: 0 };
    for (const start of starts) for (const end of ends) {
      const width = end - left;
      if (width <= 0) continue;
      let stop = bottom;
      for (const b of occupied) {
        if (b.left < end && b.bottom > start) stop = Math.min(stop, b.top - 4);
      }
      const height = Math.min(original.height, stop - start);
      if (height < minRow + 2) continue;
      const area = width * height;
      if (area > plan.area) plan = { top: start, width, height, stop, area };
    }
    if (!plan.area) conflicts.push('no-rectangle');
    nav.style.setProperty('--lab-nav-width', Math.max(0, plan.width) + 'px');
    nav.style.setProperty('--lab-nav-height', Math.max(0, plan.height) + 'px');
    nav.style.setProperty('--lab-nav-top', plan.top - root.top + 'px');
    nav.style.setProperty('--lab-nav-row', minRow + 'px');
    nav.dataset.labHost = hostName;
    nav.dataset.labSpace = 'fit';
    // 缩窄后底部按钮可能换行。仅补足外滚的差额，不改变项目列表的内滚取舍，
    // 不越过本候选的工具边界，也不挤占标题或空画布的建卡位置。
    const overflow = nav.scrollHeight - nav.clientHeight;
    if (canvas && plan.area && !short && overflow > 0 && !canvas.querySelector('.workspace-empty')) {
      const panel = nav.getBoundingClientRect();
      let edge = Math.min(plan.stop, panel.bottom + overflow);
      for (const heading of all('.thought-card > .card-heading')) {
        const b = heading.getBoundingClientRect();
        if (b.left < panel.right && b.right > panel.left && b.bottom > panel.bottom)
          edge = Math.min(edge, b.top - 4);
      }
      if (edge > panel.bottom) nav.style.setProperty('--lab-nav-height', edge - panel.top + 'px');
    }
    nav.scrollTop = outerScroll;
    list.scrollTop = innerScroll;
    const actual = nav.getBoundingClientRect();
    if (bar && !docked && lab.requestDock) {
      const result = lab.requestDock();
      if (result.release) docked = { bar, release: result.release };
      if (result.decision === 'no-fit') conflicts.push('selection-dock');
    }
    if (!canvas) {
      // 主视图独占时仅给可滚动内容让出起点，工具头和输入框留在原位。
      workspace.style.setProperty('--lab-reading-gap', actual.height + 4 + 'px');
      const reader = all(board ? '.board-scroll' : '.agent-chat-transcript')[0];
      if (reader && reader.clientHeight < minRow) conflicts.push('reader-height');
    }
    for (const el of content) {
      const b = el.getBoundingClientRect();
      if (b.left < actual.right && b.right > actual.left && b.top < actual.bottom && b.bottom > actual.top)
        conflicts.push(el.className);
    }
    if (actual.right > right || nav.scrollWidth > nav.clientWidth) conflicts.push('width');
    if (actual.bottom > bottom || nav.clientHeight < rowHeight || list.clientHeight < rowHeight)
      conflicts.push('height');
    if (conflicts.length) {
      nav.dataset.labSpace = 'no-fit';
      nav.dataset.labConflict = conflicts.join(',');
    } else {
      delete nav.dataset.labConflict;
      if (nav.scrollHeight > nav.clientHeight) nav.dataset.labSpace = 'outer-scroll';
      else if (list.scrollHeight > list.clientHeight) nav.dataset.labSpace = 'list-scroll';
    }
  };
  const sizes = new ResizeObserver(update);
  const observeSizes = () => {
    sizes.disconnect();
    sizes.observe(workspace);
    for (const el of workspace.querySelectorAll(watched)) sizes.observe(el);
  };
  const changes = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList')) observeSizes();
    if (records.some(r => !(r.target instanceof Element && r.target.closest('.history-notice,.canvas-tool-hint'))))
      update();
  });
  changes.observe(workspace, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['class', 'hidden', 'inert', 'aria-pressed', 'aria-expanded', 'data-chat-only',
      'data-board-full', 'data-lab-yield', 'data-lab-coordinated', 'style'] });
  workspace.addEventListener('scroll', update, true);
  window.addEventListener('resize', update);
  observeSizes();
  update();
  return 'installed';
}
