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
    // 顶部留 4px，底部给保存状态和署名留 26px。
    title.style.maxHeight = `${(pane.height - 4 - 26) / viewport.zoom}px`;
    const x = Math.max(pane.left + 4, Math.min(box.left, pane.right - 4 - box.width));
    const y = pane.top + 4;
    void flow.setViewport({ ...viewport, x: viewport.x + x - box.left, y: viewport.y + y - box.top });
    return () => {
      title.style.maxWidth = "";
      title.style.maxHeight = "";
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
      aria-label="卡片标题"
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
