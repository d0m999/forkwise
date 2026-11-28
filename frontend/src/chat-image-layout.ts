import type { ImageLayout } from "../../backend/src/agent-chat/image-context";

// CSS wrapping, font fallback and browser zoom have already been resolved here.
// Send only anonymous geometry to the local workbench, never DOM text or pixels.
export function chatImageLayout(revision: number, marked: ReadonlySet<string> = new Set()): ImageLayout | undefined {
  const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return;
  const origin = viewport.getBoundingClientRect();
  const transform = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
  const lines: NonNullable<ImageLayout["lines"]> = [];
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
      if (marked.has(id)) {
        const spans = element.matches("span") ? [element] : [...element.children];
        for (const [run,span] of spans.entries()) {
          const node = span.firstChild;
          if (!(node instanceof Text)) continue;
          const range = document.createRange();
          const fontOwner = element.closest<HTMLElement>('.canvas-text') ?? span;
          const fontSize = parseFloat(getComputedStyle(fontOwner).fontSize);
          let start = 0;
          let previous: DOMRect | undefined;
          let from = 0;
          function finish(end:number) {
            if (!previous || !id || !node) return;
            range.setStart(node,from);
            range.setEnd(node,end);
            const r = range.getBoundingClientRect();
            if (r.width && r.height) lines.push({id,run,start:from,end,fontSize,
              x:(r.left-origin.left)/transform.a,y:(r.top-origin.top)/transform.d,width:r.width/transform.a,height:r.height/transform.d});
          }
          for (const char of node.data) {
            range.setStart(node,start);
            range.setEnd(node,start+char.length);
            const r = range.getBoundingClientRect();
            const spacing = char === "\n" || char === "\t";
            if (previous && (r.top !== previous.top || spacing)) { finish(start); from = start; }
            if (spacing) { previous = undefined; from = start+1; }
            else previous = r;
            start += char.length;
          }
          finish(start);
        }
      }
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
  return { revision, bounds, ...(lines.length ? {lines} : {}) };
}
