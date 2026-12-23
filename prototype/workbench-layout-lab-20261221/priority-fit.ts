declare global {
  interface Window { placePriorityMenu: () => void }
}

// 仅随窄屏实验启用。保留原菜单、焦点、按键、动作及退出路径。
export function installPriority() {
  const workspace = document.querySelector<HTMLElement>('.workspace')!;
  const canvas = workspace.querySelector<HTMLElement>('.canvas')!;
  const style = document.createElement('style');
  style.textContent = `
    #root .workspace[data-lab-coordinated][data-joint-short] {
      @media (pointer: coarse) {
        /* 分隔条左缘距画布右端 12px。最窄样本 388px，五个 44px 按钮与
           分隔线占 221，卡旁操作和横滚提示占 53，对话占 112，余下两道间隙。 */
        --priority-inset: clamp(0px, (var(--canvas-available-width) - 400px) / 3, var(--workspace-gutter));
        .canvas-quick-tools {
          left: calc(var(--priority-inset) - var(--workspace-gutter));
          width: calc(5 * var(--compact-slot) + 1px);
          border-inline: 0;
          background-image: none;
          overflow: visible;
          --compact-scroll: initial;
          > .canvas-tool-divider {
            display: block;
            margin-inline: 0;
            flex: 0 0 1px;
            pointer-events: none;
          }
        }
        .card-actions.card-floating {
          left: calc(2 * var(--priority-inset) + 5 * var(--compact-slot) + 2px) !important;
          width: calc(var(--compact-slot) + 9px);
          border-left: 0;
          border-right-width: 9px;
        }
        .chat-context-tools {
          border-inline: 0;
          gap: 0;
        }
      }
      .canvas-snapshot-menu {
        display: grid;
        grid-auto-flow: column;
        grid-auto-columns: minmax(0, 1fr);
        padding: 1px;
        width: 260px;
        left: var(--priority-x, 4px) !important;
        top: var(--priority-y, 0px) !important;
        > button {
          min-width: 0;
          padding: 1px;
          text-align: center;
          white-space: normal;
          overflow-wrap: anywhere;
          outline-offset: -2px;
        }
      }
      /* 不卸载、重排底栏。只有菜单实际占用该区域时让位，关闭时同步恢复。 */
      &:has(.canvas-snapshot-menu[data-priority-place=bottom]) {
        .canvas-tool-dock, .canvas-zoom-tools { visibility: hidden; }
      }
    }
  `;
  document.head.append(style);
  window.placePriorityMenu = () => {
    const menu = workspace.querySelector<HTMLElement>('.canvas-snapshot-menu');
    if (!menu || !workspace.hasAttribute('data-lab-coordinated')) return;
    const trigger = canvas.querySelector('.canvas-quick-tools [aria-haspopup=menu][aria-expanded=true]');
    if (!trigger) return;
    const row = trigger.closest('.canvas-quick-tools')!.getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    const bounds = canvas.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const protectedBoxes = [...workspace.querySelectorAll(
      '.project-nav,.chat-divider,.topbar,.thought-card,.card-resize,.connector-entry,.card-actions,' +
      '.chat-context-tools,.save-state,.react-flow__attribution,.canvas-tool-lock,.canvas-tool-feedback',
    )].filter(el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .map(el => el.getBoundingClientRect()).filter(b => b.width && b.height);
    // 优先贴近触发器上方。下方只借用创作和缩放所在行，保留锁标、保存状态与署名。
    let place = 'no-fit';
    for (const [kind, y] of [['above', row.top - height - 2], ['bottom', row.bottom + 2]] as const) {
      if (y < bounds.top || y + height > bounds.bottom) continue;
      const obstacles = protectedBoxes.filter(b => b.bottom > y && b.top < y + height);
      const min = bounds.left + 2, max = bounds.right - width - 2;
      const target = button.left + button.width / 2 - width / 2;
      const candidates = [Math.max(min, Math.min(max, target)), min, max,
        ...obstacles.flatMap(b => [b.left - width - 2, b.right + 2])];
      const x = candidates.filter(x => x >= min && x <= max && x <= button.right && x + width >= button.left &&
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
  };
}
