import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Block } from "../../backend/src/mapping/contracts";
import type { SearchRange } from "../../backend/src/mapping/search-contracts";
import { decodeBytes, editorPage } from "./blocks";
import type { SearchResponse } from "./commands";
import type { Translate } from "./preferences";
import { errorCode, type SaveQueue } from "./save-queue";

export type Match = SearchResponse["results"][number];
export function marked(text: string, ranges: SearchRange[], offset = 0, current?: SearchRange) {
  const nodes: ReactNode[] = [];
  let at = 0;
  for (const hit of ranges) {
    if (hit.end <= offset || hit.start >= offset + text.length) continue;
    const a = Math.max(0, hit.start - offset), b = hit.end - offset;
    nodes.push(text.slice(at, a), <mark key={a} data-current={hit === current}>{text.slice(a, b)}</mark>);
    at = b;
  }
  nodes.push(text.slice(at));
  return nodes;
}

type Context = { q: SaveQueue; t: Translate };

export function SearchImage({ q, id, t }: Context & { id: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void window.forkwise.readResearch({ ...q.scope, type: "asset", id }).then(asset => {
        if (live) setSrc("data:" + asset.mime + ";base64," + asset.base64);
      }, error => {
        if (live) setSrc("failed");
        if (errorCode(error) === "DENIED") q.report({ status: "denied", error: "DENIED" });
      });
    });
    observer.observe(box.current!);
    return () => { live = false; observer.disconnect(); };
  }, [id, q, attempt]);
  return <span className="search-image" ref={box}>{src === "failed" ?
    <button onClick={event => {
      event.stopPropagation();
      // 当前预览的行可能已滚出视口。焦点留在重试图片所在位置，让它继续可见并加载。
      event.currentTarget.closest<HTMLElement>(".search-row,.search-body")?.focus({ preventScroll: true });
      setSrc("");
      setAttempt(n => n + 1);
    }}>
      {t("图片加载失败 · 重试", "Image failed · Retry")}</button> :
    src && <img src={src} alt={t("正文图片", "Body image")} onError={() => setSrc("failed")} />}</span>;
}

export function SearchPreview({ q, t, row, index, scroll }: Context & {
  row: Match; index: number; scroll: { top?: number };
}) {
  const [blocks, setBlocks] = useState<Block[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const body = useRef<HTMLElement>(null);
  const position = useRef<{ top: number; width: number; height: number } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void window.forkwise.readResearch({ ...q.scope, type: "body", id: row.cardId }).then(data => {
      if (!live) return;
      if (data.version !== row.bodyVersion) throw new Error("STALE_READ");
      setBlocks(editorPage(decodeBytes(data.state), data.blocks).blocks);
    }).catch(error => {
      if (live) setFailed(true);
      if (errorCode(error) === "DENIED") q.report({ status: "denied", error: "DENIED" });
    });
    return () => { live = false; };
  }, [row.cardId, row.bodyVersion, attempt, q]);
  useLayoutEffect(() => {
    const node = body.current;
    if (!blocks || !node) return;
    const locate = () => {
      if (!node.clientHeight) { position.current = undefined; return; }
      const hit = node.querySelector("mark[data-current=true]");
      node.scrollTop = scroll.top ?? (hit ? node.scrollTop + hit.getBoundingClientRect().top -
        node.getBoundingClientRect().top - node.clientHeight / 2 : 0);
      position.current = { top: node.scrollTop, width: node.clientWidth, height: node.clientHeight };
    };
    locate();
    const visible = new ResizeObserver(locate);
    visible.observe(node);
    return () => visible.disconnect();
  }, [blocks, index, scroll]);
  const current = row.bodyHits[index];
  const hits = new Map<number, SearchRange[]>();
  for (const hit of row.bodyHits) {
    if (!hits.has(hit.segment)) hits.set(hit.segment, []);
    hits.get(hit.segment)!.push(hit);
  }
  let segment = 0;
  const content = (text: string) => marked(text, hits.get(segment++) ?? [], 0, current);
  return <article className="search-body" tabIndex={0} ref={body} onScroll={event => {
    const node = event.currentTarget;
    // 收起筛选框时浏览器会先把越界的 scrollTop 夹回 0，再发尺寸通知。
    // 只保留同一版布局上用户改变的阅读位置，布局变动交给 ResizeObserver 重新定位。
    const prior = position.current;
    if (prior && prior.width === node.clientWidth && prior.height === node.clientHeight && prior.top !== node.scrollTop) {
      prior.top = scroll.top = node.scrollTop;
    }
  }}>
    <h2>{marked(row.title || t("未命名卡片", "Untitled card"), row.titleHits)}</h2>
    {failed ? <button onClick={() => { body.current?.focus({ preventScroll: true }); setAttempt(n => n + 1); }}>{t("预览失败 · 重试", "Preview failed · Retry")}</button> :
      !blocks ? "…" : blocks.map(block => {
        if (block.type === "table" && Array.isArray(block.rows)) return <table key={block.id}><tbody>
          {block.rows.map((cells: { text: string }[], r: number) => <tr key={r}>{cells.map((cell: { text: string }, c: number) =>
            <td key={c}>{content(cell.text)}</td>)}</tr>)}
        </tbody></table>;
        if (block.type === "image") return <figure key={block.id}>
          <SearchImage q={q} t={t} id={String(block.assetId)} />
          {typeof block.caption === "string" && <figcaption>{content(block.caption)}</figcaption>}
        </figure>;
        if (block.type === "divider") return <hr key={block.id}/>;
        if (typeof block.text !== "string") return null;
        const Tag = block.type === "code" ? "pre" : /^h[1-6]$/.test(block.type) ? "h3" : "p";
        return <Tag key={block.id} style={{ paddingLeft: block.parentId ? 20 : 0 }}>
          {block.type === "listItem" && "• "}{content(block.text)}
        </Tag>;
      })}
  </article>;
}

// 原生编辑区通过 CSS Highlight 标记 DOM Range，不改写富文本、选区或 Yjs 文档。
export function WritingMatches({ row, index, paper, t, move, close }: {
  row: Match; index: number; paper: React.RefObject<HTMLDivElement | null>; t: Translate;
  move(index: number): void; close(): void;
}) {
  useLayoutEffect(() => {
    const viewport = paper.current!;
    let frame = 0;
    let positioned = false;
    const expanded = new Set<HTMLElement>();
    const captions = new Map<HTMLTextAreaElement, HTMLElement>();
    const update = () => {
      const other = new Highlight(), current = new Highlight();
      for (const [i, hit] of row.bodyHits.entries()) {
        const block = viewport.querySelector<HTMLElement>('[data-block-id="' + CSS.escape(hit.blockId) + '"]');
        const target = hit.row === undefined ? block : block?.querySelectorAll("tr[data-row-id]")[hit.row]
          ?.querySelectorAll("td[data-column-id]")[hit.column!];
        if (!target) continue;
        if (i === index) {
          // 展开仅对这次阅读生效。退出或切换命中后，仍由上游按原有折叠值控制。
          for (let parent = target.parentElement; parent && parent !== viewport; parent = parent.parentElement) {
            if (!parent.matches(".affine-block-children-container[id^=list-children-]")) continue;
            parent.classList.add("search-expanded");
            const list = parent.closest("affine-list");
            if (list?.model.props.type === "toggle") parent.classList.add("search-toggle-expanded");
            expanded.add(parent);
          }
        }
        const caption = target.querySelector<HTMLTextAreaElement>("textarea.block-caption-editor");
        let range: Range | null | undefined;
        if (caption && caption.closest("[data-block-id]") === block) {
          // textarea 内部不是 DOM 文本节点。查找期间使用同位置的只读文字层，保持焦点及原件。
          let layer = captions.get(caption);
          if (!layer?.isConnected) {
            layer = document.createElement("div");
            layer.className = "search-caption";
            layer.textContent = caption.value;
            caption.after(layer);
            captions.set(caption, layer);
          }
          if (layer.firstChild && hit.end <= layer.textContent.length) {
            range = document.createRange();
            range.setStart(layer.firstChild, hit.start);
            range.setEnd(layer.firstChild, hit.end);
          }
        } else {
          const editor = target.querySelector("rich-text")?.inlineEditor;
          range = editor?.toDomRange({ index: hit.start, length: hit.end - hit.start });
        }
        if (range) (i === index ? current : other).add(range);
        if (!positioned && i === index && target) {
          if (range && range.getClientRects().length) {
            const box = range.getBoundingClientRect();
            viewport.scrollTop += box.top - viewport.getBoundingClientRect().top - viewport.clientHeight / 2;
            positioned = true;
          } else target.scrollIntoView({ block: "center" });
        }
      }
      CSS.highlights.set("forkwise-hits", other);
      CSS.highlights.set("forkwise-current", current);
    };
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    });
    observer.observe(viewport, { childList: true, subtree: true });
    frame = requestAnimationFrame(update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const parent of expanded) parent.classList.remove("search-expanded", "search-toggle-expanded");
      for (const layer of captions.values()) layer.remove();
      CSS.highlights.delete("forkwise-hits");
      CSS.highlights.delete("forkwise-current");
    };
  }, [paper, index, row]);
  return <header className="writing-find">
    <button disabled={!index} onClick={() => move(index - 1)}>{t("上一处", "Previous")}</button>
    {index + 1} / {row.bodyHits.length}
    <button disabled={index + 1 >= row.bodyHits.length} onClick={() => move(index + 1)}>{t("下一处", "Next")}</button>
    <button onClick={close}>{t("关闭查找", "Close find")}</button>
  </header>;
}
