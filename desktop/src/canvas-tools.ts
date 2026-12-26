import { EraserTool, penSeniorTool } from "@blocksuite/affine-gfx-brush";
import type { ExtensionType } from "@blocksuite/store";
import { EdgelessToolbarWidget, SeniorToolExtension } from "@blocksuite/affine-widget-edgeless-toolbar";
import { ToolbarModuleExtension } from "@blocksuite/affine-shared/services";
import { BlockFlavourIdentifier } from "@blocksuite/std";
import { css, html } from "lit";
import { EdgelessElementToolbarExtension } from "../.upstream/affine/blocksuite/affine/blocks/root/src/edgeless/configs/toolbar";
import { builtinMiscToolbarConfig } from "../.upstream/affine/blocksuite/affine/blocks/root/src/edgeless/configs/toolbar/misc";

// 窄栏按钮启用时就需要完整的点击区域，避免展开动画裁掉翻页按钮或让「更多」叠在相邻工具上。
EdgelessToolbarWidget.styles = css`
  ${EdgelessToolbarWidget.styles}
  [data-dense-senior="true"] .senior-nav-button-wrapper,
  [data-dense-quick="true"] .quick-tool-more {
    transition: none;
  }
`;

// D406、D584 保留上游绘图工具，去掉橡皮擦及布局锁。
// 此处只组合视图扩展，不改动上游源码或其他工作台的工具配置。
const pen = SeniorToolExtension("pen", ({ block }) => ({
  name: "画笔",
  content: html`<edgeless-pen-tool-button .edgeless=${block}></edgeless-pen-tool-button>`,
}));

const toolbar = ToolbarModuleExtension({
  id: BlockFlavourIdentifier("affine:surface:*"),
  config: {
    ...builtinMiscToolbarConfig,
    actions: builtinMiscToolbarConfig.actions.filter(action =>
      !["b.lock", "c.comment", "d.conversions"].includes(action.id)),
  },
});

export function canvasTools(extensions: ExtensionType[]) {
  return extensions.filter(ext => ext !== EraserTool && !EdgelessElementToolbarExtension.includes(ext))
    .map(ext => ext === penSeniorTool ? pen : ext)
    .concat(toolbar);
}
