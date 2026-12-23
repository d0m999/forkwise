// 仅在带 viewport-bridge 的隔离页面中，由 page.evaluate 在建卡前安装。
export function installOverlayFit() {
  const canvas = document.querySelector('.canvas:not([inert])');
  const workspace = canvas?.closest('.workspace');
  if (!('__viewportLab' in window) || !canvas || !workspace) return 'outside-sample';

  const style = document.createElement('style');
  style.textContent = `
    #root .workspace :is(.history-notice, .canvas-tool-hint)[data-lab-placement]:not([data-lab-placement=no-fit]) {
      position: fixed !important;
      inset: var(--lab-y, 0px) auto auto var(--lab-x, 0px) !important;
      transform: none !important;
      width: max-content !important;
      max-width: var(--lab-width) !important;
      white-space: normal !important;
    }
    #root .workspace .history-notice[data-lab-placement=compact] { padding: 0 4px !important; }
  `;
  document.head.append(style);

  const overlays = '.history-notice, .canvas-tool-hint';
  const regions = [
    '.topbar', '.project-nav', '.chat-divider', '.board-resizer', '.canvas-tool-dock', '.canvas-quick-tools',
    '.canvas-zoom-tools', '.canvas-history-tools', '.canvas-tool-lock', '.canvas-tool-feedback',
    '.canvas-placement-feedback', '.creation-tools', '.card-actions', '.chat-context-tools', '.save-state',
    '.connector-style-panel', '.react-flow__attribution', '.workspace-empty img', '.card-visible-tags', '.card-attachments',
    '.card-resize', '.connector-entry', '.connector-endpoint', '[role=menu]', '[role=toolbar]',
  ].join(',');
  const controls = 'button:not(.title-button), textarea, input, select, [contenteditable=true]';
  const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && getComputedStyle(el).clipPath !== 'inset(50%)';

  type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
  const update = () => {
    const active = [...workspace.querySelectorAll<HTMLElement>(overlays)].filter(visible);
    if (!active.length) return;
    // 每避开一个矩形就保留它四边的空位。相邻空位可以重叠，完全被包含的只留大块。
    // DOMRect 的边界是原型访问器，拆分前先取成普通对象，才能用展开语法继承未切的三边。
    const { left, top, right, bottom } = canvas.getBoundingClientRect();
    let spaces: Box[] = [{ left, top, right, bottom }];
    const obstacles: (Box & { source: string })[] = [];
    const reserve = (box: Box, source: string) => {
      if (box.right <= box.left || box.bottom <= box.top || box.right <= left || box.left >= right
        || box.bottom <= top || box.top >= bottom) return;
      obstacles.push({ source, left: box.left, top: box.top, right: box.right, bottom: box.bottom });
      const next = spaces.flatMap(s => {
        if (box.right <= s.left || box.bottom <= s.top || box.left >= s.right || box.top >= s.bottom) return [s];
        return [{ ...s, left: box.right }, { ...s, right: box.left }, { ...s, top: box.bottom }, { ...s, bottom: box.top }]
          .filter(r => r.right > r.left && r.bottom > r.top);
      });
      const area = (r: Box) => (r.right - r.left) * (r.bottom - r.top);
      spaces = [];
      for (const r of next.sort((a, b) => area(b) - area(a))) {
        if (!spaces.some(s => r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom))
          spaces.push(r);
      }
    };
    for (const el of workspace.querySelectorAll(regions + ',' + controls)) {
      // 横滚栏按滚动窗口预留，滚出去的按钮不占用旁边的空位。
      if ((el.matches(regions) || !el.parentElement?.closest(regions)) && visible(el))
        reserve(el.getBoundingClientRect(), el.getAttribute('class') || el.tagName);
    }
    const text = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);
    const range = new Range();
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent?.trim() || el.closest([regions, controls, overlays].join(',')) || !visible(el)) continue;
      // 阅读标题的按钮横跨整张卡。提示不拦截点击，只需避开每行实际文字。输入框则整框预留。
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) reserve(line, 'text:' + el.className);
    }
    for (const path of canvas.querySelectorAll<SVGPathElement>('.canvas-connector:not(.connector-preview) > path')) {
      const matrix = path.getScreenCTM();
      if (!matrix || !visible(path)) continue;
      for (const at of [0, path.getTotalLength()]) {
        const p = path.getPointAtLength(at).matrixTransform(matrix);
        reserve(new DOMRect(p.x - 8, p.y - 8, 16, 16), 'endpoint');
      }
    }

    // 历史通知内容较长，先放它，再给小提示扣掉通知的实测区域。
    active.sort((a, b) => Number(b.matches('.history-notice')) - Number(a.matches('.history-notice')));
    for (const el of active) {
      const notice = el.matches('.history-notice');
      const anchor = (notice ? workspace.querySelector('.canvas-history-tools') ?? canvas : el.parentElement!).getBoundingClientRect();
      let best: { x: number; y: number; score: number } | undefined;
      const widths = [...new Set(spaces.map(r => Math.floor(r.right) - Math.ceil(r.left)))].sort((a, b) => b - a);
      for (const mode of notice ? ['fit', 'compact'] : ['fit']) {
        el.dataset.labPlacement = mode;
        for (const limit of widths) {
          if (limit <= 0) continue;
          el.style.setProperty('--lab-width', limit + 'px');
          const { width, height } = el.getBoundingClientRect();
          if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) continue;
          for (const r of spaces) {
            if (Math.ceil(r.left) + width > r.right || Math.ceil(r.top) + height > r.bottom) continue;
            const x = Math.max(Math.ceil(r.left), Math.min(Math.floor(r.right - width), Math.round(anchor.left)));
            const y = Math.max(Math.ceil(r.top), Math.min(Math.floor(r.bottom - height), Math.round(anchor.top - height - 4)));
            const score = Math.abs(x - anchor.left) + Math.abs(y + height + 4 - anchor.top);
            if (!best || score < best.score) best = { x, y, score };
          }
          if (best) break;
        }
        if (best) break;
      }
      if (best) {
        delete el.dataset.labNoFit;
        // fixed 的原点可能是带 transform 的工具栏。用当前视口坐标校正，不改 React 写入的 left/top。
        const current = el.getBoundingClientRect();
        const css = getComputedStyle(el);
        const x = parseFloat(css.left) + best.x - current.left;
        const y = parseFloat(css.top) + best.y - current.top;
        el.style.setProperty('--lab-x', x + 'px');
        el.style.setProperty('--lab-y', y + 'px');
      } else {
        el.dataset.labPlacement = 'no-fit';
        el.dataset.labNoFit = JSON.stringify({ spaces, obstacles });
      }
      reserve(el.getBoundingClientRect(), el.className);
    }
  };
  // React 提交后在下一帧采样前同步定位。纯 CSS 悬停和键盘提示不必等待尺寸观察回调。
  const sizes = new ResizeObserver(update);
  sizes.observe(canvas);
  for (const el of workspace.querySelectorAll('.canvas-tool-hint')) sizes.observe(el);
  const changes = new MutationObserver(records => {
    if (records.some(r => r.type !== 'attributes' || r.attributeName === 'hidden'
      || !(r.target instanceof Element && r.target.matches(overlays)))) update();
  });
  changes.observe(workspace, { childList: true, subtree: true, characterData: true, attributes: true });
  for (const name of ['scroll', 'pointerover', 'focusin']) workspace.addEventListener(name, update, true);
  update();
  return 'installed';
}
