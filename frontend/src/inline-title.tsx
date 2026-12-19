import { useResearchText } from './research-language';
import { useLayoutEffect, useRef } from "react";
import { useReactFlow } from "@xyflow/react";

interface InlineTitleInterface {
  compact: boolean;
  value: string;
  blocked: boolean;
  onChange: (value: string) => void;
  onFinish: (restoreFocus: boolean) => void;
  onComposition: (value: boolean) => void;
}

// Each mounted editor is one title round. Keep its native defaultValue fixed:
// changing textarea's default on every keystroke adds invisible native undo
// steps. The draft coordinator still owns input, saving and remote readback.
export function InlineTitle({
  compact,
  value,
  blocked,
  onChange,
  onFinish,
  onComposition,
}: InlineTitleInterface) {
  const ui = useResearchText();
  const element = useRef<HTMLTextAreaElement>(null);
  const initial = useRef(value);
  const flow = useReactFlow();
  useLayoutEffect(() => {
    const title = element.current;
    const pane = title?.closest(".react-flow")?.getBoundingClientRect();
    if (!compact || !title || !pane) return;
    // 只在进入编辑时平移视口，保留落点和缩放。长标题在输入框内滚动。
    const viewport = flow.getViewport();
    const box = title.getBoundingClientRect();
    title.style.maxWidth = `${(pane.width - 8) / viewport.zoom}px`;
    // 进出专注只调整输入框，给退出按钮、底部署名和保存状态留出空间，不再平移视口。
    const inset = title.closest(".workspace")!.querySelector<HTMLElement>(".topbar")!.offsetHeight;
    title.style.translate = `0 calc((var(--workspace-topbar-height) - ${inset}px + var(--title-top-gap, 0px)) / ${viewport.zoom})`;
    title.style.maxHeight = `calc((100dvh - var(--workspace-topbar-height) - var(--title-top-gap, 0px) - 30px) / ${viewport.zoom})`;
    const x = Math.max(pane.left + 4, Math.min(box.left, pane.right - 4 - box.width));
    const y = pane.top + inset + 4;
    void flow.setViewport({ ...viewport, x: viewport.x + x - box.left, y: viewport.y + y - box.top });
    return () => {
      title.style.maxWidth = "";
      title.style.maxHeight = "";
      title.style.translate = "";
    };
  }, [compact, flow]);
  useLayoutEffect(() => {
    if (element.current) {
      if (element.current.value !== value) element.current.value = value;
      element.current.style.height = "0px";
      const border =
        element.current.offsetHeight - element.current.clientHeight;
      element.current.style.height = `${element.current.scrollHeight + border}px`;
    }
  }, [value, compact]);
  return (
    <textarea
      ref={element}
      className="card-title nodrag nowheel"
      aria-label={ui("卡片标题")}
      rows={1}
      autoFocus
      readOnly={blocked}
      defaultValue={initial.current}
      onChange={(event) => onChange(event.target.value)}
      onCompositionStart={() => onComposition(true)}
      onCompositionEnd={() => onComposition(false)}
      onBlur={() => onFinish(false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (
          (event.key === "Enter" && !event.shiftKey) ||
          event.key === "Escape"
        ) {
          event.preventDefault();
          onFinish(true);
        }
      }}
    />
  );
}
