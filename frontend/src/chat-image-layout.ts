import type { ImageLayout } from "../../backend/src/agent-chat/image-context";

// CSS wrapping, font fallback and browser zoom have already been resolved here.
// Send only anonymous geometry to the local workbench, never DOM text or pixels.
export function chatImageLayout(revision: number): ImageLayout | undefined {
  const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return;
  const origin = viewport.getBoundingClientRect();
  const transform = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
  const bounds: ImageLayout["bounds"] = [];
  for (const element of viewport.querySelectorAll<HTMLElement>(
    ".connector-label[data-connector-id], .canvas-text-content, .react-flow__node-canvasShape [role=img] > span",
  )) {
    const connector = element.dataset.connectorId;
    const id =
      connector ??
      element.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    if (!id) continue;
    let rect = element.getBoundingClientRect();
    if (!connector) {
      const range = document.createRange();
      range.selectNodeContents(element);
      rect = range.getBoundingClientRect();
      const shape = element.closest<HTMLElement>(
        ".react-flow__node-canvasShape [role=img]",
      );
      if (shape) {
        const clip = shape.getBoundingClientRect();
        const x = Math.max(clip.left, rect.left),
          y = Math.max(clip.top, rect.top);
        rect = new DOMRect(
          x,
          y,
          Math.max(0, Math.min(clip.right, rect.right) - x),
          Math.max(0, Math.min(clip.bottom, rect.bottom) - y),
        );
      }
    }
    if (rect.width && rect.height)
      bounds.push({
        kind: connector ? "label" : "item",
        id,
        x: (rect.left - origin.left) / transform.a,
        y: (rect.top - origin.top) / transform.d,
        width: rect.width / transform.a,
        height: rect.height / transform.d,
      });
  }
  return { revision, bounds };
}
