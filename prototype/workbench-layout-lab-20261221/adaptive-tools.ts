// 仅用于固定导航、Codex 并排的 400 × 481 隔离样本。在空标题和停靠栏稳定后安装。
export function installAdaptiveTools(mode: 'early' | 'yield' | 'coordinated') {
  const workspace = document.querySelector('.workspace[data-agent-chat-open]');
  const canvas = workspace?.querySelector('.canvas');
  const heading = canvas?.querySelector('.thought-card[data-lab-auto-title] > .card-heading');
  const title = heading?.querySelector<HTMLElement>('textarea.card-title');
  const quick = canvas?.querySelector('.canvas-quick-tools');
  const zoom = canvas?.querySelector('.canvas-zoom-tools');
  const stack = canvas?.querySelector('.canvas-dock-stack');
  const pinned = '.project-nav .nav-heading [aria-pressed=true]';
  if (!workspace?.querySelector(pinned) || !canvas || !heading || !title || !quick || !zoom || !stack ||
      canvas.clientWidth !== 400 || canvas.clientHeight !== 481) return 'outside-sample';

  const single = title.offsetHeight;
  const originalBottom = canvas.getBoundingClientRect().bottom - quick.getBoundingClientRect().bottom;
  const start = zoom.getBoundingClientRect().right + 6 - stack.getBoundingClientRect().left;
  const style = document.createElement('style');
  style.textContent = `
    .workspace[data-lab-yield] {
      /* 导航仍用原来的快捷栏位置计算高度，避免随创作栏变窄而向下扩张。 */
      --quick-bottom: ${originalBottom}px;
      .canvas-dock-stack {
        bottom: 4px;
        width: calc(100% - 2 * var(--workspace-gutter));
        pointer-events: none;
        > * { pointer-events: auto; }
      }
      .canvas-tool-dock {
        margin-inline: ${start}px 126px;
        height: var(--quick-height);
        padding-block: 2px;
        flex-wrap: nowrap;
        justify-content: start;
        overflow-x: auto;
        scrollbar-width: none;
        > * { flex: none; }
        .canvas-tool-hint, .canvas-preset-menu {
          position: fixed;
          left: 50%;
          transform: translateX(-50%);
          max-width: 100%;
        }
      }
      .card-actions.card-floating, .chat-context-tools {
        bottom: calc(4px + var(--quick-height) + var(--quick-gap)) !important;
      }
      .react-flow__attribution {
        left: auto;
        right: 16px !important;
        bottom: 28px !important;
      }
      .save-state {
        bottom: 4px;
        max-width: 116px !important;
        padding: 2px 4px;
      }
    }
  `;
  if (mode === 'coordinated') {
    const navBottom = workspace.querySelector('.project-nav')!.getBoundingClientRect().bottom -
      workspace.getBoundingClientRect().top;
    style.textContent += `
      .workspace[data-lab-coordinated][data-lab-yield] {
        /* 临时保存状态有时占两行。署名和状态共用底行右端的 52px。 */
        .react-flow__attribution { bottom: 35px !important; }
        .save-state { bottom: 0; }
        /* 取消选择后导航可能上移。保留原下沿，项目列表仍可滚动。 */
        &:has(.canvas > .connector-style-panel) > .project-nav {
          bottom: calc(100% - ${navBottom}px);
          overflow-y: auto;
        }
      }
      @media (pointer: fine) {
        /* 删短时鼠标可能停在复位后的图片按钮上。把提示放在创作栏第二行右侧空位。 */
        .workspace[data-lab-coordinated]:not([data-lab-yield]) .canvas-dock-stack .canvas-tool-hint {
          position: fixed;
          inset: auto 8px 10px auto !important;
          transform: none !important;
          max-width: 126px !important;
        }
      }
    `;
  }
  document.head.append(style);

  // 量标题自身，既覆盖软换行，也不受视野缩放和已保存的卡高影响。
  const update = () => {
    const current = heading.querySelector<HTMLElement>(mode === 'early' ? 'textarea.card-title' : '.card-title, .title-button');
    const active = heading.isConnected && canvas.clientWidth === 400 && canvas.clientHeight === 481 &&
      !!workspace.querySelector(pinned);
    if (mode === 'coordinated') workspace.toggleAttribute('data-lab-coordinated', active);
    workspace.toggleAttribute('data-lab-yield', active && !!current && current.offsetHeight > single);
    if (!heading.isConnected) {
      sizes.disconnect();
      replacement.disconnect();
      style.remove();
    }
  };
  const sizes = new ResizeObserver(update);
  sizes.observe(heading);
  sizes.observe(canvas);
  // Enter / Esc 可用等高按钮替换输入框，单看尺寸不能识别早恢复对照组。
  const replacement = new MutationObserver(update);
  replacement.observe(heading, { childList: true });
  return 'installed';
}
