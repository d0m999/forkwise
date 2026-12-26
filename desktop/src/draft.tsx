import { useRef } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NativeChatPromptEditor } from "@/components/native-chat/composer/editor/NativeChatPromptEditor";
import type { NativeChatComposerInput } from "@/components/native-chat/composer/editor/native-chat-composer-input";
import { useImeEnterGestureOwnership } from "@/lib/text-input/ime/ime-composition-keyboard-event";

export function Draft({ english }: { english: boolean }) {
  const input = useRef<NativeChatComposerInput>(null);
  const ime = useImeEnterGestureOwnership();
  return <TooltipProvider delayDuration={0}>
    <div className="draft-heading">
      <strong>Codex</strong><span>{english ? "Local draft" : "本地草稿"}</span>
    </div>
    <div className="draft-body">
      <div className="composer">
        <NativeChatPromptEditor inputRef={input} initialValue="" disabled={false}
          placeholder={english ? "Write a question…" : "写下想讨论的问题…"} onChange={() => {}} onSelect={() => {}}
          isComposing={ime.isComposing} onCompositionStart={() => ime.setComposing(true)}
          onCompositionEnd={() => ime.setComposing(false)} />
        <div className="composer-footer">{english ? "No model connected. Sending is unavailable." : "未连接模型，暂不可发送"}</div>
      </div>
    </div>
  </TooltipProvider>;
}
