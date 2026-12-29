// 文字工具的外沿和内部按钮共用同一命中区，允许在格内移动后抬手。
const control = "button:not(.text-item > button),.text-item,a,[role=button],[role=tab],[role=menuitem],.affine-menu-button,.quick-tool-more-button,edgeless-tool-icon-button";

// 触控隐式捕获后，抬手事件的 target 仍可能是按下时的按钮。逐层查询当前实际命中，
// 在 click 进入 React、Lit 和画布之前统一决定是否允许本次激活。
function controlAt(x: number, y: number) {
  let node = document.elementFromPoint(x, y);
  while (node?.shadowRoot) {
    const inner = node.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === node) break;
    node = inner;
  }
  while (node) {
    const hit = node.closest(control);
    if (hit) return hit;
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return undefined;
}

export function guardPress(signal: AbortSignal) {
  const options = { capture: true, signal };
  let press: { id: number; target: Element | undefined; cancelled: boolean } | undefined;
  window.addEventListener("pointerdown", event => {
    if (event.isPrimary && event.button === 0) {
      const target = event.composedPath().find((e): e is Element => e instanceof Element && e.matches(control));
      press = { id: event.pointerId, target, cancelled: false };
    }
  }, options);
  window.addEventListener("pointercancel", event => {
    if (press?.id === event.pointerId) press.cancelled = true;
  }, options);
  window.addEventListener("pointerup", event => {
    if (press?.id !== event.pointerId || event.button !== 0) return;
    press.cancelled ||= press.target !== controlAt(event.clientX, event.clientY);
  }, options);
  window.addEventListener("click", event => {
    if (!event.detail || !press) return;
    const { cancelled } = press;
    press = undefined;
    if (cancelled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, options);
}
