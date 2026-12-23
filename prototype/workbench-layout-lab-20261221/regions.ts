// Use the existing dock ResizeObserver. All shared coordinates are canvas-local,
// except for the offsets consumed by fixed hints inside the transformed dock.
export function measureRegions(workspace: HTMLElement, canvas: HTMLElement, dock: HTMLElement, quick: Element, feedback: HTMLElement) {
  const bounds = canvas.getBoundingClientRect();
  const topbar = workspace.querySelector('.topbar')!.getBoundingClientRect();
  const divider = workspace.querySelector('.chat-divider')?.getBoundingClientRect();
  const style = canvas.querySelector('.creation-tools.connector-style-panel')?.getBoundingClientRect();
  const stack = dock.parentElement!.getBoundingClientRect();
  const row = quick.getBoundingClientRect();
  const gap = 6;
  const top = topbar.bottom - bounds.top + gap;
  const right = Math.max(0, bounds.right - (divider?.left ?? bounds.right)) + gap;
  const navWidth = Math.min(340, (bounds.width - right - 2 * gap) * 0.54);
  const hintBottom = row.top - gap - feedback.offsetHeight;
  const geometry = {
    gap, top, right,
    'nav-width': navWidth,
    'style-bottom': top + (style?.height ?? 0) + gap,
    'quick-top': row.top - bounds.top,
    'quick-height': row.height,
    'hint-bottom': bounds.bottom - hintBottom,
    'stack-left': bounds.left + gap - stack.left,
    'stack-bottom': stack.bottom - hintBottom,
  };
  for (const [name, value] of Object.entries(geometry)) {
    workspace.style.setProperty('--lab-' + name, value + 'px');
  }
}
