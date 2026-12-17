import { useTooltips } from './workspace-appearance';
import { parseCardReference } from '../../backend/src/mapping/card-reference';
import type { CanvasChip, CanvasTarget } from "../../backend/src/mapping/canvas-context";
import type { PdfSource } from "../../backend/src/agent-chat/pdf-context";
import { openCardAttachment } from "./card-attachments";
import { WorkspaceLanguage } from "./workspace-language";
import { useContext, useEffect, useState } from "react";
import type { CardChip, CardSource, ImageSource, RecordedQuestionPart } from "../../backend/src/agent-chat/card-context";

export type OpenChatCard = (reference: string, mode: "body" | "canvas", inline?: true, stillCurrent?: () => boolean) => Promise<void>;
export type NavigateChatSource = (action: string, visit: (stillCurrent: () => boolean) => Promise<void | false>) => Promise<void>;

export function ChatQuestion({ parts, onOpen, navigate }: { parts: RecordedQuestionPart[]; onOpen: OpenChatCard; navigate: NavigateChatSource }) {
  const [error, setError] = useState("");
  const tooltips = useTooltips();
  const english = useContext(WorkspaceLanguage) === "en";
  const locate = english ? "Locate on canvas" : "在画布中定位";
  return <>
    <p data-chat-search-part>{parts.map((part, index) => {
      if (typeof part === "string") return part;
      const title = part.title || (english ? "Untitled card" : "未命名卡片");
      const body = `inline:${index}:${part.reference}`;
      const canvas = `inline-canvas:${index}:${part.reference}`;
      const open = (action: string, mode: "body" | "canvas") => {
        setError("");
        void navigate(action, stillCurrent => onOpen(part.reference, mode, true, stillCurrent))
          .catch(failure => setError((failure as Error).message));
      };
      return <span className="chat-question-reference" key={index}>
        <button className="agent-chat-inline-card" data-source-action={body} type="button"
          onClick={() => open(body, "body")}>{title}</button>
        <button className="chat-question-locate" type="button" aria-label={locate + (english ? ": " : "：") + title}
          title={tooltips ? locate : undefined} data-source-action={canvas} onClick={() => open(canvas, "canvas")}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="10" cy="10" r="6"/><circle cx="10" cy="10" r="2"/><path d="M10 1v4m0 10v4M1 10h4m10 0h4"/>
          </svg>
        </button>
      </span>;
    })}</p>
    {error && <span role="alert">{error}</span>}
  </>;
}

export function ChatCardLinks({ conversationId, imageSources, onImage, attached, sources, pdfSources, attachedObjects, selectionSources, projectId, onOpen, navigate, restoreExpanded }: { conversationId:string; imageSources:ImageSource[] | undefined; onImage(source:ImageSource, stillCurrent:()=>boolean):Promise<void | false>; attachedObjects:CanvasChip[] | undefined; selectionSources:(CanvasTarget & {version:string})[] | undefined; pdfSources: PdfSource[] | undefined; projectId:string | undefined; attached?: CardChip[]; sources?: CardSource[]; onOpen: OpenChatCard;
  navigate:NavigateChatSource; restoreExpanded:boolean }) {
  const tooltips = useTooltips();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [foreignBody,setForeignBody] = useState<{title:string;text:string}>();
  useEffect(() => { if (restoreExpanded) setExpanded(true); }, [restoreExpanded]);
  const showAll = expanded || restoreExpanded;
  const rows: (CardChip | ImageSource | PdfSource[] | (CanvasChip & {version?:string}))[] = [...(sources ?? attached ?? []),...(attachedObjects ?? []), ...(imageSources ?? []),
    ...(selectionSources ?? []).map(row=>({...row,title:'普通连线标签'}))];
  for (const pdf of pdfSources ?? []) {
    const group = rows.find(row=>Array.isArray(row) && row[0]?.projectId === pdf.projectId && row[0]?.assetId === pdf.assetId && row[0].version === pdf.version);
    if (Array.isArray(group)) group.push(pdf);
    else rows.push([pdf]);
  }
  if (!rows.length) return null;
  const isSource = !!(sources || imageSources?.length || pdfSources?.length || selectionSources?.length);
  async function open(reference: string, mode: "body" | "canvas", action:string) {
    setError("");
    try {
      const source = parseCardReference(reference);
      if (projectId && source.projectId !== projectId) {
        const readHandoffCard = async (part: 'title' | 'body', stillCurrent = () => true) => {
          const query = new URLSearchParams({projectId,sourceProjectId:source.projectId,part});
          const response = await fetch('/api/agent-chat/conversations/'+conversationId+'/handoff/cards/'+encodeURIComponent(source.cardId)+'?'+query);
          const result = await response.json();
          if (!stillCurrent()) return;
          if (!response.ok) throw new Error(result.message ?? '无法读取原项目卡片。');
          return result;
        };
        if (mode === 'canvas') await navigate(action,async stillCurrent => {
          if (!(await readHandoffCard('title',stillCurrent))) return false;
          await onOpen(reference,mode,undefined,stillCurrent);
        });
        else {
          const result = await readHandoffCard('body');
          setForeignBody({title:result.title,text:result.text ?? ''});
        }
      } else await navigate(action,stillCurrent=>onOpen(reference,mode,undefined,stillCurrent));
    } catch (failure) { setError((failure as Error).message); }
  }
  return <section className="chat-card-links" aria-label={isSource ? "引用来源" : "本次附加"}>
    <strong>{isSource ? "引用来源" : "本次附加"}</strong>
    {(isSource && !showAll ? rows.slice(0, 2) : rows).map(row => {
      if (Array.isArray(row)) {
        const pdf = row[0]!;
        const identity = (pdf.projectId ?? projectId)+':'+pdf.assetId+':'+pdf.version;
        return <div key={identity}><span data-chat-search-part>{pdf.name}</span>
          {row.map(source=><button key={source.page+'-'+source.offset+'-'+source.length} type="button"
            aria-label={`打开 ${source.name} 第 ${source.page} 页`} onClick={() => {
              if (!projectId) return;
              setError('');
              void openCardAttachment({origin:location.origin,projectId:source.projectId ?? projectId,
                ...(source.projectId && source.projectId !== projectId ? {handoff:{conversationId,projectId}} : {}),assetId:source.assetId,page:source.page,version:source.version,
                opened:window.open('','_blank')}).then(result=>{ if (!result.ok) setError(result.message); });
            }}>第 {source.page} 页 · 字符 {source.offset+1}–{source.offset+source.length}</button>)}
          <small>原件版本 {pdf.version}</small><details data-chat-expansion={`pdf:${identity}`}><summary>原件身份</summary><code>{pdf.assetId}</code></details></div>;
      }
      if ('itemId' in row) {
        const action = 'image:' + row.itemId;
        return <div key={action}>
        <button type="button" data-source-action={action} data-chat-search-part aria-label={'定位'+row.title} onClick={()=>{
          setError('');
          void navigate(action,stillCurrent=>onImage(row,stillCurrent)).catch(failure=>setError((failure as Error).message));
        }}>{row.title}</button>
        <small>图片版本 {row.version}</small>
        </div>;
      }
      if ('kind' in row) return <div key={row.kind+':'+row.id}><span data-chat-search-part>{row.title}</span>
        {row.version && <small>连线版本 {row.version}</small>}</div>;
      const source = sources?.find(item => item.reference === row.reference);
      const bodyAction = 'body:' + row.reference, canvasAction = 'canvas:' + row.reference;
      return <div key={row.reference}>
        <button type="button" data-source-action={bodyAction} data-chat-search-part title={tooltips ? '打开正文' : undefined} onClick={() => void open(row.reference, "body", bodyAction)}>{row.title || "未命名卡片"}</button>
        <button type="button" data-source-action={canvasAction} aria-label={`定位${row.title || "未命名卡片"}`} onClick={() => void open(row.reference, "canvas", canvasAction)}>定位</button>
        {source && <small>{(source.versions ?? [source]).map(item => (item.part === "title" ? "标题版本 " : "正文版本 ") + item.version).join(" · ")}</small>}
        {source?.blockId && source.start !== undefined && <small>段落 {source.blockId} · 字符 {source.start + 1}–{source.end}</small>}
      </div>;
    })}
    {isSource && rows.length > 2 && <button type="button" data-chat-expansion="sources" aria-expanded={showAll} onClick={() => setExpanded(!showAll)}>
      {showAll ? "收起" : `展开其余 ${rows.length - 2} 项`}
    </button>}
    {foreignBody && <div><strong>{foreignBody.title}</strong><p>{foreignBody.text}</p><button type="button" onClick={()=>setForeignBody(undefined)}>关闭原卡片</button></div>}
    {error && <span role="alert">{error}</span>}
  </section>;
}
