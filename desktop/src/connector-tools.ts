import { EdgelessCRUDIdentifier } from "@blocksuite/affine-block-surface";
import { EditorIconButton } from "@blocksuite/affine-components/toolbar";
import { EdgelessLineStylesPanel } from "@blocksuite/affine-components/edgeless-line-styles-panel";
import { connectorToolbarConfig, connectorToolbarExtension, ConnectorTool } from "@blocksuite/affine-gfx-connector";
import { shapeToolbarExtension } from "@blocksuite/affine-gfx-shape";
import { ConnectorElementModel, ConnectorMode, LineWidth, resolveColor, ShapeElementModel, StrokeStyle } from "@blocksuite/affine-model";
import { DocModeProvider, EditPropsStore, ToolbarModuleExtension, type ToolbarContext, type LastProps } from "@blocksuite/affine-shared/services";
import { ConnectorSchema } from "@blocksuite/affine-shared/utils";
import { AffineToolbarWidget, toolbarWidget } from "@blocksuite/affine-widget-toolbar";
import { ConnectorCIcon, ConnectorEIcon, ConnectorLIcon, DeleteIcon, DuplicateIcon } from "@blocksuite/icons/lit";
import { BlockFlavourIdentifier, WidgetViewExtension } from "@blocksuite/std";
import type { GfxController } from "@blocksuite/std/gfx";
import type { ExtensionType } from "@blocksuite/store";
import { css, html, render } from "lit";
import { literal } from "lit/static-html.js";
import { Slider } from "../.upstream/affine/blocksuite/affine/components/src/slider/slider";
import { renderMenu } from "@blocksuite/affine-widget-edgeless-toolbar";
import type { PickColorEvent } from "@blocksuite/affine-components/color-picker";
import type { LineDetailType } from "@blocksuite/affine-components/edgeless-line-styles-panel";
import { effect } from "@preact/signals-core";
import { styleMap } from "lit/directives/style-map.js";
import { TinyColor } from "@ctrl/tinycolor";
import { editorScheme, type Translate } from "./preferences";

// 只在 Edgeless 连线浮栏启用触控尺寸，Page 和其他滑块保留各自的尺寸。
EditorIconButton.styles = css`
  ${EditorIconButton.styles}
  .icon-container {
    min-width: var(--connector-hit, 0px);
    min-height: var(--connector-hit, 0px);
    justify-content: var(--justify, center);
  }
`;
Slider.styles = css`
  ${Slider.styles}
  .slider-container { min-height: var(--connector-hit, 0px); }
`;
EdgelessLineStylesPanel.styles = css`
  ${EdgelessLineStylesPanel.styles}
  :host { flex-wrap: var(--line-wrap, nowrap); justify-content: center; }
  edgeless-line-width-panel { flex-basis: var(--line-width, auto); }
  editor-toolbar-separator { display: var(--line-divider, block); }
`;

// 原生滑块按 itemSize 计算拖动区间，命中宽度也必须同步，不能只放大圆点的 CSS。
function watchLineWidth(host: HTMLElement) {
  const media = matchMedia("(any-pointer: coarse)");
  const resize = async () => {
    const panel = host.querySelector("edgeless-line-styles-panel");
    if (!panel) return;
    await panel.updateComplete;
    const widths = panel.shadowRoot?.querySelector("edgeless-line-width-panel");
    await widths?.updateComplete;
    const slider = widths?.shadowRoot?.querySelector<Slider>("affine-slider");
    if (slider) slider.sliderStyle = { itemSize: media.matches ? 44 : 16 };
  };
  const observer = new MutationObserver(resize);
  observer.observe(host, { childList: true, subtree: true });
  void resize();
  media.addEventListener("change", resize);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", resize);
  };
}

// 单选形状只开放原生连线入口，保留纯连线选区的编辑浮栏。
class ConnectorToolbar extends AffineToolbarWidget {
  static override styles = css`
    ${AffineToolbarWidget.styles}
    editor-toolbar {
      max-width: calc(var(--tool-width) - 32px);
      overflow-x: auto;
      overscroll-behavior: contain;
      scrollbar-width: none;
      touch-action: pan-x;
    }
    @media (any-pointer: coarse) {
      editor-toolbar { --connector-hit: 44px; height: 44px; }
      edgeless-line-styles-panel {
        width: 264px; --line-width: 264px; --line-wrap: wrap; --line-divider: none;
      }
    }
  `;
  override connectedCallback() {
    super.connectedCallback();
    this.disposables.add(watchLineWidth(this.toolbar));
    const observe = new MutationObserver(records => {
      if (this.toolbar.hasAttribute("data-open") || records.some(record => record.attributeName === "data-open")) {
        this.dispatchEvent(new Event("fw-project-overlays", { bubbles: true, composed: true }));
      }
    });
    observe.observe(this.toolbar, { childList: true, attributes: true, attributeFilter: ["style", "data-open"] });
    this.disposables.add(() => observe.disconnect());
  }
  override updateWithSurface(ctx: ToolbarContext, active: boolean, ids: string[]) {
    const model = ids.length === 1 && ctx.gfx.getElementById(ids[0]!);
    const shape = model instanceof ShapeElementModel && !model.group && !model.isLocked();
    super.updateWithSurface(ctx, active && (shape || ids.every(id => ctx.gfx.getElementById(id) instanceof ConnectorElementModel)), ids);
  }
}
customElements.define("fw-connector-toolbar", ConnectorToolbar);
const widget = WidgetViewExtension("affine:page", "affine-toolbar-widget", literal`fw-connector-toolbar`);

const connector = ToolbarModuleExtension({
  id: BlockFlavourIdentifier("affine:surface:connector"),
  config: {
    ...connectorToolbarConfig,
    // 上游读取选区用 peek，且同一批次内关闭再开启 Surface 不改变最终标志。
    // 订阅每次更新的模型集合，改线宽或从一条线换到另一条时也刷新原生浮栏。
    when: ctx => ctx.elementsMap$.value.has("affine:surface:connector") && connectorToolbarConfig.when(ctx),
    actions: [
      ...connectorToolbarConfig.actions.map(group => group.id === "c.endpoint-style" && "actions" in group ? {
        ...group,
        actions: group.actions.map(action => action.id !== "b.flip-direction" ? action : {
          ...action,
          run(ctx: ToolbarContext) {
            for (const line of ctx.getSurfaceModelsByType(ConnectorElementModel)) {
              ctx.gfx.updateElement(line, {
                frontEndpointStyle: line.rearEndpointStyle, rearEndpointStyle: line.frontEndpointStyle,
              });
            }
          },
        }),
      } : group),
      {
        id: "h.duplicate",
        content(ctx) {
          const lines = ctx.getSurfaceModelsByType(ConnectorElementModel);
          const line = lines[0];
          if (lines.length !== 1 || !line) return null;
          const duplicate = () => {
            const surface = ctx.gfx.surface;
            if (!surface) return;
            // D330 将原卡上的相对锚点先换为世界坐标，副本不带原身份或图层序号。
            const { id, index, ...rest } = line.yMap.toJSON();
            const offset = (point: number[]) => ({ position: [point[0]! + 24, point[1]! + 24] });
            const copy = surface.addElement({ ...rest, type: "connector",
              source: offset(line.absolutePath[0]!), target: offset(line.absolutePath.at(-1)!) });
            ctx.gfx.selection.set({ elements: [copy], editing: false });
          };
          const label = document.documentElement.lang === "en" ? "Duplicate" : "创建副本";
          return html`<editor-icon-button data-connector-duplicate aria-label=${label} .tooltip=${label}
            @click=${duplicate}>${DuplicateIcon()}</editor-icon-button>`;
        },
      },
      {
        id: "i.delete",
        content(ctx) {
          const remove = () => {
            const lines = ctx.getSurfaceModelsByType(ConnectorElementModel);
            ctx.gfx.selection.clear();
            for (const line of lines) ctx.gfx.surface?.deleteElement(line.id);
          };
          const label = document.documentElement.lang === "en" ? "Delete" : "删除";
          return html`<editor-icon-button data-connector-delete aria-label=${label} .tooltip=${label}
            @click=${remove}>${DeleteIcon()}</editor-icon-button>`;
        },
      },
    ],
  },
});

const shape = ToolbarModuleExtension({
  id: BlockFlavourIdentifier("affine:surface:shape"),
  config: {
    when: ctx => ctx.elementsMap$.value.has("affine:surface:shape"),
    actions: [{
      id: "a.draw-connector",
      content(ctx) {
        const [source] = ctx.getSurfaceModelsByType(ShapeElementModel);
        if (!source) return null;
        const start = (event: MouseEvent) => {
          event.stopPropagation();
          if (ctx.readonly || !ctx.gfx.selection.has(source.id)) return;
          const point = ctx.gfx.viewport.toViewCoordFromClientCoord([event.x, event.y]);
          const mode = ctx.std.get(EditPropsStore).lastProps$.peek().connector.mode;
          ctx.store.captureSync();
          ctx.gfx.tool.setTool(ConnectorTool, { mode });
          ctx.gfx.tool.get(ConnectorTool).quickConnect(point, source);
        };
        const label = document.documentElement.lang === "en" ? "Draw connector" : "绘制连线";
        return html`<editor-icon-button data-testid="draw-connector" aria-label=${label}
          .tooltip=${label} @click=${start}>${ConnectorCIcon()}</editor-icon-button>`;
      },
    }],
  },
});

export function connectorExtension(ext: ExtensionType) {
  if (ext === shapeToolbarExtension) return shape;
  return ext === connectorToolbarExtension ? connector : ext === toolbarWidget ? widget : ext;
}

export type ConnectorStyle = LastProps["connector"];
export function connectTools(gfx: GfxController, editCaption: (id: string, changes: Record<string, unknown>) => boolean) {
  gfx.std.get(DocModeProvider).getEditorMode = () => "edgeless";
  const props = gfx.std.get(EditPropsStore);
  const key = "forkwise:connector-style";
  const saved = localStorage.getItem(key);
  let initial: ConnectorStyle | undefined;
  if (saved) {
    try { initial = ConnectorSchema.parse(JSON.parse(saved)); }
    catch { /* 旧版偏好不可读时恢复默认，只影响新线。 */ }
  }
  props.recordLastProps("connector", initial ?? { mode: ConnectorMode.Straight, strokeWidth: LineWidth.Four });
  const record = props.recordLastProps.bind(props);
  props.recordLastProps = (kind, changes) => {
    record(kind, changes);
    if (kind === "connector") localStorage.setItem(key, JSON.stringify(props.lastProps$.peek().connector));
  };
  // D520 编辑已有线只更新模型，绕开上游同时记录最近新建样式的分支。
  const crud = gfx.std.get(EdgelessCRUDIdentifier);
  const update = crud.updateElement;
  crud.updateElement = (id, changes) => {
    if (editCaption(id, changes)) return;
    const model = gfx.getElementById(id);
    if (!(model instanceof ConnectorElementModel)) return update(id, changes);
    // 用户明确切换路径才把旧折线越过终点的距离归一；颜色、端点外观等修改保留原值。
    if ("mode" in changes && changes.mode !== model.mode && model.labelOffset.distance > 1) {
      gfx.surface?.updateElement(id, { ...changes, labelOffset: { ...model.labelOffset, distance: 1 } });
    } else gfx.surface?.updateElement(id, changes);
  };
  return {
    style: props.lastProps$,
    set(changes: Partial<ConnectorStyle>) {
      props.recordLastProps("connector", changes);
      if (changes.mode !== undefined && gfx.tool.currentToolName$.peek() === "connector") {
        gfx.tool.setTool(ConnectorTool, { mode: changes.mode });
      }
    },
  };
}

// 摘要和展开后的控件订阅同一编辑器的新建偏好。编辑选线不会修改这份偏好。
export function showConnectorSummary(host: HTMLElement, tools: ReturnType<typeof connectTools>) {
  return effect(() => {
    const { stroke, strokeWidth } = tools.style.value.connector;
    const color = resolveColor(stroke, editorScheme.value);
    const opacity = Math.round(new TinyColor(color).getAlpha() * 100);
    render(html`<i style=${styleMap({ backgroundColor: color, height: strokeWidth + "px" })}></i>
      <span>${strokeWidth}</span><span>${opacity}%</span>`, host);
    host.parentElement!.setAttribute("aria-description", `${color}, ${opacity}%, ${strokeWidth}px`);
  });
}

// 和原生「连线」工具共享一份新建偏好。当前选线的菜单仍由 Edgeless 挂在选区旁。
export function showConnectorStyles(host: HTMLElement, tools: ReturnType<typeof connectTools>, t: Translate) {
  const stop = effect(() => {
    const { mode, stroke, strokeWidth, strokeStyle } = tools.style.value.connector;
    const theme = editorScheme.value;
    const pick = (event: PickColorEvent) => {
      if (event.type === "pick") tools.set({ stroke: event.detail.value });
    };
    const change = ({ detail }: CustomEvent<LineDetailType>) => {
      if (detail.type === "size") tools.set({ strokeWidth: detail.value });
      else tools.set({ strokeStyle: detail.value });
    };
    render(html`
      ${renderMenu({
        label: t("新建连线路径", "New connector path"), currentValue: mode, onPick: mode => tools.set({ mode }),
        items: [
          { key: t("直线", "Straight"), value: ConnectorMode.Straight, icon: ConnectorLIcon() },
          { key: t("折线", "Elbowed"), value: ConnectorMode.Orthogonal, icon: ConnectorEIcon() },
          { key: t("曲线", "Curve"), value: ConnectorMode.Curve, icon: ConnectorCIcon() },
        ],
      })}
      <edgeless-color-picker-button .label=${t("新建连线外观", "New connector stroke")}
        .theme=${theme} .color=${resolveColor(stroke, theme)} .originalColor=${stroke}
        .hollowCircle=${true} .pick=${pick}>
        <edgeless-line-styles-panel slot="other" style="display:flex;gap:8px"
          .lineStyles=${[StrokeStyle.Solid, StrokeStyle.Dash]} .lineSize=${strokeWidth}
          .lineStyle=${strokeStyle} @select=${change}></edgeless-line-styles-panel>
      </edgeless-color-picker-button>`, host);
  });
  const unwatch = watchLineWidth(host);
  return () => { stop(); unwatch(); };
}
