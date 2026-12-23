// 仅在隔离样本上安装。由统一调度的原有状态负责开启、退出和宽窗恢复。
export function installCompact() {
  const workspace = document.querySelector<HTMLElement>('.workspace[data-agent-chat-open]')!;
  const style = document.createElement('style');
  style.textContent = `
    #root .workspace[data-lab-coordinated] {
      --compact-slot: var(--canvas-tool-size);
      --compact-rail: 12px;
      /* 以底栏栈为定位容器。右端 126px 的上半行与署名并排，下半行保留给保存状态。 */
      .canvas-tool-lock {
        position: fixed;
        inset: auto auto 31px calc(100% - 118px);
        margin: 0;
      }
      /* 480px 下原有的底部居中规则会压住创作栏。保持右侧的保存状态列。 */
      .save-state {
        inset: auto calc(100% - var(--canvas-available-width) + 16px) 0 auto;
        margin-inline: 0;
      }
      /* 独立的边框显示双向滑动标记。横滚内容始终裁在标记之前。 */
      :is(.canvas-tool-dock, .card-actions[data-lab-selection-dock]) {
        --compact-scroll: 1;
      }
      @media (pointer: coarse) {
        .canvas-quick-tools, .card-actions.card-floating { --compact-scroll: 1; }
      }
      .canvas-tool-dock {
        gap: 2px;
        width: calc(3 * var(--compact-slot) + 4px + var(--compact-rail));
        @media (pointer: coarse) { width: calc(2 * var(--compact-slot) + 2px + var(--compact-rail)); }
        > .canvas-tool-divider { margin-inline: -2px -1px; }
      }
      .chat-context-tools {
        width: max-content !important;
        max-width: none !important;
        flex-wrap: nowrap;
      }
      .card-actions[data-lab-selection-dock] {
        --compact-rail: 10px;
        left: 158px !important;
        width: calc(2 * var(--compact-slot) + var(--compact-rail));
      }
      @media (pointer: coarse) {
        .canvas-quick-tools {
          width: calc(4 * var(--compact-slot) + var(--compact-rail));
          max-width: none !important;
          .canvas-history-tools { flex: none; gap: 0; }
          > .canvas-tool-divider { margin-inline: 0 -1px; }
          > * { flex: none; }
        }
        .card-actions.card-floating {
          left: 207px !important;
          right: auto !important;
          width: calc(var(--compact-slot) + var(--compact-rail));
        }
      }
      :is(.card-actions[data-lab-selection-dock], .canvas-tool-dock) {
        max-width: none !important;
        > :not(.canvas-tool-divider) { flex: 0 0 var(--compact-slot); }
      }
      .card-actions[data-lab-selection-dock] > .card-icon-wrap button {
        width: var(--compact-slot);
      }
    }
  `;
  // 不改变按钮字号、触控大小或顺序。触控快捷栏也保留原横滚。
  for (const [media, rows] of [
    ['all', '.card-actions[data-lab-selection-dock], .canvas-tool-dock'],
    ['(pointer: coarse)', '.card-actions.card-floating, .canvas-quick-tools'],
  ]) {
    style.textContent += `
      @media ${media} {
        #root .workspace[data-lab-coordinated] :is(${rows}) {
          box-sizing: border-box;
          padding-inline: 0;
          border-inline: 1px solid var(--workspace-line);
          border-right: calc(var(--compact-rail) - 1px) solid transparent;
          background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='9' height='10' viewBox='0 0 9 10'%3E%3Cpath d='M1 5h7M3.3 2.3 1 5l2.3 2.7M5.7 2.3 8 5 5.7 7.7' fill='none' stroke='%233c6053' stroke-width='1.3' stroke-linejoin='round'/%3E%3C/svg%3E");
          background-origin: border-box;
          background-position: right center;
          background-repeat: no-repeat;
          max-width: none !important;
          overflow-x: auto;
          scrollbar-width: none;
          &:not(.canvas-tool-dock) { gap: 0; }
        }
      }`;
  }
  document.head.append(style);
  workspace.addEventListener('scrollend', event => {
    const row = event.target;
    if (!(row instanceof HTMLElement) || !workspace.hasAttribute('data-lab-coordinated') ||
        !row.matches('.canvas-tool-dock,.card-actions.card-floating,.canvas-quick-tools')) return;
    const css = getComputedStyle(row);
    if (!css.getPropertyValue('--compact-scroll')) return;
    const step = parseFloat(css.getPropertyValue('--compact-slot')) + parseFloat(css.columnGap);
    const left = Math.min(row.scrollWidth - row.clientWidth, Math.round(row.scrollLeft / step) * step);
    if (left !== row.scrollLeft) {
      window.layoutStats.writes++;
      row.scrollLeft = left;
    }
  }, true);
}
