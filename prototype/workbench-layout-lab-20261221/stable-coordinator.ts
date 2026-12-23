// 只在联合实验的临时副本运行。所有入口合并到同一次提交后的微任务，
// 不依赖探针的 rAF 注册顺序。只在真实定位命令后跟随应用自己的定位结果。
declare global {
  interface Window {
    stableSpace: () => void;
    stableWatched: string;
    stableOverlay: () => void;
  }
}

export function coordinateLayout(
  workspace: HTMLElement,
  canvas: HTMLElement,
  bind: () => void,
  mode: () => void,
  bar: () => void,
  viewport: (trigger: string, locateZoom: number | undefined) => void,
) {
  const selectors = window.stableWatched;
  const hints = '.history-notice,.canvas-tool-hint';
  const anchor = '.react-flow__viewport,.react-flow__node';
  const title = '.card-heading,.card-title,.title-button,.thought-card';
  const inputs = new Set<string>();
  const pointers = new Set<number>();
  let queued = false;
  let locateZoom: number | undefined;
  let toolsDirty = false;
  let spaceDirty = false;
  let barDirty = false;
  let treeDirty = false;
  let measured = new Set<Element>();
  const flush = () => {
    queued = false;
    const reasons = [...inputs].join('+');
    inputs.clear();
    if (treeDirty) {
      treeDirty = false;
      // 导航、提示和停靠栏是本轮的输出。其内在内容由下方 DOM 入口跟踪，
      // 避免在 ResizeObserver 正交付时又改动它正在观察的盒子。
      const next = new Set(workspace.querySelectorAll(
        '.canvas,.card-heading,.topbar,.main-views,.workspace-search,.workspace-actions,' +
        '.chat-divider,.board-resizer,.board-toolbar,.agent-chat-header,.agent-chat-compose',
      ));
      for (const el of measured) if (!next.has(el)) sizes.unobserve(el);
      for (const el of next) if (!measured.has(el)) sizes.observe(el, { box: 'border-box' });
      measured = next;
      bind();
    }
    if (toolsDirty) mode();
    if (barDirty || toolsDirty) bar();
    if (spaceDirty || toolsDirty || barDirty) window.stableSpace();
    if (!pointers.size && (spaceDirty || toolsDirty || locateZoom !== undefined)) viewport(reasons, locateZoom);
    spaceDirty = toolsDirty = barDirty = false;
    window.stableOverlay();
  };
  const schedule = (reason: string) => {
    inputs.add(reason);
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  };

  // pointerdown / wheel 后即使上次定位的高亮仍在，也不再纠正用户的视野。
  window.addEventListener('pointerdown', e => {
    locateZoom = undefined;
    pointers.add(e.pointerId);
  }, true);
  const stopLocate = () => { locateZoom = undefined; };
  window.addEventListener('wheel', stopLocate, true);
  window.addEventListener('keydown', stopLocate, true);
  const release = (e: PointerEvent) => {
    if (pointers.delete(e.pointerId) && !pointers.size) {
      spaceDirty = true;
      schedule('release');
    }
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', () => { pointers.clear(); stopLocate(); });
  workspace.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest(
      '.board-navigation button:is([aria-label="在画布中定位"],[aria-label="Locate on canvas"])',
    )) {
      const flow = (window as typeof window & { __viewportLab: { getViewport(): { zoom: number } } }).__viewportLab;
      locateZoom = flow.getViewport().zoom;
    } else stopLocate();
  }, true);
  window.addEventListener('resize', () => {
    // 必须在现有浮栏测量前同步解除短窗约束，避免残留 bottom 影响宽窗高度。
    stopLocate();
    mode();
    spaceDirty = barDirty = true;
    schedule('resize');
  }, true);
  for (const event of ['scroll', 'focusin', 'pointerover', 'pointerout'])
    workspace.addEventListener(event, () => schedule(event), true);

  const sizes = new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (target === canvas || target.matches('.card-heading')) toolsDirty = true;
      if (target.matches('.board-resizer,.chat-divider')) barDirty = true;
      spaceDirty = true;
    }
    schedule('size');
  });
  sizes.observe(workspace);
  const changes = new MutationObserver(records => {
    for (const { type, target, attributeName } of records) {
      if (!(target instanceof Element)) {
        if (target.parentElement?.closest('.card-heading')) toolsDirty = true;
        schedule('text');
        continue;
      }
      if (target.closest(hints)) {
        if (attributeName !== 'style') schedule('hint');
        continue;
      }
      if (type === 'childList') {
        treeDirty = true;
        spaceDirty = barDirty = true;
        if (canvas.contains(target) || target === workspace || target.matches('.nav-heading')) toolsDirty = true;
        schedule('content');
      } else if (target.matches(anchor)) {
        // 单纯平移、缩放和拖动仅改变浮层锚点。普通选区变化也不能被当成定位命令。
        if (attributeName === 'class' && target.matches('.react-flow__node')) {
          spaceDirty = barDirty = true;
          schedule('selection');
        } else schedule('anchor');
      } else if (target.matches(title)) {
        toolsDirty = true;
        schedule('title');
      } else if (target === workspace || target.matches(selectors) || target.contains(canvas) ||
                 target.matches('.nav-heading button')) {
        if (target.matches('.project-nav') && attributeName === 'style') continue;
        if (target === canvas || target.contains(canvas) && attributeName !== 'style' ||
            target.matches('.nav-heading button')) toolsDirty = true;
        spaceDirty = barDirty = true;
        schedule('host');
      } else schedule('overlay');
    }
  });
  changes.observe(workspace, { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['class', 'hidden', 'inert', 'aria-pressed', 'aria-expanded', 'data-chat-only',
      'data-board-full', 'style'] });
  treeDirty = toolsDirty = spaceDirty = true;
  schedule('install');
}
