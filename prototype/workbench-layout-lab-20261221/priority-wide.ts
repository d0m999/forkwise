declare global {
  interface Window { avoidWideNavigation: (menu: HTMLElement, compact: boolean) => void }
}

export function installPriorityWide() {
  const workspace = document.querySelector<HTMLElement>('.workspace')!;
  const canvas = workspace.querySelector<HTMLElement>('.canvas')!;
  window.avoidWideNavigation = (menu, compact) => {
    let shift = '';
    if (!compact && canvas.clientWidth > 432) {
      const nav = workspace.querySelector('.project-nav:not([aria-modal]):has(.nav-heading [aria-pressed=true])');
      if (nav?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
        // React 仍提供纵排菜单的原始位置。以未平移的坐标判交，避免先撤回再测量。
        const panel = nav.getBoundingClientRect();
        const left = parseFloat(menu.style.left), top = parseFloat(menu.style.top);
        const { width, height } = menu.getBoundingClientRect();
        // 保留菜单底部到触发器的间距，只在画布内向右移出导航覆盖的部分。
        if (left < panel.right && left + width > panel.left && top < panel.bottom && top + height > panel.top &&
            panel.right + width <= canvas.getBoundingClientRect().right) {
          shift = panel.right - left + 'px';
        }
      }
    }
    if (menu.style.translate !== shift) {
      window.layoutStats.writes++;
      menu.style.translate = shift;
    }
  };
}
