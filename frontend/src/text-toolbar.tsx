import { useResearchText } from './research-language';
import { useWorkspacePortal } from "./workspace-portal";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useViewport } from "@xyflow/react";
function toolbarGap() {
  return Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--text-tool-anchor-gap"),
  ) || 0;
}
export function TextToolbar({
  anchor,
  children,
  preserveSelection = false,
}: {
  anchor: RefObject<HTMLElement | null>;
  children: ReactNode;
  preserveSelection?: boolean;
}) {
  const ui = useResearchText();
  const portal = useWorkspacePortal();
  const element = useRef<HTMLDivElement>(null),
    viewport = useViewport();
  const [position, setPosition] = useState(() => {
    const gap = toolbarGap();
    return { left: gap, top: gap, maxWidth: innerWidth - 2 * gap, maxHeight: innerHeight, above: false };
  });
  useLayoutEffect(() => {
    const surface = anchor.current?.closest(".canvas");
    const tools = surface?.querySelectorAll(".canvas-quick-tools, .canvas-tool-dock, .canvas-zoom-tools");
    function measure() {
      const a = anchor.current?.getBoundingClientRect(),
        t = element.current?.getBoundingClientRect(),
        controls = element.current?.firstElementChild,
        canvas = surface?.getBoundingClientRect();
      if (!a || !t || !canvas || !controls) return;
      const gap = toolbarGap(),
        left = Math.max(gap, canvas.left + gap),
        right = Math.min(innerWidth - gap, canvas.right - gap),
        top = Math.max(gap, canvas.top + gap),
        bottom = Math.min(innerHeight - gap, canvas.bottom - gap);
      const clamp = (value: number, low: number, high: number) =>
        Math.max(low, Math.min(value, Math.max(low, high)));
      const x = clamp(a.left, left, right - t.width);
      let limit = bottom;
      for (const tool of tools ?? []) {
        const box = tool.getBoundingClientRect();
        if (box.left < x + t.width && box.right > x) limit = Math.min(limit, box.top - gap);
      }
      // 用完整内容高度选择上下方，避免滚动后的可见高度反复改变定位。
      // 文字位置可含小数，混用取整的 clientHeight 会让浮栏高度逐帧来回变化。
      const border = t.height - controls.getBoundingClientRect().height;
      const above = Math.min(a.top - gap, limit) - top;
      const below = limit - Math.max(a.bottom + gap, top);
      const row = controls.firstElementChild?.getBoundingClientRect().height ?? 0;
      // 滚动距离按整像素计算，底行也要能完整滚进可见范围。
      const maxHeight = Math.max(row, Math.floor(Math.max(above, below) - border));
      const height = Math.min(controls.scrollHeight, maxHeight) + border;
      const y = above >= height ? top + above - height : clamp(a.bottom + gap, top, limit - height);
      const palette = element.current
        ?.querySelector(".text-color-panel")
        ?.getBoundingClientRect();
      const next = {
        left: x,
        top: y,
        maxWidth: right - left,
        maxHeight,
        above:
          !!palette &&
          y + height + palette.height > limit &&
          y - palette.height >= top,
      };
      setPosition((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    }
    measure();
    const observer = new ResizeObserver(measure);
    if (anchor.current) observer.observe(anchor.current);
    if (element.current) observer.observe(element.current);
    for (const tool of tools ?? []) observer.observe(tool);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [anchor, children, viewport.x, viewport.y, viewport.zoom]);
  return createPortal(
    <div
      ref={element}
      className="text-actions nodrag nopan nowheel"
      role="toolbar"
      aria-label={ui("独立文字样式")}
      data-popup-side={position.above ? "top" : "bottom"}
      style={{
        left: position.left,
        top: position.top,
        maxWidth: position.maxWidth,
      }}
      onMouseDown={(event) => {
        if (preserveSelection && !(event.target instanceof HTMLInputElement))
          event.preventDefault();
      }}
    >
      <div className="text-action-controls" style={{ maxHeight: position.maxHeight }}>{children}</div>
    </div>,
    portal,
  );
}
