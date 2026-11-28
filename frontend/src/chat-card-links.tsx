import type { CanvasChip, CanvasTarget } from "../../backend/src/mapping/canvas-context";
import type { PdfSource } from "../../backend/src/agent-chat/pdf-context";
import { openCardAttachment } from "./card-attachments";
import { useState } from "react";
import type { CardChip, CardSource, ImageSource } from "../../backend/src/agent-chat/card-context";

export type OpenChatCard = (reference: string, mode: "body" | "canvas") => Promise<void>;

export function ChatCardLinks({ imageSources, onImage, attached, sources, pdfSources, attachedObjects, selectionSources, projectId, onOpen }: { imageSources:ImageSource[] | undefined; onImage(source:ImageSource):Promise<void>; attachedObjects:CanvasChip[] | undefined; selectionSources:(CanvasTarget & {version:string})[] | undefined; pdfSources: PdfSource[] | undefined; projectId:string | undefined; attached?: CardChip[]; sources?: CardSource[]; onOpen: OpenChatCard }) {
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const rows: (CardChip | ImageSource | PdfSource[] | (CanvasChip & {version?:string}))[] = [...(sources ?? attached ?? []),...(attachedObjects ?? []), ...(imageSources ?? []),
    ...(selectionSources ?? []).map(row=>({...row,title:'普通连线标签'}))];
  for (const pdf of pdfSources ?? []) {
    const group = rows.find(row=>Array.isArray(row) && row[0]?.assetId === pdf.assetId && row[0].version === pdf.version);
    if (Array.isArray(group)) group.push(pdf);
    else rows.push([pdf]);
  }
  if (!rows.length) return null;
  async function open(reference: string, mode: "body" | "canvas") {
    setError("");
    try { await onOpen(reference, mode); } catch (failure) { setError((failure as Error).message); }
  }
  return <section className="chat-card-links" aria-label={sources ? "引用来源" : "本次附加"}>
    <strong>{sources ? "引用来源" : "本次附加"}</strong>
    {(sources && !expanded ? rows.slice(0, 2) : rows).map(row => {
      if (Array.isArray(row)) {
        const pdf = row[0]!;
        return <div key={pdf.assetId}><span>{pdf.name}</span>
          {row.map(source=><button key={source.page+'-'+source.offset+'-'+source.length} type="button"
            aria-label={`打开 ${source.name} 第 ${source.page} 页`} onClick={() => {
              if (!projectId) return;
              setError('');
              void openCardAttachment({origin:location.origin,projectId,assetId:source.assetId,page:source.page,version:source.version,
                opened:window.open('','_blank')}).then(result=>{ if (!result.ok) setError(result.message); });
            }}>第 {source.page} 页 · 字符 {source.offset+1}–{source.offset+source.length}</button>)}
          <small>原件版本 {pdf.version}</small></div>;
      }
      if ('itemId' in row) return <div key={'image:'+row.itemId}>
        <button type="button" aria-label={'定位'+row.title} onClick={()=>{
          setError('');
          void onImage(row).catch(failure=>setError((failure as Error).message));
        }}>{row.title}</button>
        <small>图片版本 {row.version}</small>
      </div>;
      if ('kind' in row) return <div key={row.kind+':'+row.id}><span>{row.title}</span>
        {row.version && <small>连线版本 {row.version}</small>}</div>;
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
