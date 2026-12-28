import { Maximize2, Minimize2, PinOff } from "lucide-react";
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NativeChatPromptEditor } from "@/components/native-chat/composer/editor/NativeChatPromptEditor";
import type { NativeChatComposerInput } from "@/components/native-chat/composer/editor/native-chat-composer-input";
import { useImeEnterGestureOwnership } from "@/lib/text-input/ime/ime-composition-keyboard-event";
import type { CardIndex } from "./commands";

type LocalCard = Pick<CardIndex, "id" | "title">;
export interface DraftActions { include(card: LocalCard, pin: boolean): boolean }

export function Draft({ english, full, toggle, ref, cards, open }: {
  english: boolean; full: boolean; toggle(): void; ref: Ref<DraftActions>; cards: LocalCard[]; open(id: string): void;
}) {
  const input = useRef<NativeChatComposerInput>(null);
  const ime = useImeEnterGestureOwnership();
  const [pins, setPins] = useState<LocalCard[]>([]);
  const pinned = pins.map(pin => ({ pin, current: cards.find(c => c.id === pin.id) }));
  const deleted = pinned.filter(item => !item.current).length;
  // Draft 随研究切换重建。固定项只指向当前草稿的卡片，不发消息，也不把卡片正文复制到输入框。
  useImperativeHandle(ref, () => ({
    include({ id, title }, pin) {
      if (pin) {
        setPins(items => items.some(c => c.id === id) ? items : [...items, { id, title }]);
        return true;
      }
      const field = input.current;
      if (!field?.applyTextEdit || ime.isComposing()) return false;
      const from = field.selectionStart, text = "〔" + title + "〕";
      const end = from + text.length;
      return field.applyTextEdit({ changes: [{ from, to: from, text }], selection: { start: end, end } });
    },
  }));
  return <TooltipProvider delayDuration={0}>
    <div className="draft-heading">
      <strong>Codex</strong><span>{english ? "Local draft" : "本地草稿"}</span>
      <button className="chat-mode" onClick={toggle} aria-label={english ? full ? "Restore chat" : "Expand chat" : full ? "还原对话" : "展开对话"}>
        {full ? <Minimize2 /> : <Maximize2 />}
      </button>
    </div>
    <div className="draft-body">
      {!!pinned.length && <details className="pinned-cards">
        <summary>{english ? `Pinned · ${pinned.length}` : `已固定 ${pinned.length} 项`}
          {!!deleted && (english ? ` · ${deleted} deleted` : ` · ${deleted} 项已删除`)}</summary>
        {pinned.map(({ pin, current }) => <div key={pin.id}>
          <button disabled={!current} onClick={() => open(pin.id)}>{current?.title || pin.title}
            {!current && (english ? " · Deleted" : " · 已删除")}</button>
          <button aria-label={english ? "Unpin" : "取消固定"} onClick={() => setPins(items => items.filter(c => c.id !== pin.id))}><PinOff /></button>
        </div>)}
      </details>}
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
