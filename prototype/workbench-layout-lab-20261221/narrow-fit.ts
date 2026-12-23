// 只在隔离的 A 页面运行。每次导航后由 Playwright 调用 page.evaluate(installNarrowFit)。
export function installNarrowFit() {
  if (document.getElementById('lab-narrow-fit')) return;
  const style = document.createElement('style');
  style.id = 'lab-narrow-fit';
  style.textContent = `
    .canvas[data-lab-fit] .canvas-quick-tools .canvas-tool-lock { order: 1; }
    .canvas[data-lab-fit="scroll"] {
      .canvas-quick-tools {
        width: var(--fit-window);
        overflow-x: auto;
        overscroll-behavior-x: contain;
        scrollbar-width: none;
        touch-action: pan-x;
        > * { flex: none; }
      }
      /* fixed 以带 transform 的原工具栈为参照，锁标不跟随滚动。 */
      .canvas-tool-lock {
        position: fixed;
        left: var(--fit-lock-left);
        top: var(--fit-lock-top);
      }
      > .workspace-empty {
        left: var(--fit-start) !important;
        right: var(--fit-end) !important;
      }
    }
    .canvas[data-lab-fit] > .workspace-empty button { width: max-content; white-space: nowrap; }
    /* 菜单仍由原 Portal 打开、关闭和还焦，只修正本场景的横向锚点。 */
    .workspace:has(.canvas[data-lab-fit]) > [data-workspace-tools="canvas"] > .canvas-snapshot-menu[data-lab-menu] {
      left: var(--fit-menu-left) !important;
    }
    /* 只让常用样式四行的行距和内边距收紧，保留原热区和面板内滚动。 */
    @media (pointer: coarse) {
      .canvas[data-lab-fit] > .creation-tools.connector-style-panel:has(
        > [data-setting="lineWidth"]:last-child
      ) {
        max-height: var(--fit-panel);
        padding-block: 4px;
        row-gap: 3px;
      }
    }
    /* 横滚栏内的提示也使用导航下方的空位，避开右侧样式板。 */
    #project-canvas[data-lab-fit] .canvas-dock-stack .canvas-quick-tools .canvas-tool-hint,
    #project-canvas[data-lab-tight-hints] .canvas-dock-stack .canvas-tool-dock .canvas-tool-hint {
      position: fixed;
      inset: auto auto var(--fit-hint-bottom) var(--fit-hint-left);
      transform: none;
      width: max-content;
      max-width: var(--fit-hint-width);
      white-space: normal;
      line-height: 15px;
      padding: 2px 6px;
    }
  `;
  document.head.append(style);

  let active: HTMLElement | undefined;
  let frame = 0;
  const observed = new Set<Element>();
  const resize = new ResizeObserver(schedule);
  function schedule() {
    if (!frame) frame = requestAnimationFrame(fit);
  }
  function fit() {
    frame = 0;
    const workspace = document.querySelector('.workspace[data-agent-chat-open][data-compact-navigation]:not([data-chat-only])');
    const nav = workspace?.querySelector(':scope > .project-nav:not([aria-modal]):has(.nav-heading [aria-pressed=true])');
    const divider = workspace?.querySelector('.chat-divider');
    const canvas = workspace?.querySelector<HTMLElement>('.canvas:not([inert], .with-editor, [data-no-projects=true])');
    const quick = canvas?.querySelector('.canvas-quick-tools');
    const cta = canvas?.querySelector(':scope > .workspace-empty button');
    const panel = canvas?.querySelector(':scope > .creation-tools.connector-style-panel');
    const popup = workspace?.querySelector<HTMLElement>(':scope > [data-workspace-tools="canvas"] > .canvas-snapshot-menu');
    const lock = quick?.querySelector('.canvas-tool-lock');
    const buttons = Array.from(quick?.querySelectorAll('button.canvas-tool-button') ?? []);
    const inputs = new Set([canvas, nav, divider, panel, popup, quick, cta, lock, ...buttons].filter((e): e is Element => !!e));
    for (const e of observed) {
      if (!inputs.has(e)) { resize.unobserve(e); observed.delete(e); }
    }
    for (const e of inputs) {
      if (!observed.has(e)) { resize.observe(e, { box: 'border-box' }); observed.add(e); }
    }

    if (!canvas || !nav || !divider || !quick || !cta || !panel || !buttons.length ||
        canvas.querySelector('.canvas-tool-feedback:not(:empty)')) {
      active?.removeAttribute('data-lab-fit');
      active?.removeAttribute('data-lab-tight-hints');
      active = undefined;
      return;
    }
    active = canvas;
    const bounds = canvas.getBoundingClientRect();
    const rail = divider.getBoundingClientRect();
    const stack = quick.parentElement!.getBoundingClientRect();
    const row = quick.getBoundingClientRect();
    const card = cta.getBoundingClientRect();
    const navigation = nav.getBoundingClientRect();
    const styles = panel.getBoundingClientRect();
    const box = lock?.getBoundingClientRect();
    const css = getComputedStyle(quick);
    const gap = parseFloat(getComputedStyle(canvas).getPropertyValue('--quick-gap'));
    const lockSpace = lock && box ? box.width + parseFloat(getComputedStyle(lock).marginLeft)
      + parseFloat(getComputedStyle(lock).marginRight) + parseFloat(css.columnGap) : 0;
    const right = Math.min(bounds.right, rail.left) - gap;
    const budget = right - card.width - gap - lockSpace - row.left;
    const sameRow = card.bottom > row.top && card.top < row.bottom;

    // 按钮相对首项的距离不受 scrollLeft 影响，包含历史组、分隔线和真实间距。
    const rects = buttons.map(button => button.getBoundingClientRect());
    const edges = parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft)
      + parseFloat(css.paddingRight) + parseFloat(css.borderRightWidth);
    const widths = rects.map(r => r.right - rects[0]!.left + edges);
    const scroll = sameRow && widths.at(-1)! > budget;
    const width = widths.findLast(w => w <= budget);
    const geometry = {
      'hint-left': navigation.left - stack.left,
      'hint-width': Math.min(navigation.right, styles.left) - navigation.left,
      'hint-bottom': stack.bottom - row.top + gap / 2,
      panel: row.top - styles.top - gap,
      ...(scroll && width !== undefined && {
        window: width,
        'lock-left': row.left + width - stack.left + parseFloat(css.columnGap),
        'lock-top': row.top + (row.height - (box?.height ?? 0)) / 2 - stack.top,
        start: row.left + width + lockSpace + gap - bounds.left,
        end: bounds.right - right,
      }),
    };
    const trigger = buttons.findIndex(button => button.matches('[aria-haspopup=menu][aria-expanded=true]'));
    if (popup && trigger >= 0) {
      const floating = popup.getBoundingClientRect();
      const left = navigation.right + gap;
      const line = panel.querySelector('[data-setting="lineWidth"] select')?.getBoundingClientRect();
      // 先避开整块样式板，其次保住线宽。两侧都放不下时只在菜单打开期间覆盖样式。
      let limit = right;
      for (const obstacle of [styles, line]) {
        if (!obstacle || floating.top >= obstacle.bottom || floating.bottom <= obstacle.top) break;
        if (obstacle.left - gap - left >= floating.width) {
          limit = Math.min(right, obstacle.left - gap);
          break;
        }
      }
      if (left + floating.width <= limit) {
        const x = Math.max(left, Math.min(rects[trigger]!.left, limit - floating.width));
        popup.style.setProperty('--fit-menu-left', x + 'px');
        popup.toggleAttribute('data-lab-menu', true);
      } else {
        popup.removeAttribute('data-lab-menu');
      }
    }
    for (const [name, value] of Object.entries(geometry)) {
      const property = '--fit-' + name;
      if (canvas.style.getPropertyValue(property) !== value + 'px') canvas.style.setProperty(property, value + 'px');
    }
    const mode = !scroll ? 'natural' : width === undefined ? 'no-fit' : 'scroll';
    if (canvas.dataset.labFit !== mode) canvas.dataset.labFit = mode;
    canvas.toggleAttribute('data-lab-tight-hints', styles.bottom > navigation.bottom);
  }
  new MutationObserver(schedule).observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-pressed', 'aria-expanded', 'data-agent-chat-open', 'data-compact-navigation', 'inert', 'lang'],
  });
  fit();
}
