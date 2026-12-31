import { EdgelessFrameManagerIdentifier } from "@blocksuite/affine-block-frame";
import { DefaultTool } from "@blocksuite/affine-block-surface";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { Tooltip } from "@blocksuite/affine-components/tooltip";
import { tooltipHosts } from "./editor-lifecycle";
import { createModal, Menu, menu, type MenuSubMenu, popupTargetFromElement } from "@blocksuite/affine-components/context-menu";
import { EditPropsStore } from "@blocksuite/affine-shared/services";
import { ConnectorLIcon } from "@blocksuite/icons/lit";
import { fitOverlay, openSlides, projections, reportOverlays, type Projection, type ZoomLayout } from "./canvas-overlays";
import { ConnectorTool } from "@blocksuite/affine-gfx-connector";
import { ShapeTool } from "@blocksuite/affine-gfx-shape";
import { TextTool } from "@blocksuite/affine-gfx-text";
import type { PointerEventState } from "@blocksuite/std";
import type { GfxController } from "@blocksuite/std/gfx";
import { DblClickAddEdgelessText } from "../.upstream/affine/blocksuite/affine/gfx/text/src/dblclick-add-edgeless-text";
import { EraserTool, penSeniorTool } from "@blocksuite/affine-gfx-brush";
import { EdgelessPenMenu } from "../.upstream/affine/blocksuite/affine/gfx/brush/src/toolbar/components/pen/pen-menu";
import { EdgelessPenToolButton } from "../.upstream/affine/blocksuite/affine/gfx/brush/src/toolbar/components/pen/pen-tool-button";
import { EdgelessMindmapToolButton } from "../.upstream/affine/blocksuite/affine/gfx/mindmap/src/toolbar/mindmap-tool-button";
import type { Slider } from "../.upstream/affine/blocksuite/affine/components/src/slider/slider";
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
  /* 外层 .widgets-container > * 会覆盖上游 :host 的普通声明。透明边缘要让出画布手柄。 */
  :host { pointer-events: none !important; }
  /* 禁用时保留原来的拦截，演示自动隐藏时保留唤出热区。 */
  :host(:not([disabled])) .edgeless-toolbar-toggle-control[data-enable='false'] { pointer-events: none; }
  :host(:not([disabled])) .edgeless-toolbar-toggle-control[data-enable='false'] .edgeless-toolbar-container {
    pointer-events: auto;
  }
  :host([data-side-dock]) { left: auto; right: var(--tool-inset); width: var(--dock-width); transform: none; }
  :host([data-side-dock]) .edgeless-toolbar-wrapper { padding-inline: 0; }
  .edgeless-toolbar-wrapper {
    box-sizing: border-box;
    padding-left: var(--dock-inset, 0px);
    padding-right: var(--tool-inset, 0px);
  }
  .edgeless-toolbar-toggle-control { min-width: 0; max-width: 100%; }
  .quick-tool-more, .senior-nav-button-wrapper { transition: none; }
  .fw-inactive-tool {
    position: absolute; inset: 0 auto auto 0; width: 0; height: 0;
    contain: strict; overflow: clip; visibility: hidden; pointer-events: none;
  }
  .edgeless-toolbar-container { touch-action: pan-x; }
  :host([data-compact-dock]) .edgeless-toolbar-container {
    overflow-x: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }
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

// Blink 的匹配缓存还保存父样式。让滤镜和裁剪组及直接子元素依赖自身属性，避免留住旧画布。
const localIconStyles = css`
  svg :is(g[filter], g[clip-path]),
  svg :is(g[filter], g[clip-path]) > * { opacity: attr(opacity type(<number>), 1); }
`;
EdgelessMindmapToolButton.styles = css`
  ${EdgelessMindmapToolButton.styles}
  ${localIconStyles}
`;

// 笔图标下沉 8px 的部分虽不可见，SVG 路径仍会截获画布点击。整格由原按钮接收。
EdgelessPenToolButton.styles = css`
  ${EdgelessPenToolButton.styles}
  ${localIconStyles}
  .pen-wrapper svg { pointer-events: none; }
`;

// 双笔下半部被弹层底边裁切。保持底部对齐，向上补齐可点的整格。
EdgelessPenMenu.styles = css`
  ${EdgelessPenMenu.styles}
  ${localIconStyles}
  /* 上游在宿主上内联开启命中。收窄后只让可见菜单和伸出的笔尖、箭头接收操作。 */
  :host { pointer-events: none !important; }
  edgeless-slide-menu { pointer-events: auto; }
  @media (any-pointer: coarse) {
    .pens { --tool-hit: 44px; min-height: 44px; align-self: flex-end; }
    .menu-content > menu-divider { display: none; }
    .menu-content > edgeless-color-panel { gap: 0; padding: 0; }
  }
`;

// 只挂到画笔菜单自己的滑动容器、滑块和色板。笔宽和颜色共用一条整格滚动轨道。
const penTouchStyles = css`
  @media (any-pointer: coarse) {
    .menu-container { height: 45px; }
    .menu-container-scrollable { padding-right: 0; scroll-snap-type: x mandatory; }
    .slider-container { height: 44px; }
    .point-button, edgeless-color-button { scroll-snap-align: start; }
    edgeless-color-button { width: 44px; height: 44px; flex: none; }
    .previous-slide-button, .next-slide-button {
      display: flex;
      width: 44px;
      height: 44px;
      box-sizing: border-box;
      border-radius: 0;
      transition: none;
      top: auto;
      bottom: 0;
    }
    .previous-slide-button, .previous-slide-button:hover { transform: translateX(-50%); }
    .next-slide-button, .next-slide-button:hover { transform: translateX(50%); }
  }
`.styleSheet!;

// 放大实际接收点击的按钮。工具篮和其它菜单仍沿用各自的工具尺寸。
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
    max-width: var(--zoom-clip, none);
    border-radius: 4px;
    overflow: var(--zoom-overflow, visible);
    scrollbar-width: none;
    scroll-snap-type: x mandatory;
    touch-action: pan-x;
  }
  .vertical > * { justify-content: center; --justify: center; scroll-snap-align: start; }
  :host([data-split]) .vertical { background: transparent; border-color: transparent; box-shadow: none; pointer-events: none; }
  :host([data-split]) .vertical > * { pointer-events: auto; background: var(--affine-background-overlay-panel-color); }
  :host([data-split]) .vertical > :nth-child(n+3) { translate: var(--zoom-second); }
  .vertical .zoom-percent { min-width: var(--tool-hit, 0px); min-height: var(--tool-hit, 0px); }
`;

// D406、D584 保留上游绘图工具，去掉橡皮擦及布局锁。
// 此处只组合视图扩展，不改动上游源码或其他工作台的工具配置。
const pen = SeniorToolExtension("pen", ({ block }) => ({
  name: "画笔",
  content: html`<edgeless-pen-tool-button .edgeless=${block}></edgeless-pen-tool-button>`,
}));

export function canvasTools(extensions: ExtensionType[], locked: () => boolean, quick: { id: string | undefined },
  doubleHit: (event: PointerEvent) => boolean, missedRelease: (event: PointerEvent) => boolean) {
  class DrawingDefault extends DefaultTool {
    override click(event: PointerEventState) {
      // 上游先按释放点改选，随后才分发双击。仅略过这一击，保留 pointerUp 和拖动收尾。
      if (!missedRelease(event.raw)) super.click(event);
    }
    override doubleClick(event: PointerEventState) {
      if (!event.raw.isPrimary || event.button !== 0 || this.controller.dragging$.peek()) return;
      if (!this.doc.readonly) {
        if (!doubleHit(event.raw)) return;
        // 外部控件持焦时没有更新悬停栈。仅在有效双击分发前按本次坐标刷新原生命中。
        super.pointerMove(event);
      }
      super.doubleClick(event);
    }
  }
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
    override quickConnect(...args: Parameters<ConnectorTool["quickConnect"]>) {
      super.quickConnect(...args);
      quick.id = this["_connector"]?.id;
    }
    override pointerDown(event: PointerEventState) {
      // 触控落点之前可以没有悬停事件。按真实落点重新计算绑定及源端锚点。
      if (quick.id) this.pointerMove(event);
      else super.pointerDown(event);
    }
    override click() {
      if (quick.id && this["_connector"]?.target.id) quick.id = undefined;
      super.click();
    }
    override deactivate() {
      // 上游一旦悬停命中就会保留草稿。只有点击确认的绑定可以留下来。
      const pending = quick.id;
      quick.id = undefined;
      super.deactivate();
      if (pending && this.gfx.surface?.getElementById(pending)) this.gfx.surface.deleteElement(pending);
    }
    override dragEnd() { super.dragEnd(); repeat(this); }
  }
  return extensions.filter(ext => ext !== EraserTool && ext !== DblClickAddEdgelessText && !EdgelessElementToolbarExtension.includes(ext))
    .map(ext => ext === DefaultTool ? DrawingDefault : ext === penSeniorTool ? pen : ext === ShapeTool ? DrawingShape :
      ext === ConnectorTool ? DrawingConnector : connectorExtension(ext));
}

// 先保留原宽及对齐位置。向上也放不下时，找同一高度的横向空位，让上游菜单自己翻页。
function menuPosition(bounds: DOMRect, anchor: number, right: number, height: number,
  preferred: number, content: number, arrow: number, minimum: number, obstacles: DOMRect[], alignLeft = false) {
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
        // 工具篮收窄后右缘不变，画笔收窄后左缘不变。
        const edge = alignLeft ? right - preferred + width : right;
        const x = Math.min(box.left - inset, Math.max(edge, start + inset + width)) - edge;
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

export function arrangeMore(canvas: HTMLElement, frame: Projection) {
  const { bounds, occupied, dock } = frame;
  const bar = canvas.querySelector("edgeless-toolbar-widget");
  const more = bar?.["_moreQuickToolsMenu"]?.menu.menuElement;
  const trigger = bar?.shadowRoot?.querySelector(".quick-tool-more-button");
  if (more?.querySelector(".affine-menu-button") && trigger && dock) {
    const anchor = trigger.getBoundingClientRect();
    const height = more.scrollHeight + 2, width = more.getBoundingClientRect().width;
    const wanted = new DOMRect(anchor.left + (anchor.width - width) / 2, dock.top - height - 6, width, height);
    const child = more.querySelector<MenuSubMenu>("affine-menu-sub-menu");
    // Frame 的五个预设排为两列。先给母子菜单留出连续的悬停通道，再退回单独寻找空位。
    const childWidth = 178;
    const group = new DOMRect(wanted.left, wanted.top, width + childWidth,
      Math.max(height, matchMedia("(any-pointer: coarse)").matches ? 134 : 92));
    const pair = child && fitOverlay(bounds, occupied, group).box;
    let result = fitOverlay(bounds, occupied, wanted);
    if (!result.box && result.room >= 46) {
      wanted.height = result.room;
      result = fitOverlay(bounds, occupied, wanted);
    }
    if (!result.box) {
      more.menu.close();
      return { item: "more", ...result };
    }
    let slot = pair ? new DOMRect(pair.left, pair.top, width, height) : result.box;
    if (child && !pair) {
      // 子菜单连一行都放不下时，先按母菜单已分配的高度并排找位，避免点开后再移动母菜单。
      const row = new DOMRect(slot.right, slot.top, childWidth, 46);
      if (!fitOverlay(bounds, [...occupied, slot], row).box) {
        group.height = slot.height;
        const compact = fitOverlay(bounds, occupied, group).box;
        if (compact) slot = new DOMRect(compact.left, compact.top, width, slot.height);
      }
    }
    more.style.left = slot.left + "px";
    more.style.top = slot.top + "px";
    more.style.maxHeight = slot.height + "px";
    more.style.visibility = "visible";
    occupied.push(slot);
    // 保留上游子菜单及其 autoUpdate。只替换默认的视窗定位规则，不能让它跨到对话或底栏。
    if (child) child.data.middleware = [{ name: "workspace", fn({ rects, elements }) {
      const body = elements.floating.querySelector(".affine-menu-body");
      if (!body?.querySelector(".affine-menu-button")) return {};
      const width = rects.floating.width, height = Math.ceil(body.getBoundingClientRect().height) + 2;
      const target = new DOMRect(slot.right, slot.top, width, height);
      const place = fitOverlay(bounds, occupied, target);
      if (!place.box) {
        target.height = Math.max(46, place.room);
      }
      const box = place.box ?? fitOverlay(bounds, occupied, target).box;
      if (!box) {
        more.menu.closeSubMenu();
        return {};
      }
      elements.floating.style.maxHeight = box.height + "px";
      elements.floating.style.height = box.height + "px";
      elements.floating.style.visibility = "visible";
      return { x: box.left, y: box.top };
    } }];
  }
}

export function arrangeZoom(zoom: ZoomLayout, frame: Projection) {
  const { bounds, occupied } = frame;
  const { anchor, toggle, popup, toolbar, cell } = zoom;
  const button = toggle.shadowRoot?.querySelector("edgeless-tool-icon-button");
  if (button) button.showTooltip = !popup && !matchMedia("(any-pointer: coarse)").matches;
  if (!popup || !toolbar) {
    if (!anchor.width || !toggle.offsetWidth) return;
    const gap = fitOverlay(bounds, occupied, cell);
    if (!gap.box) return { item: "zoom", ...gap };
    return;
  }
  toolbar.removeAttribute("data-split");
  popup.style.removeProperty("--zoom-overflow");
  popup.style.removeProperty("--zoom-clip");
  // 上游在开关正上方留 4px。只平移这一个 portal，保持四个缩放动作始终各占完整一格。
  for (const columns of [4, 2, 1]) {
    const width = columns * 44 + 2;
    const right = anchor.left + (anchor.width + width) / 2;
    const height = 176 / columns + 2;
    const wanted = new DOMRect(right - width, anchor.top - height - 4, width, height);
    const { box } = fitOverlay(bounds, occupied, wanted);
    if (!box) continue;
    popup.style.setProperty("--zoom-columns", String(columns));
    popup.style.translate = `${box.left - wanted.left}px ${box.top - wanted.top}px`;
    occupied.push(box);
    return;
  }
  // 只够显示一个完整操作位时按整格横滚，同时报告完整一行的尺寸缺口。
  const wanted = new DOMRect(cell.left, cell.top, 178, cell.height);
  const gap = fitOverlay(bounds, occupied, wanted);
  // 两排可用空间常常错开。分开找两个完整的按钮对，中间的空隙仍由画布接收输入。
  wanted.width = 90;
  const first = fitOverlay(bounds, occupied, wanted).box;
  if (first) {
    const second = fitOverlay(bounds, [...occupied, first], wanted).box;
    if (second) {
      toolbar.setAttribute("data-split", "");
      popup.style.setProperty("--zoom-columns", "2");
      popup.style.setProperty("--zoom-second", (second.left - first.left) + "px " + (second.top - first.top - 44) + "px");
      popup.style.translate = (first.left - anchor.left + (90 - anchor.width) / 2) + "px " + (first.top - anchor.top + 94) + "px";
      occupied.push(first, second);
      return;
    }
  }
  const { box } = fitOverlay(bounds, occupied, cell);
  popup.style.setProperty("--zoom-columns", "4");
  popup.style.setProperty("--zoom-overflow", "auto");
  popup.style.setProperty("--zoom-clip", "44px");
  if (box) {
    occupied.push(box);
    popup.style.translate = `${box.left - cell.left + (cell.width - anchor.width) / 2}px ${box.top - cell.top}px`;
  }
  else toggle["_closeZoomMenu"]();
  return { item: "zoom", ...gap };
}

const toolbarTips = new WeakMap<HTMLElement, (frame: Projection) => void>();

export function arrangeTooltip(canvas: HTMLElement, frame: Projection) {
  toolbarTips.get(canvas)?.(frame);
}

// portal 由上游挂到 body，以 (0, 0) 为固定原点。只用当前帧的可用空间决定最终位置。
function placeTooltip(tip: Tooltip, portal: HTMLDivElement, frame: Projection | undefined) {
  const button = tip.parentElement;
  if (!frame || !button?.checkVisibility({ visibilityProperty: true }) || !portal.isConnected) {
    portal.style.visibility = "hidden";
    return;
  }
  const { bounds, occupied, card, header } = frame;
  const obstacles = occupied.slice();
  if (frame.snap) obstacles.push(frame.snap);
  if (card) obstacles.push(card);
  if (header) obstacles.push(header);
  const anchor = button.getBoundingClientRect();
  const arrow = tip.arrow ? portal.shadowRoot?.querySelector<HTMLElement>(".arrow") : null;
  const origin = portal.getBoundingClientRect();
  // 从按钮所在工具栏的上缘向上找空位，箭头不能隔着另一排控件指向按钮。
  const center = anchor.left + anchor.width / 2;
  const inset = (arrow?.offsetWidth ?? 0) / 2;
  // 只有实际宿主可提供工具栏上缘。平移到按钮下方的卡片仍然阻挡箭头。
  let bottom = Math.min(anchor.top, bounds.bottom);
  for (let root = tip.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
    const dock = root.host.matches("edgeless-toolbar-widget") ? frame.dock :
      root.host.matches("affine-edgeless-zoom-toolbar-widget") ? root.host.getBoundingClientRect() :
      root.host.matches("fw-connector-toolbar") ? root.querySelector("editor-toolbar")?.getBoundingClientRect() :
      root.host.matches("editor-menu-button,edgeless-color-picker-button") ?
        root.host.closest(".connector-style-panel")?.getBoundingClientRect() : undefined;
    if (dock && dock.left <= center && center <= dock.right && dock.top <= anchor.top && dock.bottom >= anchor.bottom) {
      bottom = Math.min(bottom, dock.top);
      break;
    }
  }
  let top = bounds.top;
  for (const box of obstacles) {
    if (box.top < bottom && box.left < center + inset && box.right > center - inset) top = Math.max(top, box.bottom);
  }
  const height = origin.height + (arrow?.offsetHeight ?? 0);
  const wanted = new DOMRect(center - origin.width / 2, bottom - height - 4, origin.width, height);
  const left = Math.max(bounds.left, center - wanted.width + inset);
  const right = Math.min(bounds.right, center + wanted.width - inset);
  const column = new DOMRect(left, top, right - left, Math.max(0, bottom - top));
  // 为浮层平移的亚像素舍入留出 1px。空间紧张时按真实边界重试，保留放得下的箭头和文字。
  const spaced = obstacles.map(box => new DOMRect(box.left - 1, box.top - 1, box.width + 2, box.height + 2));
  const place = (area: DOMRect) => {
    const result = fitOverlay(area, spaced, wanted);
    return result.box ? result : fitOverlay(area, obstacles, wanted);
  };
  let slot = place(column).box;
  const aligned = !!slot;
  // 同列放不下时仍保留完整提示，不让偏离目标的箭头指向另一项工具。
  if (!slot) {
    wanted.height = origin.height;
    wanted.y = bottom - wanted.height - 4;
    const result = place(bounds);
    if (!result.box) {
      portal.dataset.tooltipConflict = JSON.stringify({ missingWidth: result.missingWidth, missingHeight: result.missingHeight });
      portal.style.visibility = "hidden";
      return;
    }
    slot = result.box;
  }
  delete portal.dataset.tooltipConflict;
  if (arrow) {
    arrow.style.visibility = aligned ? "" : "hidden";
    arrow.style.translate = aligned ? (center - slot.left - inset) + "px" : "";
  }
  portal.style.translate = `${slot.left}px ${slot.top}px`;
  portal.style.visibility = "";
}

// 预设画框、选区建框和工具篮投放会绕过画布的 pointerdown，需在各自的创建入口处理。
export function guardToolPlacement(canvas: HTMLElement, gfx: GfxController, signal: AbortSignal, unavailable: () => void,
  canLeavePaper: (active: Element) => boolean) {
  // 缩放弹层窄到一格时保留浏览器原生横滚，不把同一滚轮再交给 Edgeless 平移。
  canvas.addEventListener("wheel", event => {
    if (event.composedPath().some(node => node instanceof HTMLElement &&
        node.matches(".edgeless-zoom-toolbar-container") && node.scrollWidth > node.clientWidth)) event.stopPropagation();
  }, { capture: true, signal });
  const frames = gfx.std.get(EdgelessFrameManagerIdentifier);
  frames.createFrameOnViewportCenter = unavailable;
  frames.createFrameOnElements = () => { unavailable(); return undefined; };

  // 沿用 Edgeless 的菜单模型和遮罩。原 popMenu 会另外启动窗口定位监听，
  // 因此直接把同一个 Menu 交给工作台排版，关闭时同时释放遮罩和监听。
  canvas.addEventListener("click", event => {
    const bar = canvas.querySelector("edgeless-toolbar-widget");
    const button = bar?.shadowRoot?.querySelector<HTMLElement>(".quick-tool-more-button");
    if (!bar || !button || !event.composedPath().includes(button) || !bar["_denseQuickTools"]) return;
    event.stopImmediatePropagation();
    const items = bar["_hiddenQuickTools"].map(tool => tool.menu!);
    // 上游连线工具没有注册收纳菜单项，收起后仍须能使用同一套新建偏好启动它。
    if (!bar.shadowRoot!.querySelector("edgeless-connector-tool-button")) {
      items.push(menu.action({
        name: document.documentElement.lang === "en" ? "Connector" : "连线",
        prefix: ConnectorLIcon({ width: "20", height: "20" }),
        select: () => gfx.tool.setTool(ConnectorTool, { mode: gfx.std.get(EditPropsStore).lastProps$.peek().connector.mode }),
      }));
    }
    const target = popupTargetFromElement(button);
    const end = target.popupStart(), mask = createModal(target.root);
    const close = () => model.close();
    const update = () => canvas.dispatchEvent(new Event("fw-project-overlays"));
    const observer = new ResizeObserver(update);
    const model = new Menu({ items, onClose() {
      observer.disconnect();
      signal.removeEventListener("abort", close);
      mask.remove();
      end();
      bar["_moreQuickToolsMenu"] = null;
      update();
    } });
    const element = model.menuElement;
    element.classList.add("fw-quick-menu");
    bar["_moreQuickToolsMenu"] = { menu: model, close, reopen: () => { close(); button.click(); } };
    // 母子菜单各自的搜索框持有焦点并截断冒泡。等上游处理完方向键，只滚动这次按键所属的菜单。
    mask.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" || event.isComposing || event.keyCode === 229) return;
      const input = event.target;
      if (!(input instanceof HTMLInputElement && input.matches(".affine-menu-search"))) return;
      const layer = input.closest("affine-menu");
      if (!layer) return;
      const scroll = layer.scrollTop;
      requestAnimationFrame(() => {
        if (!event.defaultPrevented || model.closed || !input.matches(":focus") || layer.scrollTop !== scroll) return;
        const item = layer.menu.currentFocused$.peek()?.querySelector(".affine-menu-button");
        if (!item || !layer.contains(item)) return;
        // clientHeight 和 clientTop 会取整，按实际边框内沿保留半像素的可见区域。
        const bounds = layer.getBoundingClientRect(), style = getComputedStyle(layer);
        const top = bounds.top + parseFloat(style.borderTopWidth), bottom = bounds.bottom - parseFloat(style.borderBottomWidth);
        const rect = item.getBoundingClientRect();
        if (rect.top < top) layer.scrollTop += rect.top - top;
        else if (rect.bottom > bottom) layer.scrollTop += rect.bottom - bottom;
      });
    }, true);
    element.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      if (button.isConnected && !button.hasAttribute("disabled") && button.getClientRects().length) {
        button.focus({ preventScroll: true });
      }
    }, true);
    // 触控按下就移除遮罩时，Chromium 会把同次抬手后的 click 投给背后的按钮。
    mask.onpointerdown = event => {
      if (event.target !== mask) return;
      if (event.pointerType === "touch") mask.setPointerCapture(event.pointerId);
      else close();
    };
    mask.onclick = event => { if (event.target === mask) close(); };
    mask.onpointercancel = event => { if (event.target === mask) close(); };
    mask.oncontextmenu = event => { event.preventDefault(); if (event.target === mask) close(); };
    signal.addEventListener("abort", close, { once: true });
    mask.append(element);
    observer.observe(element);
    // Lit 初挂时菜单壳只有边框，等真实菜单项排版后再计入投影。
    requestAnimationFrame(() => { if (!model.closed) update(); });
  }, { capture: true, signal });

  // 原生提示退场时，新提示可能已挂载。每个 portal 只在自己的存活期接收投影。
  const tips = new Map<AbortController, (frame?: Projection) => void>();
  const reproject = () => canvas.dispatchEvent(new Event("fw-project-overlays"));
  let selectedRect: Element | null = null;
  const handles = new MutationObserver(reproject);
  // 选框在下一帧独立变换。提示、卡旁栏和反馈共用一个观察者，跟到真实手柄位置。
  const watchSelection = (frame = projections.get(canvas)) => {
    const host = (tips.size || frame?.watchSelection) ? canvas.querySelector("edgeless-selected-rect") : null;
    const rect = (host?.shadowRoot ?? host)?.querySelector(".affine-edgeless-selected-rect") ?? null;
    if (rect === selectedRect) return;
    if (selectedRect) handles.disconnect();
    selectedRect = rect;
    if (rect) handles.observe(rect, { attributes: true, attributeFilter: ["style"] });
  };
  let width: number, height: number;
  toolbarTips.set(canvas, frame => {
    watchSelection(frame);
    tips.forEach(update => update(frame));
  });
  tooltipHosts.set(canvas, (tip, portal, controller) => {
    tip.placement = "top";
    tip.autoFlip = false;
    portal.style.pointerEvents = "none";
    const update = (frame = projections.get(canvas)) => placeTooltip(tip, portal, frame);
    if (!tips.size) {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
    }
    tips.set(controller, update);
    watchSelection();
    controller.signal.addEventListener("abort", () => {
      tips.delete(controller);
      if (!tips.size) watchSelection();
    }, { once: true });
    // 原生 autoUpdate 可早于工作台的 ResizeObserver。尺寸已变时先让同一轮投影更新全部占位。
    return () => {
      if (width === canvas.clientWidth && height === canvas.clientHeight) return update();
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      reproject();
    };
  });
  signal.addEventListener("abort", () => {
    tooltipHosts.delete(canvas);
    toolbarTips.delete(canvas);
    for (const controller of tips.keys()) controller.abort();
    if (selectedRect) handles.disconnect();
  }, { once: true });

  const toolBasket = () => canvas.querySelector("edgeless-toolbar-widget")?.shadowRoot?.querySelector("edgeless-mindmap-tool-button");
  // 工具篮原本会把文字变成跟随鼠标的拖放预览。由实际 click 激活同一个原生文字工具。
  let pressedShape = false;
  const toolInput = (event: Event) => {
    const path = event.composedPath();
    if (event.type !== "click") {
      pressedShape = path.some(node => node instanceof Element && node.matches("edgeless-toolbar-shape-draggable"));
    }
    if (!path.some(node => node instanceof Element && node.matches(".text-item")) ||
        path.some(node => node instanceof Element && node.matches(".text-item > button.next"))) return;
    event.stopImmediatePropagation();
    if (event.type !== "click") return;
    // 展开工具篮时上游已切回默认工具，tryDisposePopper 会因工具未激活而跳过。
    const basket = toolBasket(), popper = basket?.popper;
    if (basket && popper) {
      popper.dispose();
      // 与上游同步交还按钮，退场中再次展开仍由 createPopper 取消动画并复用原菜单。
      if (basket.popper === popper) basket.popper = null;
      if (basket.toolbar.activePopper === popper) basket.toolbar.activePopper = null;
    }
    gfx.tool.setTool(TextTool);
  };
  for (const type of ["mousedown", "touchstart", "click"]) canvas.addEventListener(type, toolInput, { capture: true, signal });
  // 切换工具时旧菜单仍在退场。按当前弹层和实际宿主找滑动菜单，选中已画好的线时工具已切回默认。
  const activeMenu = () => {
    const toolbar = canvas.querySelector("edgeless-toolbar-widget");
    const popper = toolbar?.activePopper;
    if (!toolbar || !popper?.element.isConnected) return;
    const menu = popper.element;
    const item = menu.matches("edgeless-connector-menu") ? "connector-menu" :
      menu.matches("edgeless-shape-menu") ? "shape-menu" : menu.matches("edgeless-pen-menu") ? "pen-menu" :
      menu.matches("edgeless-mindmap-menu") ? "basket" : null;
    if (!item) return;
    const button = item === "pen-menu" ? toolbar.shadowRoot?.querySelector("edgeless-pen-tool-button") :
      item === "basket" ? toolBasket() : item === "shape-menu"
      ? toolbar.shadowRoot?.querySelector("edgeless-shape-tool-button")
      : toolbar.shadowRoot?.querySelector("edgeless-connector-tool-button");
    if (button?.popper !== popper || menu.getRootNode() !== button.shadowRoot) return;
    return { menu, item, dock: toolbar.toolbarContainer } as const;
  };
  const coarse = matchMedia("(any-pointer: coarse)");
  let menuFrame: number | undefined;
  let penPage: { menu: HTMLElement; scroll: HTMLElement; left: number } | undefined;
  const placeMenu = () => {
    menuFrame = undefined;
    if (canvas.hidden) { stopMenu(); return; }
    const active = activeMenu();
    if (!active || !active.menu.parentElement) { stopMenu(); return; }
    const { menu, item, dock } = active;
    const basket = item === "basket";
    // 首开和换菜单时补齐未选中卡片的字行。之后沿用视口和卡片变化触发的投影。
    if (openSlides.get(canvas) !== menu) {
      openSlides.set(canvas, menu);
      reproject();
    }
    const clip = active.menu.parentElement;
    const slide = menu.shadowRoot?.querySelector("edgeless-slide-menu");
    const scroll = slide?.shadowRoot?.querySelector<HTMLElement>(".menu-container-scrollable");
    const page = penPage;
    penPage = undefined;
    if (page && page.menu === menu && page.scroll === scroll && coarse.matches) {
      // 新档位已渲染。先按原位置排版，再恢复整格吸附，不跟随换到另一格的复用节点。
      scroll.style.scrollSnapType = "none";
      if (scroll.scrollLeft !== page.left) scroll.scrollLeft = page.left;
      scroll.style.scrollSnapType = "";
    }
    const track = scroll?.querySelector<HTMLElement>(".slide-menu-content");
    const next = slide?.shadowRoot?.querySelector<HTMLElement>(".next-slide-button");
    const prev = slide?.shadowRoot?.querySelector<HTMLElement>(".previous-slide-button");
    if (slide && scroll && track && next && prev && dock && (scroll.clientWidth || item === "pen-menu")) {
      // 用未移动的工具栏和完整内容求原宽，不能把上一次的收窄结果当作固有宽度。
      const frame = projections.get(canvas);
      if (!frame) return;
      const { bounds } = frame;
      const bar = dock.getBoundingClientRect();
      const pens = item === "pen-menu" ? menu.shadowRoot!.querySelector<HTMLElement>(".pens") : null;
      const touchPen = pens && coarse.matches;
      const line = pens?.parentElement!.querySelector("edgeless-line-width-panel");
      if (pens) {
        const slider = line?.shadowRoot?.querySelector<Slider>("affine-slider");
        const colors = menu.shadowRoot!.querySelector("edgeless-color-panel");
        for (const root of [slide.shadowRoot, slider?.shadowRoot, colors?.shadowRoot]) {
          if (root && !root.adoptedStyleSheets.includes(penTouchStyles)) root.adoptedStyleSheets.push(penTouchStyles);
        }
        // 上游按宿主宽度和 itemSize 解释 offsetX，保持六档的实际区间与圆点位置一致。
        const itemSize = touchPen ? 44 : 16;
        if (slider && slider.sliderStyle?.itemSize !== itemSize) slider.sliderStyle = { itemSize };
      }
      const arrow = next.offsetWidth / 2;
      let penWidth: number | undefined;
      if (pens && line) {
        // 上游外壳与底栏同宽，菜单两侧各留 30px。底栏过窄时只拓宽外壳，
        // 触控至少保留两个完整档位，鼠标仍展示整个滑块。
        penWidth = pens.offsetWidth + (touchPen ? 2 * 44 : line.offsetWidth) + 2 * arrow;
        const minimumWidth = penWidth + 60;
        const extra = Math.max(0, minimumWidth - bar.width);
        const minWidth = extra ? minimumWidth + "px" : "";
        const left = -extra / 2 + "px";
        if (clip.style.minWidth !== minWidth) clip.style.minWidth = minWidth;
        if (clip.style.left !== left) clip.style.left = left;
      }
      const panel = slide.getBoundingClientRect();
      // 双笔固定在滚动区外。选中或悬停时笔尖从 -2px 升到 -22px，始终按升起后的高度留位。
      const height = pens ? Math.max(panel.height, pens.offsetHeight + 20) : panel.height;
      // 上游常规菜单两端各有 10px 留白和 1px 边框，紧凑布局不改变这份固有宽度。
      const content = track.clientWidth + (pens?.offsetWidth ?? 0) + 2 * (touchPen ? arrow : 10 + 1);
      const natural = basket || pens ? Math.min(menu.clientWidth, content) : panel.width;
      // 原生翻页以滚动区宽度为步长。扣除固定双笔和箭头内侧后只留完整格。
      const preferred = touchPen && penWidth ? natural - (natural - penWidth) % 44 : natural;
      // 整个文字格都可点，保留 1px 内缩处的四角命中。子按钮继承圆角。
      const text = menu.shadowRoot!.querySelector<HTMLElement>(".text-item");
      if (text && text.style.borderRadius !== "1px") text.style.borderRadius = "1px";
      const cells = menu.shadowRoot!.querySelectorAll<HTMLElement>(".media-item, .text-item, .mindmap-item");
      const widest = Math.max(0, ...Array.from(cells, cell => cell.offsetWidth));
      const minimum = basket ? widest + 2 * (arrow + 6) : penWidth ?? preferred;
      const padding = arrow - scroll.parentElement!.clientLeft;
      const boxes = frame.occupied.slice();
      if (frame.snap) boxes.push(frame.snap);
      // 工具篮靠右，其它菜单靠左。用未收窄的宿主计算对齐位置。
      const right = basket ? bar.left + (bar.width + menu.clientWidth) / 2
        : bar.left + (bar.width - menu.clientWidth) / 2 + preferred;
      // 先避开本轮已量出的正文预览。无位时只让出预览，标题、标签和操作区始终保留。
      const place = (obstacles: DOMRect[]) => menuPosition(bounds, bar.top, right,
        height, preferred, content, arrow, minimum, obstacles, !!pens);
      const plan = (frame.slidePreviews?.length ? place([...boxes, ...frame.slidePreviews]) : undefined) ?? place(boxes);
      // 一项完整工具和两端翻页热区都要放在工具栏上方。按相同障碍物计算还差多少空间。
      if (!plan) {
        const region = new DOMRect(bounds.left, bounds.top, bounds.width, Math.max(0, bar.top - bounds.top));
        const required = Math.min(minimum + 2 * arrow, preferred + (preferred < content ? 2 * arrow : 0));
        const gap = fitOverlay(region, boxes, new DOMRect(bounds.left, bounds.top, required, height));
        reportOverlays(canvas, frame, { item, missingWidth: gap.missingWidth, missingHeight: gap.missingHeight });
      } else if (frame.slideMenu) reportOverlays(canvas, frame);
      const translate = plan && (plan.x || plan.y) ? `${plan.x}px ${plan.y}px` : "";
      const compact = plan && plan.width < natural;
      const width = compact ? `${plan.width}px` : "";
      const visibility = plan ? "" : "hidden";
      if (pens) {
        // 固定双笔和滚动色板各让出一侧，翻页箭头放大时也不盖住按钮。
        if (slide.style.maxWidth !== width) slide.style.maxWidth = width;
        const inset = touchPen || (plan?.width ?? preferred) < content ? `${padding}px` : "";
        const style = scroll.parentElement!.style;
        if (style.paddingInline !== inset) style.paddingInline = inset;
      }
      if (basket && slide.style.maxWidth !== width) {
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
      // 实际滚动范围包含末尾留白。透明箭头也会在悬停时放大，抵达端点就交还首末按钮的命中区。
      const previous = scroll.scrollLeft > 0;
      const more = scroll.scrollLeft < scroll.scrollWidth - scroll.clientWidth;
      if (slide.showPrevious !== previous) slide.showPrevious = previous;
      if (slide.showNext !== more) slide.showNext = more;
      if (prev.style.pointerEvents !== (previous ? "" : "none")) prev.style.pointerEvents = previous ? "" : "none";
      if (next.style.pointerEvents !== (more ? "" : "none")) next.style.pointerEvents = more ? "" : "none";
      if (clip.style.translate !== translate) clip.style.translate = translate;
      if (clip.style.visibility !== visibility) clip.style.visibility = visibility;
    }
    menuFrame = requestAnimationFrame(placeMenu);
  };
  const stopMenu = () => {
    penPage = undefined;
    const frame = projections.get(canvas);
    if (frame?.slideMenu) reportOverlays(canvas, frame);
    if (menuFrame !== undefined) cancelAnimationFrame(menuFrame);
    menuFrame = undefined;
    if (openSlides.delete(canvas) && !signal.aborted && !canvas.hidden) reproject();
  };
  // 专注模式只隐藏工具栏，不一定改变画布尺寸。暂停定位，退出时重新核对原生弹层。
  const panes = canvas.closest(".panes")!;
  const syncMenu = () => {
    if (canvas.hidden || panes.matches("[data-focus=true]")) stopMenu();
    else if (menuFrame === undefined && activeMenu()) {
      menuFrame = requestAnimationFrame(placeMenu);
    }
  };
  const focusMode = new MutationObserver(syncMenu);
  focusMode.observe(panes, { attributes: true, attributeFilter: ["data-focus"] });
  const resize = gfx.viewport.resizeStarted.subscribe(({ width, height }) => {
    if (!width || !height) stopMenu();
    else syncMenu();
  });
  // P / Shift+P 也可能打开原生菜单。等上游处理换笔，再按实际弹层定位。
  let lastPen: string | undefined;
  const stopPen = gfx.tool.currentToolName$.subscribe(name => {
    const previous = lastPen;
    lastPen = name === "brush" || name === "highlighter" ? name : undefined;
    if (!lastPen) { penPage = undefined; return; }
    // Lit 按笔宽数值复用节点。切笔前记住实际页，首开及重开不沿用旧菜单的位置。
    if (previous && previous !== lastPen && coarse.matches) {
      const menu = openSlides.get(canvas);
      if (menu?.matches("edgeless-pen-menu")) {
        const scroll = menu.shadowRoot?.querySelector("edgeless-slide-menu")?.shadowRoot?.querySelector<HTMLElement>(".menu-container-scrollable");
        if (scroll) penPage = { menu, scroll, left: scroll.scrollLeft };
      }
    }
    if (menuFrame === undefined && !canvas.hidden && !panes.matches("[data-focus=true]")) menuFrame = requestAnimationFrame(placeMenu);
  });
  canvas.addEventListener("click", event => {
    if (canvas.hidden) return;
    const basket = toolBasket();
    if (!basket || !event.composedPath().includes(basket)) {
      if (menuFrame === undefined && event.composedPath().some(node =>
        node instanceof Element && node.matches("edgeless-connector-tool-button,edgeless-shape-tool-button,edgeless-pen-tool-button"))) menuFrame = requestAnimationFrame(placeMenu);
      return;
    }
    if (menuFrame !== undefined) cancelAnimationFrame(menuFrame);
    const active = document.activeElement;
    menuFrame = requestAnimationFrame(() => {
      // 工具篮的拖动入口会阻止按下时转焦。实际展开后把 Esc 交回原生菜单。
      const chat = active?.closest<TiptapEditorHTMLElement>(".codex .ProseMirror");
      if (basket.popper && active && active === document.activeElement && !canvas.hidden && !canvas.contains(active) &&
          (active instanceof HTMLButtonElement || chat && !chat.editor?.view.composing || canLeavePaper(active))) {
        gfx.std.host.focus({ preventScroll: true });
      }
      placeMenu();
    });
  }, { capture: true, signal });
  signal.addEventListener("abort", () => { resize.unsubscribe(); stopPen(); focusMode.disconnect(); stopMenu(); });

  const finishToolInput = () => {
    // 轻移后在图标外松手或触控没有兼容 click 时，上游也可在 window 松手时开形状菜单。
    // 沿用原监听，下一帧只检查真实弹层，不代替用户点击、拖动或转移焦点。
    if (pressedShape && menuFrame === undefined && !canvas.hidden && !panes.matches("[data-focus=true]")) {
      menuFrame = requestAnimationFrame(placeMenu);
    }
    pressedShape = false;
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
  window.addEventListener("mouseup", finishToolInput, { capture: true, signal });
  window.addEventListener("touchend", finishToolInput, { capture: true, signal });
}
