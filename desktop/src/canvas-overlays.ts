import type { ZoomBarToggleButton } from "../.upstream/affine/blocksuite/affine/widgets/edgeless-zoom-toolbar/src/zoom-bar-toggle-button";

// 宿主、顶栏与工具占位在工作台排版结束后统一读取。浮层只能消费本轮结果，不搬动工具。
export interface Projection {
  bounds: DOMRect;
  fixed: DOMRect[];
  occupied: DOMRect[];
  dock: DOMRect | undefined;
  header?: DOMRect;
  navigationRow?: DOMRect;
  card?: DOMRect;
  snap?: DOMRect;
  slidePreviews?: DOMRect[];
  watchSelection?: boolean;
  conflicts: { items: string[]; missingWidth: number; missingHeight: number };
  slideMenu?: { item: "basket" | "connector-menu" | "shape-menu" | "pen-menu"; missingWidth: number; missingHeight: number };
}
export const projections = new WeakMap<HTMLElement, Projection>();
export const openSlides = new WeakMap<HTMLElement, HTMLElement>();

// 只补被裁掉的像素会吸回原位。向右滚到能露出完整按钮的第一个吸附点。
export function revealCardTool(bar: HTMLElement, button: HTMLElement) {
  const left = button.offsetLeft, start = left + button.offsetWidth - bar.clientWidth;
  if (left < bar.scrollLeft) bar.scrollLeft = left;
  else if (start > bar.scrollLeft) {
    bar.scrollLeft = Array.from(bar.querySelectorAll("button")).find(item => item.offsetLeft >= start)?.offsetLeft ?? left;
  }
}

// 原生滑动菜单逐帧定位。变更它的报告时仍保留本次投影的其他冲突。
export function reportOverlays(canvas: HTMLElement, frame: Projection, slide?: Projection["slideMenu"]) {
  if (slide) frame.slideMenu = slide;
  else delete frame.slideMenu;
  const { items, missingWidth, missingHeight } = frame.conflicts;
  if (!items.length && !slide) {
    delete canvas.dataset.overlayConflict;
    return;
  }
  const value = JSON.stringify(slide ? { items: [...items, slide.item],
    missingWidth: Math.max(missingWidth, slide.missingWidth),
    missingHeight: Math.max(missingHeight, slide.missingHeight) } : frame.conflicts);
  if (canvas.dataset.overlayConflict !== value) canvas.dataset.overlayConflict = value;
}

export function clearFeedback(overlay: HTMLElement) {
  delete overlay.dataset.compact;
  delete overlay.dataset.wrap;
  for (const property of ["left", "top", "bottom", "transform", "max-height", "max-width"]) overlay.style.removeProperty(property);
}

const within = (x: number, start: number, end: number) => Math.max(start, Math.min(end, x));
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const swap = (r: DOMRect) => new DOMRect(r.y, r.x, r.height, r.width);

// Electron 45 已支持原生文本框的值范围，当前 lib.dom 尚未声明。
interface TitleEditor extends HTMLTextAreaElement {
  createValueRange(start: number, end: number): { getBoundingClientRect(): DOMRect; disconnect(): void };
}

function titleEndpoint(edit: TitleEditor) {
  const at = edit.selectionDirection === "backward" ? edit.selectionStart : edit.selectionEnd;
  const value = edit.value, style = getComputedStyle(edit);
  const line = parseFloat(style.lineHeight);
  // 换行后的折叠范围仍可能指向上一行。末行直接按真实内容高度算，包含尾空行。
  if (at === value.length) {
    const bottom = edit.scrollHeight - parseFloat(style.paddingBottom) - edit.scrollTop;
    return { top: bottom - line, bottom };
  }
  let start = at;
  while (start && value[start - 1] === "\n") start--;
  if (!start) {
    const top = parseFloat(style.paddingTop) + at * line - edit.scrollTop;
    return { top, bottom: top + line };
  }
  const range = edit.createValueRange(start, start);
  try {
    const box = range.getBoundingClientRect();
    const top = box.top - edit.getBoundingClientRect().top + (at - start) * line;
    // 原生范围只给出字形高度，不像整行那样自带上下留白。补滚时要避开内描边。
    return { top, bottom: top + box.height, inset: Math.max(0, -parseFloat(style.outlineOffset)) };
  } finally { range.disconnect(); }
}

// 最近的无交叠位置必在原位、边界或障碍物的一侧。按列合并占用区间，并量出容纳指定宽度时能用的最高空隙。
export function fitOverlay(bounds: DOMRect, obstacles: DOMRect[], wanted: DOMRect) {
  const { width, height } = wanted;
  const columns = new Set([wanted.left, bounds.left, bounds.right - width]);
  const occupied = obstacles.filter(box => overlaps(box, bounds)).sort((a, b) => a.top - b.top);
  for (const box of occupied) {
    columns.add(box.left - width);
    columns.add(box.right);
  }
  let best: DOMRect | undefined;
  let distance = Infinity, room = 0;
  for (const left of columns) {
    if (left < bounds.left || left + width > bounds.right) continue;
    let ceiling = bounds.top;
    for (const box of [...occupied, bounds]) {
      if (box !== bounds && (box.left >= left + width || box.right <= left)) continue;
      const floor = box === bounds ? bounds.bottom : box.top;
      room = Math.max(room, floor - ceiling);
      if (floor - ceiling >= height) {
        const top = within(wanted.top, ceiling, floor - height);
        const score = Math.hypot(left - wanted.left, top - wanted.top);
        if (score < distance) {
          best = new DOMRect(left, top, width, height);
          distance = score;
        }
      }
      ceiling = Math.max(ceiling, box.bottom);
    }
  }
  return { box: best, missingWidth: Math.max(0, width - bounds.width),
    missingHeight: Math.max(0, height - (width > bounds.width ? bounds.height : room)), room };
}

export interface ZoomLayout {
  anchor: DOMRect;
  toggle: ZoomBarToggleButton;
  popup: HTMLElement | null | undefined;
  toolbar: Element | null | undefined;
  cell: DOMRect;
}

export function projectCanvas(canvas: HTMLElement, available: number, dock: HTMLElement | null | undefined,
  arrangeZoom: (zoom: ZoomLayout, frame: Projection) => {item: string; missingWidth: number; missingHeight: number} | undefined) {
  const root = canvas.closest("main")!;
  const bounds = canvas.getBoundingClientRect();
  bounds.width = available;
  const fixed: DOMRect[] = [], occupied: DOMRect[] = [];
  function add(element: Element | null | undefined, list = fixed) {
    const rect = element?.getBoundingClientRect();
    if (rect?.width && rect.height && overlaps(rect, bounds)) list.push(rect);
    return rect;
  }
  let navigation: DOMRect | undefined;
  for (const el of root.querySelectorAll(".topbar > *, .topbar nav, .actions-bar, .connector-style-panel, .service, .focus-exit, #project-navigation, .welcome:not([data-unavailable]) :is(h1, button)")) {
    const rect = add(el);
    if (el.matches(".topbar nav")) navigation = rect;
  }
  const zoomWidget = canvas.querySelector("affine-edgeless-zoom-toolbar-widget");
  const zoomAnchor = add(zoomWidget);
  const slide = projections.get(canvas)?.slideMenu;
  const conflicts: Projection["conflicts"] = { items: [], missingWidth: 0, missingHeight: 0 };
  const frame: Projection = { bounds, fixed, occupied, dock: add(dock), conflicts };
  const topbar = root.querySelector<HTMLElement>(".topbar");
  const header = topbar?.getBoundingClientRect();
  if (header?.height && topbar?.dataset.compactTopbar === "true") frame.header = header;
  // 第二排按实际换行判定。空隙可拖动画布，普通浮层仍只避让可见的导航控件。
  if (header?.height && navigation?.height && navigation.width && navigation.top >= header.bottom) {
    frame.navigationRow = new DOMRect(bounds.left, navigation.top, bounds.width, navigation.height);
  }
  projections.set(canvas, frame);
  occupied.push(...fixed);
  const controls = root.querySelector<HTMLElement>(".card-tools, .title-anchor");
  const feedback = root.querySelector<HTMLElement>(".feedback");
  if (openSlides.has(canvas)) frame.slidePreviews = [];
  frame.watchSelection = !!(controls || feedback || frame.slidePreviews);
  const floating = canvas.querySelector("fw-connector-toolbar")?.shadowRoot?.querySelector("editor-toolbar");
  const toolbarOpen = floating?.hasAttribute("data-open");
  const connector = toolbarOpen && floating?.querySelector('[data-testid="draw-connector"], [data-connector-delete]');
  const placement = root.querySelector<HTMLElement>(".placement");
  function report(item: string, gap: { missingWidth: number; missingHeight: number }) {
    conflicts.items.push(item);
    conflicts.missingWidth = Math.max(conflicts.missingWidth, gap.missingWidth);
    conflicts.missingHeight = Math.max(conflicts.missingHeight, gap.missingHeight);
  }
  const cards: DOMRect[] = [];
  let selected: DOMRect | undefined;
  if (controls || feedback || connector || placement || frame.slidePreviews) {
    for (const card of canvas.querySelectorAll<HTMLElement>(".reference-card")) {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height || !overlaps(rect, bounds)) continue;
      cards.push(rect);
      if (card.dataset.card === controls?.dataset.forCard) {
        selected = card.querySelector("strong")?.getBoundingClientRect();
        frame.card = rect;
      }
      const title = card.querySelector("strong");
      if (title) {
        const text = new Range();
        text.selectNodeContents(title);
        for (const line of text.getClientRects()) if (overlaps(bounds, line)) {
          occupied.push(line);
        }
      }
      for (const node of card.querySelectorAll(".card-tags, .card-attachments")) add(node, occupied);
      if (frame.slidePreviews) add(card.querySelector(".card-preview"), frame.slidePreviews);
    }
  }
  for (const host of canvas.querySelectorAll("edgeless-selected-rect, edgeless-auto-complete")) {
    const scope = host.shadowRoot ?? host;
    for (const node of scope.querySelectorAll(".handle, .edgeless-auto-complete-arrow")) add(node, occupied);
    for (const handles of scope.querySelectorAll("edgeless-connector-handle, edgeless-auto-complete")) {
      for (const node of (handles.shadowRoot ?? handles).querySelectorAll(".line-controller:not(.line-controller-hidden), .edgeless-auto-complete-arrow")) add(node, occupied);
    }
  }
  if (placement) {
    // 提示允许点击穿透，仍须避开实际字行。先扣掉上轮位移，再按原布局找最近空位。
    const wanted = placement.getBoundingClientRect();
    const [dx = 0, dy = 0] = placement.style.translate.split(" ").filter(Boolean).map(parseFloat);
    wanted.x -= dx;
    wanted.y -= dy;
    let result = fitOverlay(bounds, [...occupied, ...cards], wanted);
    if (!result.box) result = fitOverlay(bounds, occupied, wanted);
    const slot = result.box;
    if (!slot) report("placement", result);
    placement.style.visibility = slot ? "" : "hidden";
    placement.style.translate = slot ? `${slot.x - wanted.x}px ${slot.y - wanted.y}px` : "";
    if (slot) { fixed.push(slot); occupied.push(slot); }
  }
  if (floating && connector) {
    // 形状快连与选线浮栏共用宿主。保留上游跟随选区的 transform，只用 translate 避让。
    const wanted = floating.getBoundingClientRect();
    const [dx = 0, dy = 0] = floating.style.translate ? floating.style.translate.split(" ").map(parseFloat) : [];
    wanted.x -= dx;
    wanted.y -= dy;
    let result = fitOverlay(bounds, [...occupied, ...cards], wanted);
    if (!result.box) result = fitOverlay(bounds, occupied, wanted);
    if (!result.box) report(connector.hasAttribute("data-connector-delete") ? "connector-toolbar" : "draw-connector", result);
    const slot = result.box;
    const translate = slot ? `${slot.x - wanted.x}px ${slot.y - wanted.y}px` : "";
    if (Math.abs((slot?.x ?? wanted.x) - wanted.x - dx) >= .01 ||
        Math.abs((slot?.y ?? wanted.y) - wanted.y - dy) >= .01) floating.style.translate = translate;
  } else if (floating?.style.translate) floating.style.removeProperty("translate");
  if (toolbarOpen) add(floating, occupied);
  // 预留和排放共用本轮锚点与弹层。弹层先挂载，内部工具栏可能还没渲染。
  const toggle = zoomWidget?.shadowRoot?.querySelector<ZoomBarToggleButton>("zoom-bar-toggle-button");
  const popup = toggle?.shadowRoot?.querySelector<HTMLElement>(".blocksuite-portal");
  const zoom = zoomAnchor && toggle ? {
    anchor: zoomAnchor, toggle, popup, toolbar: popup?.shadowRoot?.querySelector("edgeless-zoom-toolbar"),
    cell: new DOMRect(zoomAnchor.left, zoomAnchor.top - 50, 46, 46),
  } : undefined;
  function placeZoom() {
    if (!zoom) return;
    const gap = arrangeZoom(zoom, frame);
    if (gap) report(gap.item, gap);
  }
  // 缩放可按整格横滚，重试没有其它入口。先留一格，等卡栏和保存反馈落位再排实际菜单。
  const zoomIndex = occupied.length;
  const zoomCell = frame.card && zoom?.popup && zoom.toolbar && feedback?.matches(":has(> span:first-child + button[data-save-retry]:last-child)") &&
    fitOverlay(bounds, occupied, zoom.cell).box;
  if (zoomCell) occupied.push(zoomCell);
  else placeZoom();
  const pane = new DOMRect(bounds.left + 4, bounds.top + 4, bounds.width - 8, bounds.height - 8);
  let toolsWanted: DOMRect | undefined, toolsSlot: DOMRect | undefined;
  function singleTool(obstacles: DOMRect[], wanted: DOMRect) {
    // 先保留边框，最后尝试只有一整格的净空。按钮始终至少 44×44。
    for (const size of [46, 44]) {
      const slot = fitOverlay(pane, obstacles, new DOMRect(wanted.x, wanted.y, size, size)).box;
      if (slot) return slot;
    }
  }
  const priorLeft = controls?.scrollLeft, priorWidth = controls?.clientWidth;
  if (controls) {
    delete controls.dataset.compact;
    const edit = controls.querySelector<TitleEditor>(".card-title-editor");
    controls.hidden = !selected && !edit;
    if (selected && frame.card) {
      const { card } = frame;
      const whole = fitOverlay(bounds, frame.header ? [...fixed, frame.header] : fixed, card);
      if (!whole.box) report("card", whole);
      if (edit) {
        controls.style.removeProperty("max-width");
        // 先算出最终宽度。每次投影先撑到原宽再收窄会改变编辑框的滚动位置。
        let width = Math.min(Math.max(96, selected.width), pane.width);
        const minimum = new DOMRect(selected.left, selected.top, Math.round(width), 46);
        let room = fitOverlay(pane, fixed, minimum);
        if (!room.box) {
          // 原宽连一行也放不下时，交换两轴量出可用宽度。只缩输入框，不改卡片。
          const availableWidth = Math.floor(fitOverlay(swap(pane), fixed.map(swap), swap(minimum)).room);
          if (availableWidth >= 96) {
            width = availableWidth;
            minimum.width = width;
            room = fitOverlay(pane, fixed, minimum);
          }
        }
        const maxHeight = Math.max(46, Math.floor(Math.min(bounds.height * .6, room.room))) + "px";
        if (controls.style.width !== width + "px" || edit.style.maxHeight !== maxHeight) {
          // 用户已滚离选区时保持阅读位置。只在尺寸变化时照顾原本可见的活动端。
          const before = edit.style.maxHeight && edit.value && edit === document.activeElement
            ? edit.getBoundingClientRect() : undefined;
          const point = before && titleEndpoint(edit);
          controls.style.width = width + "px";
          edit.style.maxHeight = maxHeight;
          if (before && point && point.bottom > 0 && point.top < before.height && edit.scrollHeight > edit.clientHeight) {
            const after = edit.getBoundingClientRect();
            if (before.width !== after.width || before.height !== after.height) {
              const { top, bottom, inset = 0 } = titleEndpoint(edit);
              if (top < inset) edit.scrollTop += top - inset;
              else if (bottom > after.height - inset) edit.scrollTop += bottom - after.height + inset;
            }
          }
        }
      } else controls.style.removeProperty("width");
      const widths = Array.from(controls.querySelectorAll("button"), b => b.getBoundingClientRect().width);
      const width = edit ? controls.offsetWidth : Math.ceil(widths.reduce((a, b) => a + b, 2));
      const wanted = new DOMRect(edit ? selected.left : card.left + (card.width - width) / 2,
        edit ? selected.top : card.top - controls.offsetHeight - 12, width, controls.offsetHeight);
      const blocked = edit ? fixed : occupied;
      let result = fitOverlay(pane, edit ? fixed : [...occupied, ...cards], wanted);
      // 大卡可让出正文预览区，标题、标签与连接入口继续保留。
      if (!result.box && !edit) result = fitOverlay(pane, [...blocked, selected], wanted);
      while (!result.box && widths.length > 1) {
        wanted.width -= widths.pop()!;
        result = fitOverlay(pane, blocked, wanted);
      }
      if (!result.box) report("card-tools", result);
      if (edit) {
        controls.hidden = !result.box;
        if (result.box) {
          controls.style.left = result.box.left + "px";
          controls.style.top = result.box.top + "px";
          occupied.push(result.box);
        }
      } else {
        toolsWanted = wanted;
        toolsSlot = result.box ?? singleTool(occupied, wanted);
      }
    }
  }
  const noticeText = feedback?.querySelector<HTMLElement>(":scope > .notice-text:first-child:has(+ button:last-child > svg)");
  // 待查回与带创建错误的待查回都能从原新建入口继续。其它任务共用面板时不能一起延后。
  const creation = feedback?.dataset.creation !== undefined &&
    feedback.matches(":has(> span:first-child + button:last-child, > .notice-text:first-child + span + button + button:last-child > svg)");
  const scroller = feedback?.dataset.compact === "column" ? noticeText : feedback;
  const scrollTop = scroller?.scrollTop ?? 0;
  const atEnd = scroller && scrollTop > 0 && scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  if (feedback?.style.top || feedback?.dataset.compact) clearFeedback(feedback);
  if (feedback && (creation || cards.length || controls || occupied.length > fixed.length)) {
    const width = feedback.getBoundingClientRect().width, height = feedback.scrollHeight + 2;
    const wanted = new DOMRect(bounds.left + (available - width) / 2,
      (frame.dock?.top ?? bounds.bottom) - height - 6, width, height);
    const blocked = toolsSlot ? [...occupied, toolsSlot] : occupied;
    let result = fitOverlay(pane, [...blocked, ...cards], wanted);
    if (!result.box) result = fitOverlay(pane, blocked, wanted);
    // 长消息可借第二排导航一侧的空间。先按该宽度真实换行，再量高度，最后才允许正文滚动。
    const nav = root.querySelector(".topbar nav")?.getBoundingClientRect();
    if (!result.box && nav && pane.right - nav.right >= 100 && pane.right - nav.right < width) {
      wanted.width = pane.right - nav.right;
      feedback.style.maxWidth = wanted.width + "px";
      wanted.height = feedback.scrollHeight + 2;
      result = fitOverlay(pane, blocked, wanted);
    }
    // 单独保存失败时，按两行状态和完整重试键的实宽与卡栏联合找位。
    // 关窗提示含有额外的裸文本，不能仅靠元素数量判断。
    if (!result.box && toolsWanted && feedback.matches(':has(> span:first-child + button[data-save-retry=""]:last-child)')) {
      feedback.dataset.compact = "retry";
      feedback.style.removeProperty("max-width");
      const compact = feedback.getBoundingClientRect();
      const retry = fitOverlay(pane, occupied, new DOMRect(wanted.x, wanted.y, compact.width, feedback.scrollHeight + 2));
      const slot = retry.box && singleTool([...occupied, retry.box], toolsWanted);
      if (slot) {
        toolsSlot = slot;
        result = retry;
      } else {
        delete feedback.dataset.compact;
        feedback.style.maxWidth = wanted.width + "px";
      }
    }
    if (!result.box) {
      // 查回按钮在窄列可能换成三行。至少给最高的操作留出完整一屏。
      const buttons = creation ? Array.from(feedback.querySelectorAll("button")) : [];
      if (creation) feedback.dataset.wrap = "";
      const actionHeight = () => Math.max(44, ...buttons.map(button => button.offsetHeight)) + 2;
      wanted.height = actionHeight();
      result = fitOverlay(pane, blocked, wanted);
      if (!result.box) {
        report("feedback", result);
        // 和卡旁栏联合找位。单关闭通知至少留两个汉字和关闭键，查回面板至少容纳一个完整按钮。
        if (noticeText || creation) {
          const candidates: DOMRect[] = [];
          const transposed = occupied.map(swap);
          const minimum = creation ? 50 : 80;
          for (const height of creation ? [46] : [46, 44]) {
            const room = Math.floor(fitOverlay(swap(pane), transposed,
              new DOMRect(wanted.y, wanted.x, height, wanted.width)).room);
            const width = Math.min(wanted.width, room);
            if (width >= minimum) candidates.push(new DOMRect(wanted.x, wanted.y, width, height));
            if (toolsWanted && room - 44 >= minimum && room - 44 < width) {
              candidates.push(new DOMRect(wanted.x, wanted.y, room - 44, height));
            }
          }
          // 窄列里正文独立滚动，关闭键在下方。所有双槽方案均失败后才用单槽。
          const column = new DOMRect(wanted.x, wanted.y, 48, 70);
          if (noticeText) candidates.push(column);
          let fallback: typeof result | undefined;
          for (const request of candidates) {
            if (creation) {
              feedback.style.maxWidth = request.width + "px";
              request.height = actionHeight();
            }
            const notice = fitOverlay(pane, occupied, request);
            if (!notice.box) continue;
            fallback ??= notice;
            if (toolsWanted) {
              const obstacles = [...occupied, notice.box];
              const tools = fitOverlay(pane, obstacles, toolsWanted);
              const slot = tools.box ?? singleTool(obstacles, toolsWanted);
              if (!slot) continue;
              toolsSlot = slot;
            }
            result = notice;
            break;
          }
          if (!result.box && fallback && controls) {
            if (!conflicts.items.includes("card-tools")) report("card-tools", result);
            if (toolsSlot && controls.matches(":focus-within")) feedback.dataset.compact = "waiting";
            else {
              result = fallback;
              toolsSlot = undefined;
            }
          }
          if (result.box) {
            feedback.style.maxWidth = result.box.width + "px";
            if (noticeText) {
              if (result.box.width === column.width) feedback.dataset.compact = "column";
              else if (result.box.height === 44 || result.box.width < 100) feedback.dataset.compact = "row";
            }
          }
        }
      }
    }
    if (result.box) {
      const slot = result.box;
      feedback.style.left = slot.left + "px";
      feedback.style.top = slot.top + "px";
      feedback.style.bottom = "auto";
      feedback.style.transform = "none";
      feedback.style.maxHeight = slot.height + "px";
      if (scrollTop) {
        const current = feedback.dataset.compact === "column" ? noticeText! : feedback;
        current.scrollTop = atEnd ? current.scrollHeight : scrollTop;
      }
    } else {
      const waiting = feedback.dataset.compact === "waiting";
      // 创建面板的首个按钮是查回。隐藏前只把仍在面板内的焦点交给同一请求的顶栏入口。
      const retry = creation && !waiting && feedback.querySelector("button");
      if (retry && !retry.disabled && feedback.contains(document.activeElement) &&
          !document.querySelector("dialog:modal, #project-navigation[aria-modal=true]")) {
        const create = root.querySelector<HTMLButtonElement>("header.topbar .new-project:enabled");
        if (create?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !create.closest("[inert]")) {
          create.focus({ preventScroll: true });
        }
      }
      clearFeedback(feedback);
      if (noticeText || creation) feedback.dataset.compact = waiting ? "waiting" : "unavailable";
    }
  }
  if (controls && toolsWanted) {
    controls.hidden = !toolsSlot;
    if (toolsSlot) {
      if (toolsSlot.width <= 46) controls.dataset.compact = toolsSlot.width === 44 ? "inset" : "true";
      controls.style.maxWidth = toolsSlot.width + "px";
      controls.style.left = toolsSlot.left + "px";
      controls.style.top = toolsSlot.top + "px";
      if (priorWidth === controls.clientWidth) {
        if (priorLeft && controls.scrollLeft !== priorLeft) controls.scrollLeft = priorLeft;
      } else {
        const focused = controls.querySelector<HTMLElement>("button:focus");
        if (focused) revealCardTool(controls, focused);
      }
      occupied.push(toolsSlot);
    }
  }
  if (feedback?.dataset.compact !== "unavailable") add(feedback, occupied);
  if (zoomCell) {
    occupied.splice(zoomIndex, 1);
    placeZoom();
  }
  const menu = root.querySelector<HTMLElement>(".canvas-menu");
  const trigger = root.querySelector(".actions-bar button[aria-haspopup=menu][aria-expanded=true]");
  if (menu && trigger) {
    const button = trigger.getBoundingClientRect();
    const height = menu.scrollHeight + 2, width = menu.getBoundingClientRect().width;
    const wanted = new DOMRect(button.left, button.top - height - 5, width, height);
    let result = fitOverlay(bounds, occupied, wanted);
    if (!result.box && result.room >= 46) {
      wanted.height = result.room;
      result = fitOverlay(bounds, occupied, wanted);
    }
    if (!result.box) {
      report("menu", result);
      wanted.height = 46;
      result = fitOverlay(bounds, fixed, wanted);
    }
    const slot = result.box;
    if (slot) {
      menu.style.left = slot.left + "px";
      menu.style.top = slot.top + "px";
      menu.style.maxHeight = slot.height + "px";
      occupied.push(slot);
    } else menu.dispatchEvent(new Event("fw-menu-unavailable"));
  }
  reportOverlays(canvas, frame, slide);
  return frame;
}
