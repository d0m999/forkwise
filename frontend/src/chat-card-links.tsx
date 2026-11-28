import { useState } from "react";
import type { CardChip, CardSource } from "../../backend/src/agent-chat/card-context";

export type OpenChatCard = (reference: string, mode: "body" | "canvas") => Promise<void>;

export function ChatCardLinks({ attached, sources, onOpen }: { attached?: CardChip[]; sources?: CardSource[]; onOpen: OpenChatCard }) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const rows = sources ?? attached ?? [];
  if (!rows.length) return null;
  async function open(reference: string, mode: "body" | "canvas") {
    setError("");
    try { await onOpen(reference, mode); } catch (failure) { setError((failure as Error).message); }
  }
  return <section className="chat-card-links" aria-label={sources ? "引用来源" : "本次附加"}>
    <strong>{sources ? "引用来源" : "本次附加"}</strong>
    {(sources && !expanded ? rows.slice(0, 2) : rows).map(row => {
      const source = sources?.find(item => item.reference === row.reference);
      return <div key={row.reference}>
        <button type="button" onClick={() => void open(row.reference, "body")}>{row.title || "未命名卡片"}</button>
        <button type="button" aria-label={`定位${row.title || "未命名卡片"}`} onClick={() => void open(row.reference, "canvas")}>定位</button>
        {source && <small>{(source.versions ?? [source]).map(item => (item.part === "title" ? "标题版本 " : "正文版本 ") + item.version).join(" · ")}</small>}
      </div>;
    })}
    {sources && rows.length > 2 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起" : `展开其余 ${rows.length - 2} 项`}
    </button>}
    {error && <span role="alert">{error}</span>}
  </section>;
}
