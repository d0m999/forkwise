// 宿主、顶栏与工具占位在工作台排版结束后统一读取。浮层只能消费本轮结果，不搬动工具。
export interface Projection {
  bounds: DOMRect;
  fixed: DOMRect[];
  occupied: DOMRect[];
  dock: DOMRect | undefined;
  header?: DOMRect;
  card?: DOMRect;
}
export const projections = new WeakMap<HTMLElement, Projection>();

const within = (x: number, start: number, end: number) => Math.max(start, Math.min(end, x));
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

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

export function projectCanvas(canvas: HTMLElement, available: number, dock: HTMLElement | null | undefined,
  arrangeZoom: (canvas: HTMLElement, frame: Projection) => {item: string; missingWidth: number; missingHeight: number} | undefined) {
  const root = canvas.closest("main")!;
  const bounds = canvas.getBoundingClientRect();
  bounds.width = available;
  const fixed: DOMRect[] = [], occupied: DOMRect[] = [];
  function add(element: Element | null | undefined, list = fixed) {
    const rect = element?.getBoundingClientRect();
    if (rect?.width && rect.height && overlaps(rect, bounds)) list.push(rect);
    return rect;
  }
  for (const el of root.querySelectorAll(".topbar > *, .topbar nav, .actions-bar, .connector-style-panel, .service, .focus-exit, #project-navigation, .welcome h1, .welcome button, .placement")) add(el);
  add(canvas.querySelector("affine-edgeless-zoom-toolbar-widget"));
  const frame: Projection = { bounds, fixed, occupied, dock: add(dock) };
  const header = root.querySelector(".topbar[data-compact-topbar=true]")?.getBoundingClientRect();
  if (header?.height) frame.header = header;
  projections.set(canvas, frame);
  occupied.push(...fixed);
  const controls = root.querySelector<HTMLElement>(".card-tools, .title-anchor");
  const feedback = root.querySelector<HTMLElement>(".feedback");
  const conflicts: { items: string[]; missingWidth: number; missingHeight: number } = { items: [], missingWidth: 0, missingHeight: 0 };
  function report(item: string, gap: { missingWidth: number; missingHeight: number }) {
    conflicts.items.push(item);
    conflicts.missingWidth = Math.max(conflicts.missingWidth, gap.missingWidth);
    conflicts.missingHeight = Math.max(conflicts.missingHeight, gap.missingHeight);
  }
  const cards: DOMRect[] = [];
  let selected: DOMRect | undefined;
  if (controls || feedback) {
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
        for (const line of text.getClientRects()) if (overlaps(bounds, line)) occupied.push(line);
      }
      for (const node of card.querySelectorAll(".card-tags, .card-attachments")) add(node, occupied);
    }
    for (const host of canvas.querySelectorAll("edgeless-selected-rect, edgeless-auto-complete")) {
      for (const node of (host.shadowRoot ?? host).querySelectorAll(".handle, .edgeless-auto-complete-arrow")) add(node, occupied);
    }
  }
  const zoom = arrangeZoom(canvas, frame);
  if (zoom) report(zoom.item, zoom);
  const pane = new DOMRect(bounds.left + 4, bounds.top + 4, bounds.width - 8, bounds.height - 8);
  if (controls) {
    const edit = controls.querySelector("textarea");
    controls.hidden = !selected && !edit;
    if (selected && frame.card) {
      const { card } = frame;
      const whole = fitOverlay(bounds, frame.header ? [...fixed, frame.header] : fixed, card);
      if (!whole.box) report("card", whole);
      if (edit) {
        controls.style.removeProperty("max-width");
        controls.style.width = Math.min(Math.max(96, selected.width), pane.width) + "px";
        const room = fitOverlay(pane, fixed, new DOMRect(selected.left, selected.top, controls.offsetWidth, 50));
        edit.style.maxHeight = Math.max(50, Math.min(bounds.height * .6, room.room)) + "px";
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
        result = fitOverlay(pane, [...blocked, selected], wanted);
      }
      if (!edit) controls.style.maxWidth = wanted.width + "px";
      if (!result.box) report("card-tools", result);
      const slot = result.box;
      controls.hidden = !slot;
      if (slot) {
        controls.style.left = slot.left + "px";
        controls.style.top = slot.top + "px";
        occupied.push(slot);
      }
    }
  }
  if (feedback && (cards.length || controls)) {
    const width = feedback.offsetWidth, height = Math.min(pane.height, feedback.scrollHeight + 2);
    const wanted = new DOMRect(bounds.left + (available - width) / 2,
      (frame.dock?.top ?? bounds.bottom) - height - 6, width, height);
    let result = fitOverlay(pane, [...occupied, ...cards], wanted);
    if (!result.box) result = fitOverlay(pane, occupied, wanted);
    if (!result.box) {
      wanted.height = Math.min(46, height);
      result = fitOverlay(pane, occupied, wanted);
    }
    if (result.box) {
      const slot = result.box;
      feedback.style.left = slot.left + "px";
      feedback.style.top = slot.top + "px";
      feedback.style.bottom = "auto";
      feedback.style.transform = "none";
      feedback.style.maxHeight = slot.height + "px";
    } else report("feedback", result);
  } else if (feedback?.style.top) {
    for (const key of ["left", "top", "bottom", "transform", "max-height"]) feedback.style.removeProperty(key);
  }
  add(feedback, occupied);
  if (conflicts.items.length) canvas.dataset.overlayConflict = JSON.stringify(conflicts);
  else delete canvas.dataset.overlayConflict;
  return frame;
}
