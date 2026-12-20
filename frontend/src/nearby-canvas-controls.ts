import { useCallback, useLayoutEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { useStoreApi } from "@xyflow/react";

type Position = { left: number; top: number };
type Side = "top" | "bottom" | "right" | "left";

const gap = 12;
const inactiveSubscription = () => () => {};
const horizontal = (side: Side) => side === "top" || side === "bottom";
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function placeNear(
  anchor: DOMRect,
  { width, height }: DOMRect,
  bounds: DOMRect,
  reserved: DOMRect[],
  sides: Side[],
  clearance = gap,
  preview: DOMRect[] = [],
): Position {
  const all = [...reserved, ...preview];
  const maxX = bounds.right - width, maxY = bounds.bottom - height;
  const middleX = clamp(anchor.left + (anchor.width - width) / 2, bounds.left, maxX);
  const middleY = clamp(anchor.top, bounds.top, maxY);

  for (const side of sides) {
    const alongX = horizontal(side);
    const fixed = {
      top: anchor.top - height - clearance,
      bottom: anchor.bottom + clearance,
      right: anchor.right + clearance,
      left: anchor.left - width - clearance,
    }[side];
    if (fixed < (alongX ? bounds.top : bounds.left) || fixed > (alongX ? maxY : maxX)) continue;
    const preferred = alongX ? middleX : middleY;
    // If an endpoint is in the preferred spot, slide along the same edge
    // before trying the next edge.
    const band = alongX ? new DOMRect(bounds.left, fixed, bounds.width, height)
      : new DOMRect(fixed, bounds.top, width, bounds.height);
    const obstacles = all.filter(box => overlaps(box, band));
    const choices = [preferred, ...obstacles.flatMap(box => alongX
      ? [box.left - width - gap, box.right + gap]
      : [box.top - height - gap, box.bottom + gap])]
      .map(value => alongX ? clamp(value, bounds.left, maxX) : clamp(value, bounds.top, maxY))
      .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
    for (const value of choices) {
      const box = new DOMRect(alongX ? value : fixed, alongX ? fixed : value, width, height);
      if (!obstacles.some(other => overlaps(box, other))) return { left: box.left, top: box.top };
    }
  }

  // A very large object can occupy every edge. Prefer the title side of the
  // card and keep its visible tags, preview, endpoints and other menu usable.
  const choices = [
    { left: bounds.left, top: bounds.top },
    { left: maxX, top: bounds.top },
    { left: middleX, top: clamp(anchor.top, bounds.top, maxY) },
    { left: middleX, top: maxY },
    ...all.flatMap(box => [
      { left: middleX, top: clamp(box.bottom + gap, bounds.top, maxY) },
      { left: middleX, top: clamp(box.top - height - gap, bounds.top, maxY) },
      { left: clamp(box.right + gap, bounds.left, maxX), top: middleY },
      { left: clamp(box.left - width - gap, bounds.left, maxX), top: middleY },
      { left: clamp(box.left - width - gap, bounds.left, maxX), top: bounds.top },
      { left: clamp(box.right + gap, bounds.left, maxX), top: bounds.top },
    ]),
  ];
  choices.sort((a, b) => Math.abs(a.left - middleX) + Math.abs(a.top - middleY) -
    Math.abs(b.left - middleX) - Math.abs(b.top - middleY));
  // 只有在无法全部避让时才允许覆盖预览文字。标题、连线入口和操作优先。
  for (const obstacles of [all, reserved]) {
    const available = choices.find(choice => !obstacles.some(box => overlaps(new DOMRect(choice.left, choice.top, width, height), box)));
    if (available) return available;
  }
  return choices[0]!;
}

// 历史提示跟随快捷栏，给选区操作、工具提示和空画布入口让位。
export function positionHistoryNotice(notice: HTMLDivElement | null) {
  if (!notice) return;
  const workspace = notice.closest(".workspace")!;
  const history = workspace.querySelector(".canvas-history-tools");
  if (!history) return;
  const position = () => {
    const pane = (history.closest(".canvas") ?? workspace).getBoundingClientRect();
    const top = Math.max(pane.top, workspace.querySelector(".topbar")!.getBoundingClientRect().bottom);
    const bounds = new DOMRect(pane.left + 4, top + 4, pane.width - 8, pane.bottom - top - 8);
    notice.style.maxWidth = Math.min(bounds.width, 320) + "px";
    const boxes = (selector: string) => [...workspace.querySelectorAll(selector)]
      .map(node => node.getBoundingClientRect()).filter(box => box.width && box.height && overlaps(box, bounds));
    const reserved = boxes(
      ".canvas-tool-dock, .canvas-quick-tools, .canvas-history-tools, .canvas-zoom-tools, .canvas-tool-hint, " +
      ".canvas-tool-feedback, .canvas-tool-lock, .save-state, .workspace-empty button, .card-actions, .connector-style-panel, " +
      ".chat-context-tools, .project-nav, .react-flow__attribution",
    );
    const point = placeNear(history.getBoundingClientRect(), notice.getBoundingClientRect(), bounds,
      reserved, ["top", "right", "left"], gap, boxes(".react-flow__node, .workspace-empty :is(h2, img, p)"));
    notice.style.left = point.left + "px";
    notice.style.top = point.top + "px";
  };
  position();
  const observer = new ResizeObserver(position);
  observer.observe(history);
  observer.observe(notice);
  // 快捷键先产生历史反馈，随后悬停或聚焦才会显示工具提示。
  for (const hint of workspace.querySelectorAll(".canvas-dock-stack .canvas-tool-hint")) observer.observe(hint);
  return () => observer.disconnect();
}

function readPositions(surface: HTMLElement, bar: HTMLElement, popup?: HTMLElement | null) {
  const canvas = surface.closest(".canvas");
  if (!canvas) return null;
  const workspace = canvas.closest(".workspace")!;
  const a = surface.getBoundingClientRect(), pane = canvas.getBoundingClientRect();
  // 画布延伸到窗口上沿，选区操作仍在悬浮导航下方的可见区域定位。
  const top = Math.max(pane.top, workspace.querySelector(".topbar[data-floating]")?.getBoundingClientRect().bottom ?? 0);
  const c = new DOMRect(pane.left, top, pane.width, pane.bottom - top);
  const dock = canvas.querySelector(".canvas-dock-stack");
  const measureSelection = dock && bar.matches(".card-actions.card-floating") &&
    !canvas.matches(".with-editor") && matchMedia("(pointer: fine)").matches;
  // 每次从普通栏测量，避免同行后的窄尺寸反过来触发恢复。
  bar.removeAttribute("data-dock-selection");
  const barSize = bar.getBoundingClientRect();
  const inset = bar.matches(".card-actions") && barSize.height <= 52 && c.height <= 230 ? 2 : 8;
  const bounds = new DOMRect(c.left + 8, c.top + inset, c.width - 16, c.height - 2 * inset);
  if (!overlaps(a, pane) || bounds.width <= 0 || bounds.height <= 0) return null;
  const reserved = [
    ...workspace.querySelectorAll(":scope > .project-switch-error"),
    ...canvas.querySelectorAll(".connector-entry, .connector-endpoint, .canvas-tool-dock, .canvas-quick-tools, .chat-context-tools, .creation-tools, .canvas-zoom-tools"),
  ].map(element => element.getBoundingClientRect())
    .filter(box => box.width > 0 && box.height > 0 && overlaps(box, c));
  if (measureSelection) {
    // 单行卡旁提示从栏底下 1px 开始，行高 16px、上下各 4px 内边距。
    // 它与创作提示不同时显示，只给实际控件和反馈多留出这一行。
    const tipSpace = getComputedStyle(bar).display === "flex" && dock.querySelector(".canvas-tool-hint") ? 25 : 0;
    dock.setAttribute("data-measure-hints", "");
    for (const element of dock.querySelectorAll(".canvas-tool-feedback, .canvas-placement-feedback, .canvas-tool-hint, .canvas-quick-tools, .canvas-tool-dock")) {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const extra = element.matches(".canvas-tool-hint") ? 0 : tipSpace;
      reserved.push(new DOMRect(box.x, box.y - extra, box.width, box.height + extra));
    }
    dock.removeAttribute("data-measure-hints");
  }
  for (const path of canvas.querySelectorAll<SVGPathElement>(".canvas-connector:not(.connector-preview) > path")) {
    const screen = path.getScreenCTM();
    if (!screen) continue;
    for (const at of [0, path.getTotalLength()]) {
      const { x, y } = path.getPointAtLength(at).matrixTransform(screen);
      const box = new DOMRect(x - 8, y - 8, 16, 16);
      if (overlaps(box, c)) reserved.push(box);
    }
  }
  const preview: DOMRect[] = [];
  const cardContent = ":is(.title-button, .preview, .card-visible-tags)";
  const visibleContent = surface.matches(".thought-card")
    ? surface.querySelectorAll(cardContent) : canvas.querySelectorAll(`.react-flow__node.selected ${cardContent}`);
  const text = document.createRange();
  for (const element of visibleContent) {
    const box = element.getBoundingClientRect();
    if (!overlaps(box, c)) continue;
    if (element.matches(".card-visible-tags")) {
      reserved.push(box);
      continue;
    }
    // The preview box can reserve blank height; only its visible text needs
    // protection when the card fills the canvas.
    text.selectNodeContents(element);
    for (const line of text.getClientRects()) {
      const left = Math.max(line.left, box.left), top = Math.max(line.top, box.top);
      const right = Math.min(line.right, box.right), bottom = Math.min(line.bottom, box.bottom);
      if (right > left && bottom > top) {
        const clipped = new DOMRect(left, top, right - left, bottom - top);
        if (overlaps(clipped, c)) (element.matches(".preview") ? preview : reserved).push(clipped);
      }
    }
  }
  // 直接拉线入口的中心在卡片外 10px，半径 7px。浮栏放在入口之外。
  const clearance = surface.matches(".thought-card") && canvas.querySelector('.connector-entry[data-direct-entry="true"]') ? 20 : gap;
  const toolbarPosition = placeNear(a, barSize, bounds, reserved, ["top", "bottom", "right", "left"], clearance, preview);
  if (measureSelection) {
    const box = new DOMRect(toolbarPosition.left, toolbarPosition.top, barSize.width, barSize.height);
    if (reserved.some(other => overlaps(box, other))) bar.setAttribute("data-dock-selection", "");
  }
  const popupSize = popup?.getBoundingClientRect();
  const popupPosition = popupSize && placeNear(a, popupSize, bounds,
    [...reserved, ...preview, new DOMRect(toolbarPosition.left, toolbarPosition.top, barSize.width, barSize.height)],
    ["right", "left", "bottom", "top"]);
  return { toolbar: toolbarPosition, popup: popupPosition, maxWidth: bounds.width, maxHeight: bounds.height };
}

export function placeCanvasPopup(surface: HTMLElement, toolbar: HTMLElement, popup: HTMLElement) {
  return readPositions(surface, toolbar, popup)?.popup ?? null;
}

export function useNearbyCanvasControls(
  anchor: RefObject<HTMLElement | null>,
  toolbar: RefObject<HTMLElement | null>,
  popup?: RefObject<HTMLElement | null>,
  active = true,
) {
  const store = useStoreApi();
  useSyncExternalStore(active ? store.subscribe : inactiveSubscription,
    () => active ? store.getState().transform : null);
  const [positions, setPositions] = useState<{
    toolbar: Position;
    popup?: Position | undefined;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);

  const position = useCallback(() => {
    if (!active || !anchor.current || !toolbar.current) return;
    const next = readPositions(anchor.current, toolbar.current, popup?.current);
    setPositions(previous =>
      previous?.toolbar.left === next?.toolbar.left && previous?.toolbar.top === next?.toolbar.top &&
      previous?.popup?.left === next?.popup?.left && previous?.popup?.top === next?.popup?.top &&
      previous?.maxWidth === next?.maxWidth && previous?.maxHeight === next?.maxHeight ? previous : next);
  }, [active, anchor, popup, toolbar]);
  const placePopup = useCallback((element: HTMLElement) =>
    active && anchor.current && toolbar.current
      ? placeCanvasPopup(anchor.current, toolbar.current, element)
      : null, [active, anchor, toolbar]);

  useLayoutEffect(position);
  useLayoutEffect(() => {
    if (!active) return;
    const surface = anchor.current, bar = toolbar.current, panel = popup?.current;
    const canvas = surface?.closest(".canvas");
    if (!surface || !bar || !canvas) return;
    const resize = new ResizeObserver(position);
    for (const element of [surface, bar, canvas, panel, canvas.querySelector(".chat-context-tools")]) if (element) resize.observe(element);
    if (bar.matches(".card-actions")) {
      for (const element of canvas.querySelectorAll(".canvas-tool-feedback, .canvas-quick-tools, .canvas-tool-dock"))
        resize.observe(element, { box: "border-box" });
    }
    // 布局回执可能在浮栏显示后才放开连线入口，不能等按钮获焦才避让。
    const move = new MutationObserver(changes => {
      const changed = changes.some(({ type, addedNodes, removedNodes }) =>
        type === "attributes" || [...addedNodes, ...removedNodes].some(node =>
          node instanceof Element && node.matches(".connector-entry, .connector-endpoint")));
      if (changed) position();
    });
    move.observe(surface.closest(".react-flow__node") ?? surface, { attributes: true, attributeFilter: ["style"] });
    const portal = canvas.querySelector(".react-flow__viewport-portal");
    if (portal) move.observe(portal, { childList: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      resize.disconnect();
      move.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [active, anchor, popup, position, toolbar]);
  return { positions, placePopup };
}
