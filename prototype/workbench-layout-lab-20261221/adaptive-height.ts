// 仅由实验在核对自动高度、无正文和无标签后给目标 article 加 data-lab-auto-title。
export function installAdaptiveHeight() {
  const style = document.createElement('style');
  style.textContent = `
    /* 极矮窗沿用原有的标题滚动。其余窗口由标题自然撑开卡片和 React Flow 外框。
       退出编辑后按钮接替输入框，直到实验解除标记，避免布局回读前退回旧高度。 */
    @media (height > 310px), (width > 500px) {
      .canvas .react-flow__node:has(> .thought-card[data-lab-auto-title]):not(:has(
        .preview-region, .card-visible-tags, .card-attachments, .card-ai-origin
      )) {
        height: auto !important;
        & > .thought-card { height: auto; }
      }
    }
  `;
  document.head.append(style);
}
