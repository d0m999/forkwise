import { DefaultTool } from "@blocksuite/affine-block-surface";
import type { EdgelessToolbarWidget, SeniorTool } from "@blocksuite/affine-widget-edgeless-toolbar";
import { html, nothing, type ReactiveControllerHost } from "lit";

// 上游手势结束时会重建 _disposables。组件的监听随 Lit 连接和断开，跨手势保留。
export function whileConnected(host: ReactiveControllerHost, attach: () => () => void) {
  let detach: (() => void) | undefined;
  host.addController({
    hostConnected() { detach = attach(); },
    hostDisconnected() { detach?.(); detach = undefined; },
  });
}

// S/M 依赖原按钮的拖动控制器，M 还须量取图标。只保留本栏已展示过的这两个按钮。
// 离页时容器不占位、不命中，图标仍有自身尺寸，菜单仍能完成关闭动画。
export function seniorPage(bar: EdgelessToolbarWidget, tools: SeniorTool[]) {
  const start = bar.scrollSeniorToolIndex;
  const page = tools.slice(start, start + bar.scrollSeniorToolSize);
  return tools.map(tool => {
    const shown = page.includes(tool);
    if (!shown) {
      const shape = tool.name === "Shape" && bar.shadowRoot?.querySelector("edgeless-shape-tool-button");
      const basket = tool.name === "Mind Map" && bar.shadowRoot?.querySelector("edgeless-mindmap-tool-button");
      const button = shape || basket;
      if (!button) return nothing;
      if (!button.parentElement!.inert) {
        const handle = button.shadowRoot?.querySelector("edgeless-toolbar-shape-draggable");
        const menu = button.shadowRoot?.querySelector("edgeless-mindmap-menu");
        for (const drag of [handle?.draggableController, basket && basket.draggableController, menu?.draggableController]) {
          if (!drag) continue;
          drag.removeAllEvents();
          if (!drag.states.draggingElement) continue;
          drag.cancel();
          drag.reset();
          // 只退出本次拖动激活的工具。单按 S 选择形状时没有在途拖动。
          const tool = drag === handle?.draggableController ? "shape" : "empty";
          if (bar.gfx.tool.currentToolName$.peek() === tool) bar.gfx.tool.setTool(DefaultTool);
        }
        if (button.popper) {
          button.popper.dispose();
          if (bar.activePopper === button.popper) bar.activePopper = null;
        }
      }
    }
    return html`<div class=${shown ? "senior-tool-item" : "fw-inactive-tool"} ?inert=${!shown}>${tool.content}</div>`;
  });
}
