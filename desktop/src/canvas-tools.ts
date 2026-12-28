import { EdgelessFrameManagerIdentifier } from "@blocksuite/affine-block-frame";
import { DefaultTool } from "@blocksuite/affine-block-surface";
import type { Tooltip } from "@blocksuite/affine-components/tooltip";
import { ConnectorTool } from "@blocksuite/affine-gfx-connector";
import { ShapeTool } from "@blocksuite/affine-gfx-shape";
import type { PointerEventState } from "@blocksuite/std";
import type { GfxController } from "@blocksuite/std/gfx";
import { DblClickAddEdgelessText } from "../.upstream/affine/blocksuite/affine/gfx/text/src/dblclick-add-edgeless-text";
import { EraserTool, penSeniorTool } from "@blocksuite/affine-gfx-brush";
import type { ExtensionType } from "@blocksuite/store";
import { EdgelessToolbarWidget, SeniorToolExtension } from "@blocksuite/affine-widget-edgeless-toolbar";
import { EdgelessToolIconButton } from "../.upstream/affine/blocksuite/affine/widgets/edgeless-toolbar/src/button/tool-icon-button";
import { EdgelessZoomToolbar } from "../.upstream/affine/blocksuite/affine/widgets/edgeless-zoom-toolbar/src/zoom-toolbar";
import { css, html } from "lit";
import { EdgelessElementToolbarExtension } from "../.upstream/affine/blocksuite/affine/blocks/root/src/edgeless/configs/toolbar";
import { connectorExtension } from "./connector-tools";

// 窄栏按钮启用时就需要完整的点击区域，避免展开动画裁掉翻页按钮或让「更多」叠在相邻工具上。
EdgelessToolbarWidget.styles = css`
  ${EdgelessToolbarWidget.styles}
  .edgeless-toolbar-wrapper {
    box-sizing: border-box;
    padding-left: var(--dock-inset, 0px);
    padding-right: var(--tool-inset, 0px);
  }
  .edgeless-toolbar-toggle-control { min-width: 0; max-width: 100%; }
  .quick-tool-more, .senior-nav-button-wrapper { transition: none; }
  .edgeless-toolbar-container { touch-action: pan-x; }
  @container viewport (width < 410px) {
    .edgeless-toolbar-container { padding-inline: 5px; }
    .full-divider { margin-inline: 2px; width: 2px; }
    [data-dense-senior="true"] .senior-nav-button-wrapper:is(.prev,.next),
    [data-dense-quick="true"] .quick-tool-more { margin-inline: 0; }
  }
  @media (any-pointer: coarse) {
    .quick-tools { gap: 2px; --tool-hit: 44px; }
    .quick-tool-item, .quick-tool-more-button, .senior-nav-button,
    [data-dense-senior="true"] .senior-nav-button-wrapper,
    [data-dense-quick="true"] .quick-tool-more { width: 44px; height: 44px; }
    @container viewport (width < 304px) {
      .edgeless-toolbar-container { display: grid; grid-template-columns: 44px 96px 44px; height: 108px; }
      .quick-tools { grid-column: 1 / 3; justify-content: flex-end; }
      .quick-tool-more { grid-column: 3; }
      .full-divider { display: none; }
    }
  }
`;

// 放大实际接收点击的按钮。工具篮和弹出的菜单仍沿用各自的工具尺寸。
EdgelessToolIconButton.styles = css`
  ${EdgelessToolIconButton.styles}
  .icon-container {
    min-width: var(--tool-hit, 0px);
    min-height: var(--tool-hit, 0px);
    justify-content: var(--justify, center);
  }
`;

EdgelessZoomToolbar.styles = css`
  ${EdgelessZoomToolbar.styles}
  .edgeless-zoom-toolbar-container.vertical {
    --tool-hit: 44px;
    display: grid;
    grid-template-columns: repeat(var(--zoom-columns, 4), 44px);
    width: max-content;
    padding: 0;
  }
  .vertical > * { justify-content: center; --justify: center; }
  .vertical .zoom-percent { min-width: var(--tool-hit, 0px); min-height: var(--tool-hit, 0px); }
`;

// D406、D584 保留上游绘图工具，去掉橡皮擦及布局锁。
// 此处只组合视图扩展，不改动上游源码或其他工作台的工具配置。
const pen = SeniorToolExtension("pen", ({ block }) => ({
  name: "画笔",
  content: html`<edgeless-pen-tool-button .edgeless=${block}></edgeless-pen-tool-button>`,
}));

export function canvasTools(extensions: ExtensionType[], locked: () => boolean) {
  // 原生工具完成创建后先清理预览并选中新对象。锁定只在这一步之后复用原来的路径或形状。
  function repeat(tool: ShapeTool | ConnectorTool) {
    if (!locked() || tool.controller.currentToolName$.peek() !== "default" || tool.gfx.selection.selectedIds.length !== 1) return;
    if (tool instanceof ShapeTool) tool.controller.setTool(ShapeTool, tool.activatedOption);
    else tool.controller.setTool(ConnectorTool, tool.activatedOption);
  }
  class DrawingShape extends ShapeTool {
    override click(event: PointerEventState) { super.click(event); repeat(this); }
    override dragEnd() { super.dragEnd(); repeat(this); }
  }
  class DrawingConnector extends ConnectorTool {
    override dragEnd() { super.dragEnd(); repeat(this); }
  }
  return extensions.filter(ext => ext !== EraserTool && ext !== DblClickAddEdgelessText && !EdgelessElementToolbarExtension.includes(ext))
    .map(ext => ext === penSeniorTool ? pen : ext === ShapeTool ? DrawingShape :
      ext === ConnectorTool ? DrawingConnector : connectorExtension(ext));
}

// 先保留原宽及对齐位置。向上也放不下时，找同一高度的横向空位，让上游菜单自己翻页。
function menuPosition(bounds: DOMRect, anchor: number, right: number, height: number,
  preferred: number, content: number, arrow: number, minimum: number, obstacles: DOMRect[]) {
  const levels = obstacles.map(box => box.top).filter(y => y <= anchor).sort((a, b) => b - a);
  obstacles.sort((a, b) => a.left - b.left);
  let best: { width: number; x: number; y: number } | undefined;
  for (const bottom of [anchor, ...levels.flatMap(y => [y - 4, y])]) {
    if (bottom - height < bounds.top) continue;
    const row = obstacles.filter(box => box.top < bottom && box.bottom > bottom - height);
    let start = bounds.left;
    for (const box of [...row, { left: bounds.right, right: bounds.right }]) {
      const space = box.left - start;
      // 翻页箭头悬停时有一半伸出面板，两端都要留出完整的命中区。
      const inset = Math.min(space, preferred) < content ? arrow : 0;
      // 上游以滚动区宽度翻页。收窄时只展示一个完整工具，避免任意步长跳过中间项。
      const width = space - 2 * inset >= preferred ? preferred : minimum;
      if (space - 2 * inset >= width) {
        const x = Math.min(box.left - inset, Math.max(right, start + inset + width)) - right;
        if (!best || width > best.width || width === best.width && Math.abs(x) < Math.abs(best.x)) {
          best = { width, x, y: bottom - anchor };
          if (width === preferred && !x) return best;
        }
      }
      start = Math.max(start, box.right);
    }
  }
  return best;
}

function menuObstacles(bounds: DOMRect) {
  const controls = document.querySelectorAll(".topbar > *, .topbar nav, .actions-bar, .connector-style-panel, .service, .feedback, .welcome h1, .welcome button, .placement, #project-navigation, .card-tools, .title-anchor, .board-resizer, .chat-divider");
  return Array.from(controls, el => el.getBoundingClientRect())
    .filter(box => box.width && box.right > bounds.left && box.left < bounds.right);
}

// 缩放挂在按钮自己的 ShadowRoot 中，保留原生开合、命中和动作。
export function arrangeZoom(canvas: HTMLElement, available: number) {
  const zoom = canvas.querySelector("affine-edgeless-zoom-toolbar-widget");
  const scope = zoom?.shadowRoot?.querySelector("zoom-bar-toggle-button")?.shadowRoot;
  const popup = scope?.querySelector<HTMLElement>(".blocksuite-portal");
  const button = scope?.querySelector("edgeless-tool-icon-button");
  if (button) button.showTooltip = !popup && !matchMedia("(any-pointer: coarse)").matches;
  if (!popup || !zoom) return;
  const bounds = canvas.getBoundingClientRect();
  bounds.width = available;
  const boxes = menuObstacles(bounds);
  const anchor = zoom.getBoundingClientRect();
  // 上游在开关正上方留 4px。只平移这一个 portal，保持四个缩放动作始终各占完整一格。
  for (const columns of [4, 2, 1]) {
    const width = columns * 44 + 2;
    const right = anchor.left + (anchor.width + width) / 2;
    const plan = menuPosition(bounds, anchor.top, right, 176 / columns + 2, width, width, 0, width, boxes);
    if (!plan) continue;
    popup.style.setProperty("--zoom-columns", String(columns));
    popup.style.translate = `${plan.x}px ${plan.y + 4}px`;
    return;
  }
  // 当前没有可避让的完整行，优先把四项留在画布内，避免沿用上次布局的位置。
  popup.style.setProperty("--zoom-columns", "4");
  popup.style.translate = `${bounds.left - anchor.left + (178 - anchor.width) / 2}px 0px`;
  return "zoom";
}

// 预设画框、选区建框和工具篮投放会绕过画布的 pointerdown，需在各自的创建入口处理。
export function guardToolPlacement(canvas: HTMLElement, gfx: GfxController, signal: AbortSignal, unavailable: () => void) {
  const frames = gfx.std.get(EdgelessFrameManagerIdentifier);
  frames.createFrameOnViewportCenter = unavailable;
  frames.createFrameOnElements = () => { unavailable(); return undefined; };

  // 横移时 pointerover 可能只在同一 ShadowRoot 内派发。沿首次进入的路径逐层监听。
  const hoverOptions = { capture: true, signal };
  const prepareTooltip = (event: Event) => {
    const path = event.composedPath();
    for (let i = path.indexOf(event.currentTarget!) - 1; i >= 0; i--) {
      const node = path[i];
      if (node instanceof ShadowRoot) {
        node.addEventListener("pointerover", prepareTooltip, hoverOptions);
        return;
      }
      if (!(node instanceof HTMLElement)) continue;
      const tip = node.querySelector<Tooltip>(":scope > affine-tooltip");
      // 上游浮层的内联 pointer-events 会盖过提示默认样式。只让普通提示透传点击。
      if (!tip || tip.allowInteractive) continue;
      if (!tip.tooltipStyle.cssText) tip.tooltipStyle = css`:host, .affine-tooltip, .arrow { pointer-events: none !important; }`;
      if (path.some(t => t instanceof Element && t.matches("edgeless-toolbar-widget,affine-edgeless-zoom-toolbar-widget"))) {
        const edge = Math.min(...Array.from(document.querySelectorAll(".actions-bar, .connector-style-panel, .service"),
          el => el.getBoundingClientRect().top));
        tip.placement = "top";
        tip.autoShift = true;
        tip.offsetY = Math.max(6, node.getBoundingClientRect().top - edge + 4);
      }
    }
  };
  canvas.addEventListener("pointerover", event => {
    if (event.target instanceof HTMLElement && event.target.matches('edgeless-toolbar-widget,affine-edgeless-zoom-toolbar-widget,fw-connector-toolbar')) {
      event.target.shadowRoot?.addEventListener("pointerover", prepareTooltip, hoverOptions);
    }
  }, hoverOptions);

  const toolBasket = () => canvas.querySelector("edgeless-toolbar-widget")?.shadowRoot?.querySelector("edgeless-mindmap-tool-button");
  // 菜单挂在工具篮的 ShadowRoot 中。只在展开期间避让工作台两侧的按钮和随时出现的反馈。
  let menuFrame: number | undefined;
  const placeMenu = () => {
    menuFrame = undefined;
    if (canvas.hidden) return;
    const basket = toolBasket();
    const menu = basket?.shadowRoot?.querySelector("edgeless-mindmap-menu");
    const clip = menu?.parentElement;
    if (!basket || !menu || !clip) return;
    const slide = menu.shadowRoot?.querySelector("edgeless-slide-menu");
    const scroll = slide?.shadowRoot?.querySelector<HTMLElement>(".menu-container-scrollable");
    const track = scroll?.querySelector<HTMLElement>(".slide-menu-content");
    const next = slide?.shadowRoot?.querySelector<HTMLElement>(".next-slide-button");
    if (slide && scroll && track && next && basket.toolbarContainer && scroll.clientWidth) {
      // 用未移动的工具栏和完整内容求原宽，不能把上一次的收窄结果当作固有宽度。
      const bounds = canvas.getBoundingClientRect();
      const bar = basket.toolbarContainer.getBoundingClientRect();
      const panel = slide.getBoundingClientRect();
      // 上游常规菜单两端各有 10px 留白和 1px 边框，紧凑布局不改变这份固有宽度。
      const content = track.clientWidth + 2 * (10 + 1);
      const preferred = Math.min(menu.clientWidth, content);
      const cells = menu.shadowRoot!.querySelectorAll<HTMLElement>(".media-item, .text-item, .mindmap-item");
      const widest = Math.max(0, ...Array.from(cells, cell => cell.offsetWidth));
      const arrow = next.offsetWidth / 2;
      const minimum = widest + 2 * (arrow + 6);
      const padding = arrow - scroll.parentElement!.clientLeft;
      const boxes = menuObstacles(bounds);
      const plan = menuPosition(bounds, bar.top, bar.left + (bar.width + menu.clientWidth) / 2,
        panel.height, preferred, content, arrow, minimum, boxes);
      const translate = plan && (plan.x || plan.y) ? `${plan.x}px ${plan.y}px` : "";
      const compact = plan && plan.width < preferred;
      const width = compact ? `${plan.width}px` : "";
      const visibility = plan ? "" : "hidden";
      const previous = scroll.scrollLeft > 0;
      const more = scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1;
      // 反馈变化不会触发上游工具栏 resize，须同步原有翻页按钮。进出动画仍由菜单控制。
      if (slide.showPrevious !== previous) slide.showPrevious = previous;
      if (slide.showNext !== more) slide.showNext = more;
      if (slide.style.maxWidth !== width) {
        // 悬停箭头占面板内侧各半个箭头宽。让实际滚动节点按原有工具格吸附，保留首尾边界。
        slide.style.maxWidth = width;
        scroll.parentElement!.style.paddingInline = compact ? `${padding}px` : "";
        scroll.style.paddingRight = compact ? "0px" : "";
        scroll.style.scrollSnapType = compact ? "x mandatory" : "";
        for (const cell of cells) {
          cell.style.scrollSnapAlign = compact ? "center" : "";
          cell.style.scrollSnapStop = compact ? "always" : "";
        }
      }
      if (clip.style.translate !== translate) clip.style.translate = translate;
      if (clip.style.visibility !== visibility) clip.style.visibility = visibility;
    }
    menuFrame = requestAnimationFrame(placeMenu);
  };
  const stopMenu = () => {
    if (menuFrame !== undefined) cancelAnimationFrame(menuFrame);
    menuFrame = undefined;
  };
  const resize = gfx.viewport.resizeStarted.subscribe(({ width, height }) => {
    if (!width || !height || canvas.hidden) stopMenu();
    else if (menuFrame === undefined && toolBasket()?.shadowRoot?.querySelector("edgeless-mindmap-menu")) {
      menuFrame = requestAnimationFrame(placeMenu);
    }
  });
  canvas.addEventListener("click", event => {
    if (canvas.hidden || menuFrame !== undefined) return;
    const basket = toolBasket();
    if (basket && event.composedPath().includes(basket)) menuFrame = requestAnimationFrame(placeMenu);
  }, { capture: true, signal });
  signal.addEventListener("abort", () => { resize.unsubscribe(); stopMenu(); });

  const cancelDrop = () => {
    const basket = toolBasket();
    const menu = basket?.shadowRoot?.querySelector("edgeless-mindmap-menu");
    for (const drag of [basket?.draggableController, menu?.draggableController]) {
      const data = drag?.states.draggingElement?.data;
      if (!drag || !data || !drag.info.validMoved || !drag.states.dragOut || drag.states.cancelled) continue;
      const kind = "name" in data ? data.name : data.type;
      if (kind !== "mindmap" && kind !== "text" && kind !== "import") continue;
      drag.cancel();
      if (gfx.tool.currentToolName$.value === "empty") gfx.tool.setTool(DefaultTool);
      unavailable();
    }
  };
  window.addEventListener("mouseup", cancelDrop, { capture: true, signal });
  window.addEventListener("touchend", cancelDrop, { capture: true, signal });
}
