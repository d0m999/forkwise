// 仅供隔离页面在标题和控件布局稳定后调用 page.evaluate(fitTitle)。
export async function fitTitle() {
  type Viewport = { x: number; y: number; zoom: number };
  const flow = (window as typeof window & {
    __viewportLab: { getViewport(): Viewport; setViewport(viewport: Viewport): Promise<boolean> };
  }).__viewportLab;
  const before = flow.getViewport();
  const pane = document.querySelector('.canvas:not([inert]) .react-flow');
  const workspace = pane?.closest('.workspace');
  const targets = pane?.querySelectorAll<HTMLElement>(
    '.react-flow__node.selected .thought-card > .card-heading > :is(textarea.card-title, .title-button)',
  );
  const element = targets?.length === 1 ? targets[0] : null;
  const article = element?.closest('.thought-card');
  const still = { decision: 'no-fit', tier: null, dx: 0, dy: 0, before, after: before } as const;
  if (!pane || !workspace || !article || !element) {
    return { ...still, geometry: null, reason: 'no-single-title' };
  }

  function rect(node: Element) {
    const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  }
  const canvas = rect(pane);
  const card = rect(article);
  const title = rect(element);
  const editing = element instanceof HTMLTextAreaElement;
  const css = getComputedStyle(element);
  // InlineTitle 已按 scrollHeight 撑开 textarea，包括自动折行和末尾空行。
  // 只扣除上下留白。横向始终保留整行、光标及左右内边距。
  let top = title.top + (parseFloat(css.borderTopWidth) + parseFloat(css.paddingTop)) * before.zoom;
  let bottom = title.bottom - (parseFloat(css.borderBottomWidth) + parseFloat(css.paddingBottom)) * before.zoom;
  if (!editing) {
    const range = document.createRange();
    range.selectNodeContents(element);
    for (const line of range.getClientRects()) {
      top = Math.min(top, line.top);
      bottom = Math.max(bottom, line.bottom);
    }
  }
  const lines = { ...title, top, bottom, height: bottom - top };
  const obstacles = [
    '.topbar', '.project-nav', '.chat-divider', '.canvas-quick-tools', '.canvas-tool-dock',
    '.canvas-tool-lock', '.canvas-tool-hint', '.canvas-tool-feedback', '.canvas-placement-feedback',
    '.canvas-zoom-tools', '.creation-tools', '.card-actions', '.chat-context-tools', '.save-state',
    '.react-flow__attribution',
  ].flatMap(selector => Array.from(workspace.querySelectorAll(selector))
    .filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && getComputedStyle(node).clipPath !== 'inset(50%)')
    .map(node => ({ selector, ...rect(node) }))
    .filter(box => box.width && box.height && box.right > canvas.left && box.left < canvas.right
      && box.bottom > canvas.top && box.top < canvas.bottom));
  const geometry = { canvas, card, title, lines, obstacles, editing };
  if (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth ||
      (getComputedStyle(article).overflowY === 'hidden' && (lines.top < card.top || lines.bottom > card.bottom))) {
    return { ...still, geometry, reason: 'clipped-inside-card' };
  }

  // 各层分别求最近的合法位移。矩形避让的最优解每个轴要么不动，
  // 要么贴住画布或某个障碍的边，因此不用按像素扫描，也不用试移画布。
  // 即使只保留文字，右侧卡框也不能伸进聊天分隔条的拖动热区。
  const minX = canvas.left - card.left;
  const divider = obstacles.find(o => o.selector === '.chat-divider');
  const maxX = Math.min(canvas.right, divider?.left ?? canvas.right) - card.right;
  for (const [tier, box] of [['card', card], ['title', title], ['lines', lines]] as const) {
    const minY = canvas.top - box.top;
    const maxY = canvas.bottom - box.bottom;
    const xs = new Set([0, minX, maxX]);
    const ys = new Set([0, minY, maxY]);
    for (const obstacle of obstacles) {
      xs.add(obstacle.left - box.right).add(obstacle.right - box.left);
      ys.add(obstacle.top - box.bottom).add(obstacle.bottom - box.top);
    }
    let best: { dx: number; dy: number; distance: number } | undefined;
    for (const dx of xs) {
      if (dx < minX || dx > maxX) continue;
      for (const dy of ys) {
        if (dy < minY || dy > maxY) continue;
        const distance = dx * dx + dy * dy;
        if (best && distance >= best.distance) continue;
        if (obstacles.some(o => box.left + dx < o.right && box.right + dx > o.left
          && box.top + dy < o.bottom && box.bottom + dy > o.top)) continue;
        best = { dx, dy, distance };
      }
    }
    if (!best) continue;
    const { dx, dy } = best;
    const result = { tier, dx, dy, before, geometry };
    if (!dx && !dy) return { ...result, decision: 'unchanged', after: before, reason: null } as const;
    const accepted = await flow.setViewport({ ...before, x: before.x + dx, y: before.y + dy });
    return {
      ...result, decision: accepted ? 'pan' : 'rejected', after: flow.getViewport(),
      reason: accepted ? null : 'viewport-rejected',
    } as const;
  }
  return { ...still, geometry, reason: 'no-free-rectangle' };
}
