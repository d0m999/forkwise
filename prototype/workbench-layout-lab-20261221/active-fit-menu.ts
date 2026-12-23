// 注入 V3 installPriority，同一轮已完成当前对象、导航、分隔条和工具栏布局。
function activeMenuPlacement(workspace: HTMLElement, canvas: HTMLElement) {
  const style = document.createElement('style');
  style.textContent = `
    #root .workspace :is(.canvas-snapshot-menu,.card-popup)[data-priority-place]:not([data-priority-place=no-fit]) {
      left: var(--priority-x) !important;
      top: var(--priority-y) !important;
    }
    /* 只重排有直属动作的「更多」，不改按钮字号、内边距、事件和焦点顺序。 */
    #root .workspace[data-lab-coordinated] .card-popup:has(> button) {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: var(--active-slot, max-content);
      align-items: center;
      width: var(--active-width, max-content);
      box-sizing: border-box;
      padding: 1px 0;
      border-right: 12px solid transparent;
      background-origin: border-box;
      background-position: right center;
      background-repeat: no-repeat;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='11' height='10'%3E%3Cpath d='M1 5h9M4 2 1 5l3 3M7 2l3 3-3 3' fill='none' stroke='%233c6053' stroke-width='1.3'/%3E%3C/svg%3E");
      overflow-x: auto;
      scrollbar-width: none;
      scroll-snap-type: x mandatory;
      > :is(.card-popup-heading,button) {
        width: max-content;
        justify-self: start;
        scroll-snap-align: start;
      }
      button { outline-offset: -2px; }
    }
  `;
  document.head.append(style);

  window.placePriorityMenu = () => {
    const menus = workspace.querySelectorAll<HTMLElement>('.canvas-snapshot-menu,.card-popup');
    if (!menus.length) return;
    const bounds = canvas.getBoundingClientRect();
    const left = Math.max(0, bounds.left) + 2, right = Math.min(innerWidth, bounds.right) - 2;
    const top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
    const protectedBoxes = [...workspace.querySelectorAll(
      '.project-nav,.chat-divider,.board-resizer,.topbar,.thought-card,.card-resize,.connector-entry,' +
      '.card-actions,.chat-context-tools,.save-state,.react-flow__attribution,.canvas-tool-lock,' +
      '.canvas-tool-feedback,.canvas-placement-feedback,.canvas-quick-tools,.canvas-history-tools,' +
      '.canvas-tool-dock,.canvas-zoom-tools,.creation-tools,.connector-style-panel',
    )].filter(el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .map(el => ({ box: el.getBoundingClientRect(), borrowed: el.matches('.canvas-tool-dock,.canvas-zoom-tools') }))
      .filter(({ box }) => box.width && box.height && box.bottom > top && box.top < bottom &&
        box.right > left && box.left < right);

    for (const menu of menus) {
      const quick = menu.matches('.canvas-snapshot-menu');
      const compact = workspace.hasAttribute('data-lab-coordinated');
      const strip = compact && !quick && menu.matches(':has(> button)');
      const trigger = quick ? canvas.querySelector('.canvas-quick-tools [aria-haspopup=menu][aria-expanded=true]')
        : workspace.querySelector('.card-actions [aria-controls="' + CSS.escape(menu.id) + '"]');
      if (!trigger) continue;
      const row = trigger.closest('.canvas-quick-tools,.card-actions')!.getBoundingClientRect();
      const button = trigger.getBoundingClientRect();
      const below = (strip ? canvas.querySelector('.canvas-quick-tools')!.getBoundingClientRect() : row).bottom + 2;
      if (strip) {
        // 以原按钮实际最大宽度为步长，在保存状态、锁标和分隔条之间找整槽。
        // 内部仍为原生滚动，焦点和触控指向的是同一批原控件。
        const items = [...menu.querySelectorAll(':scope > :is(.card-popup-heading,button)')];
        const slot = Math.ceil(Math.max(...items.map(el => el.getBoundingClientRect().width)));
        const css = getComputedStyle(menu);
        const border = parseFloat(css.borderLeftWidth) + parseFloat(css.borderRightWidth);
        const h = menu.getBoundingClientRect().height;
        const occupied = protectedBoxes.filter(({ box, borrowed }) => !borrowed &&
          box.top < below + h && box.bottom > below).map(o => o.box).sort((a,b) => a.left - b.left);
        let from = left, room = 0;
        for (const b of occupied) {
          room = Math.max(room, b.left - 2 - from);
          from = Math.max(from, b.right + 2);
        }
        room = Math.max(room, right - from);
        const count = Math.max(1, Math.min(items.length, Math.floor((room - border) / slot)));
        for (const [name, size] of [['--active-slot', slot], ['--active-width', count * slot + border]] as const) {
          if (menu.style.getPropertyValue(name) !== size + 'px') {
            window.layoutStats.writes++;
            menu.style.setProperty(name, size + 'px');
          }
        }
      }
      const { width, height } = menu.getBoundingClientRect();
      // 直接按本帧触发器和菜单实际高度求位置，禁止复用前一尺寸的 inline top。
      const target = compact ? button.left + button.width / 2 - width / 2 : button.left;
      const above = row.top - height - (compact ? 2 : 4);
      const positions: [string, number][] = [['above', above]];
      if (compact && (strip || quick)) positions.push(['bottom', below]);
      else {
        const ys = [top, bottom - height, ...protectedBoxes.flatMap(({ box }) => [box.top - height - 2, box.bottom + 2])];
        for (const y of ys.sort((a, b) => Math.abs(a - above) - Math.abs(b - above))) positions.push(['free', y]);
      }
      let place = 'no-fit';
      for (const [kind, y] of positions) {
        if (y < top || y + height > bottom) continue;
        const obstacles = protectedBoxes.filter(({ box, borrowed }) =>
          !(kind === 'bottom' && borrowed) && box.bottom > y && box.top < y + height).map(o => o.box);
        const candidates = [target, left, right - width, ...obstacles.flatMap(b => [b.left - width - 2, b.right + 2])];
        const x = candidates.filter(x => x >= left && x + width <= right &&
          (!compact || kind === 'bottom' || (x <= button.right && x + width >= button.left)) &&
          obstacles.every(b => x + width <= b.left || x >= b.right))
          .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
        if (x === undefined) continue;
        for (const [axis, pos] of [['--priority-x', x], ['--priority-y', y]] as const) {
          if (menu.style.getPropertyValue(axis) !== pos + 'px') {
            window.layoutStats.writes++;
            menu.style.setProperty(axis, pos + 'px');
          }
        }
        place = kind;
        break;
      }
      if (menu.dataset.priorityPlace !== place) {
        window.layoutStats.writes++;
        menu.dataset.priorityPlace = place;
      }
      protectedBoxes.push({ box: menu.getBoundingClientRect(), borrowed: false });
    }
  };
}
