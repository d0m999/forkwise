import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Search, X } from "lucide-react";
import type { SearchConditions, SearchStateView } from "../../backend/src/mapping/search-contracts";
import type { Tag } from "../../backend/src/mapping/contracts";
import type { Research, SearchResponse } from "./commands";
import type { Translate } from "./preferences";
import { errorCode, type SaveQueue } from "./save-queue";
import { marked, SearchImage, SearchPreview, type Match } from "./search-preview";
import { type SearchEdit, SearchSession } from "./search-session";

const sessions = new WeakMap<SaveQueue, SearchSession>();
type Overlay = "history" | "tags" | "help";

export function SearchPanel({ q, scene, t, close, closing, open }: {
  q: SaveQueue; scene: Research; t: Translate; close(): void;
  closing: RefObject<(() => Promise<void>) | undefined>; open(row: Match, index: number): void;
}) {
  const [session] = useState(() => {
    if (!sessions.has(q)) sessions.set(q, new SearchSession(q));
    return sessions.get(q)!;
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pane = useRef<"results" | "reader" | undefined>(undefined);
  const [query, setQuery] = useState<SearchConditions>();
  const [state, setState] = useState<SearchStateView>();
  const [response, setResponse] = useState<SearchResponse>();
  const [overlay, setOverlay] = useState<Overlay>();
  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saveError, setSaveError] = useState(!!session.retry);
  const [removed, setRemoved] = useState("");
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const undoTime = useRef({ remaining: 8000 });
  const toastBlur = useRef(0);
  const [limit, setLimit] = useState(session.listLimit);
  const [selected, select] = useState(session.selected);
  const [index, setIndex] = useState(session.index);
  const [attempt, setAttempt] = useState(0);
  const [composing, setComposing] = useState(false);
  const delay = useRef(0);
  const opening = useRef(false);
  const live = useRef(false);
  const restore = useRef(true);
  const rows = response?.results ?? [];
  const current = rows.find(row => row.cardId === selected);
  const tags = scene.tags.filter(tag => !tag.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const name = (id: string) => {
    const tag = scene.tags.find(value => value.id === id);
    return (tag?.name ?? "") + (!tag || tag.deleted ? t("（已删除）", " (deleted)") : "");
  };
  const cards = new Map(scene.cards.map(card => [card.id, card]));
  const untitled = t("未命名卡片", "Untitled card");
  const write = (edit: SearchEdit) => session.write(edit, (saved, confirmed) => {
    setSaveError(!saved || !!session.retry);
    if (saved) {
      setState(saved);
      if (confirmed.type === "search.clear" || confirmed.type === "search.delete") {
        undoTime.current = { remaining: 8000 };
        setRemoved(saved.removed!.id);
      }
      if (confirmed.type === "search.restore") {
        setHover(false);
        setFocused(false);
        setRemoved("");
      }
    }
  });
  const exit = async () => {
    if (opening.current) return;
    opening.current = true;
    if (query && !composing) await write({ type: "search.record", payload: { query, intent: "exit" } });
    if (live.current) close();
  };
  const restoreFocus = () => {
    const root = dialog.current;
    const active = document.activeElement;
    if (!root?.open || !active) return;
    if (active !== document.body && (!root.contains(active) ||
        active.getClientRects().length && !active.matches(":disabled"))) return;
    // 容器查询决定实际可见栏。隐藏结果时交给可滚动正文，返回或收起正文时交还当前行。
    if (pane.current) {
      const row = list.current?.querySelector<HTMLElement>(".search-row[aria-current=true]");
      const body = root.querySelector<HTMLElement>(".search-body");
      if (body?.getClientRects().length && (pane.current === "reader" || !row?.getClientRects().length)) {
        body.focus({ preventScroll: true });
        return;
      }
      if (row?.getClientRects().length) { row.focus(); return; }
    }
    input.current?.focus();
  };
  useLayoutEffect(() => {
    restoreFocus();
    closing.current = exit;
    return () => { closing.current = undefined; };
  });
  useLayoutEffect(() => {
    live.current = true;
    const node = dialog.current!;
    node.showModal();
    const resize = new ResizeObserver(restoreFocus);
    resize.observe(node);
    return () => { live.current = false; cancelAnimationFrame(toastBlur.current); resize.disconnect(); node.close(); };
  }, []);
  const hasQuery = !!query;
  useLayoutEffect(() => {
    // 在输入框首次可编辑时定位，避免下一帧覆盖用户刚选中的文字。
    if (!hasQuery) return;
    const box = input.current;
    if (!box || (document.activeElement !== box && document.activeElement !== dialog.current && dialog.current?.contains(document.activeElement))) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [hasQuery]);
  useEffect(() => {
    if (query) return;
    let active = true;
    void session.load().then(initial => {
      if (!active) return;
      setState(initial);
      setSaveError(!!session.retry);
      setQuery(session.query);
    }, error => {
      if (errorCode(error) === "DENIED") q.report({ status: "denied", error: "DENIED" });
      if (active) { setFailed(true); setPending(false); }
    });
    return () => { active = false; };
  }, [attempt, session, q, query]);
  useEffect(() => {
    if (!query || composing) return;
    let active = true;
    setPending(true);
    setFailed(false);
    const timer = window.setTimeout(async () => {
      delay.current = 0;
      try {
        const result = await window.forkwise.readResearch({ type: "search", ...q.scope, ...query, retry: attempt > 0 });
        if (!active) return;
        if (result.revision !== q.scene.project.revision) throw new Error("STALE_READ");
        const next = result.results.find((row: Match) => row.cardId === session.selected) ?? result.results[0];
        const id = next?.cardId ?? "";
        // 旧结果仍可留在屏幕上。只有新结果到达时才重置相应的阅读位置。
        if (id !== session.selected || query.text !== session.readingText) {
          session.index = 0;
          session.scroll = {};
          session.readingText = query.text;
        }
        if (id !== session.selected) setPreview(false);
        session.index = Math.min(session.index, Math.max(0, (next?.bodyHits.length ?? 0) - 1));
        setIndex(session.index);
        select(session.selected = id);
        setLimit(Math.max(session.listLimit, result.results.findIndex((row: Match) => row.cardId === id) + 10));
        setResponse(result);
      } catch (error) {
        if (errorCode(error) === "DENIED") q.report({ status: "denied", error: "DENIED" });
        if (active) { setFailed(true); setResponse(undefined); }
      } finally { if (active) setPending(false); }
    }, delay.current);
    return () => { active = false; clearTimeout(timer); };
  }, [query, q, scene.project.revision, composing, session, attempt]);
  useEffect(() => {
    if (!query || composing || JSON.stringify(query) === JSON.stringify(state?.current)) return;
    const timer = setTimeout(() => { void write({ type: "search.save", payload: { query } }); }, 250);
    return () => clearTimeout(timer);
  }, [query, composing]);
  useLayoutEffect(() => {
    session.listLimit = limit;
  }, [session, limit]);
  useLayoutEffect(() => {
    if (response && restore.current && list.current) {
      list.current.scrollTop = session.listTop;
      restore.current = false;
    }
  }, [response]);
  useEffect(() => {
    if (!removed || hover || focused) return;
    // 新回执可能先于旧计时器清理到达。暂停只扣本条提示实际显示的时间。
    const clock = undoTime.current;
    const start = performance.now();
    const timer = setTimeout(() => setRemoved(""), clock.remaining);
    return () => { clearTimeout(timer); clock.remaining -= performance.now() - start; };
  }, [removed, hover, focused]);
  const change = (next: SearchConditions, wait = 0) => {
    session.listLimit = 40;
    session.listTop = 0;
    delay.current = wait;
    setPending(true);
    setQuery(session.query = next);
    if (list.current) list.current.scrollTop = 0;
  };
  const toggle = (id: string) => {
    if (!query) return;
    const { tagIds } = query;
    change({ ...query, tagIds: tagIds.includes(id) ? tagIds.filter((value: string) => value !== id) : [...tagIds, id] });
  };
  const choose = (row: Match, show: boolean) => {
    if (pending) return;
    if (row.cardId !== selected) {
      session.scroll = {};
      setIndex(session.index = 0);
      select(session.selected = row.cardId);
    }
    setPreview(show);
  };
  const openResult = async () => {
    // 结果行内的图片重试不改变选择。三个打开入口都接续当前预览的卡片与命中。
    const row = current;
    if (pending || !row || !query || opening.current || composing || response?.revision !== q.scene.project.revision) return;
    opening.current = true;
    try {
      await window.forkwise.readResearch({ type: "body.access", ...q.scope, id: row.cardId, version: row.bodyVersion });
      if (!live.current || query !== session.query) return;
      await write({ type: "search.record", payload: { query, intent: "open" } });
      if (live.current && query === session.query && q.scene.project.revision === response.revision) open(row, index);
    } catch (error) {
      if (errorCode(error) === "DENIED") q.report({ status: "denied", error: "DENIED" });
      setFailed(true);
      setResponse(undefined);
    } finally { opening.current = false; }
  };
  const focusRow = (n: number) => {
    const row = rows[n];
    if (!row || pending) return;
    if (n >= limit - 1) setLimit(limit + 40);
    const origin = document.activeElement;
    choose(row, false);
    requestAnimationFrame(() => {
      if (document.activeElement === origin) list.current?.querySelectorAll<HTMLElement>(".search-row")[n]?.focus();
    });
  };
  const dismiss = () => {
    dialog.current?.querySelector<HTMLButtonElement>('[data-overlay="' + overlay + '"]')?.focus();
    setOverlay(undefined);
  };
  const retry = () => {
    // 在重试按钮被移除前移交焦点。响应到达后不再打断用户的下一次操作。
    input.current?.focus();
    delay.current = 0;
    setPending(true);
    setFailed(false);
    setAttempt(n => n + 1);
  };
  const units = response?.query.units;
  const choices = tags.filter(tag => tag.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <dialog ref={dialog} className="modal search-panel" aria-label={t("搜索卡片", "Search cards")}
    onFocusCapture={event => {
      pane.current = event.target.closest(".search-reader") ? "reader" :
        event.target.closest(".search-results") ? "results" : undefined;
      // 双栏中也记录实际进入的栏，缩到单栏时沿用它。输入框和浮层不切换阅读位置。
      if (pane.current) setPreview(pane.current === "reader");
    }}
    onCancel={event => { event.preventDefault(); if (!composing) { if (overlay) dismiss(); else void exit(); } }}
    onClick={event => {
      if (event.target !== dialog.current) return;
      const r = dialog.current.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) void exit();
    }}
    onPointerDown={event => {
      if (overlay && !(event.target as Element).closest(".search-popup,[data-overlay]")) setOverlay(undefined);
    }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || composing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); setOverlay(undefined); input.current?.focus();
      }
    }}>
    <div className="search-conditions">
      <div className="search"><Search/><input ref={input} maxLength={10000} readOnly={!hasQuery}
        placeholder={t("搜索标题或正文…", "Search titles or body…")} value={query?.text ?? ""}
        onCompositionStart={() => { setComposing(true); setPending(true); }}
        onCompositionEnd={event => { setComposing(false); if (query) change({ ...query, text: event.currentTarget.value }, 200); }}
        onChange={event => { if (query) change({ ...query, text: event.currentTarget.value }, 200); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || composing) return;
          if (event.key === "ArrowDown") { event.preventDefault(); focusRow(rows.findIndex(row => row === current)); }
          if (event.key === "Enter") {
            event.preventDefault();
            if (pending) { if (delay.current) retry(); }
            else void openResult();
          }
        }}/>
        {query?.text && <button onClick={() => change({ ...query, text: "" })}>{t("清除关键词", "Clear text")}</button>}
        <button aria-label={t("关闭", "Close")} onClick={() => void exit()}><X/></button>
      </div>
      {query && <div className="search-tools">
        <span>{t("满足全部标签", "Match all tags")}</span>
        {query.tagIds.map((id: string) => <button key={id} onClick={() => toggle(id)} title={name(id)}>{name(id)} <X/></button>)}
        <button data-overlay="tags" aria-expanded={overlay === "tags"} onClick={() => {
          setFilter(""); setOverlay(overlay === "tags" ? undefined : "tags");
        }}>{t("添加标签", "Add tags")}</button>
        {query.tagIds.length > 0 && <button onClick={() => change({ ...query, tagIds: [] })}>{t("清除标签", "Clear tags")}</button>}
        <button data-overlay="history" aria-expanded={overlay === "history"}
          onClick={() => setOverlay(overlay === "history" ? undefined : "history")}>{t("历史", "History")}</button>
        <span role="status">{pending ? t("正在搜索…", "Searching…") :
          response?.state === "ready" ? rows.length + t(" 张卡片", rows.length === 1 ? " card" : " cards") : ""}</span>
        {!!units?.length && <button data-overlay="help" aria-expanded={overlay === "help"}
          onClick={() => setOverlay(overlay === "help" ? undefined : "help")}>{t("匹配说明", "Match details")}</button>}
        {response?.query.unclosedQuote && <span>{t("可补全右引号", "Missing closing quote")}</span>}
      </div>}
      {saveError && <button onClick={async () => {
        const retry = session.retry;
        if (!retry) return;
        await write(retry);
        if (live.current && session.query === query && session.retry !== retry &&
            query && "query" in retry.payload && retry.payload.query !== query) {
          await write({ type: "search.save", payload: { query } });
        }
      }}>{t("未能保存搜索记录 · 重试", "Save failed · Retry")}</button>}
      {removed && <div className="search-toast" onMouseOver={() => setHover(true)} onMouseLeave={() => setHover(false)}
        onFocus={() => { cancelAnimationFrame(toastBlur.current); setFocused(true); }}
        onBlur={event => {
          // Tab 移交期间焦点暂落在 body。等浏览器完成移交再恢复计时，避免重绘把焦点抢回搜索框。
          const toast = event.currentTarget;
          toastBlur.current = requestAnimationFrame(() => {
            if (toast.isConnected && !toast.contains(document.activeElement)) setFocused(false);
          });
        }}>{t("已删除历史记录", "History deleted")}
        <button onClick={() => void write({ type: "search.restore", payload: { undoId: removed } })}>{t("撤销", "Undo")}</button>
      </div>}
      {overlay && query && <div className="search-popup">
        {overlay === "tags" && <>
          <input autoFocus placeholder={t("查找标签", "Find a tag")} value={filter} onChange={event => setFilter(event.currentTarget.value)}/>
          {choices.map(tag => <button key={tag.id} aria-pressed={query.tagIds.includes(tag.id)}
            onClick={() => toggle(tag.id)}>{query.tagIds.includes(tag.id) ? "✓ " : ""}
            <span className="tag-pill" style={{ backgroundColor: tag.color }} title={tag.name}>{tag.name}</span></button>)}
          {!choices.length && <p>{t("没有匹配的标签", "No matching tags")}</p>}
        </>}
        {overlay === "help" && <><p>{t("同时包含 ", "Includes all ")}{units?.map(unit =>
          unit.text + (unit.phrase ? t("（连续文字）", " (phrase)") : "")).join("、")}</p>
          <p>{t("不区分英文大小写和简繁体", "Ignores case and Chinese script variants")}</p></>}
        {overlay === "history" && <>
          {state?.history.length ? <button onClick={() => void write({ type: "search.clear", payload: { query } })}>
            {t("清空历史", "Clear history")}</button> : <p>{t("暂无搜索历史", "No search history")}</p>}
          {state?.history.map(item => <div key={item.id} className="search-history">
            <button onClick={() => { change(item.query); dismiss(); }}>{[item.query.text, ...item.query.tagIds.map(name)].filter(Boolean).join(" · ")}</button>
            <button aria-label={t("删除这条记录", "Delete entry")} onClick={() =>
              void write({ type: "search.delete", payload: { query, id: item.id } })}><X/></button>
          </div>)}
        </>}
        <button onClick={dismiss}>{t("完成", "Done")}</button>
      </div>}
    </div>
    {failed && <button role="alert" onClick={retry}>{t("搜索失败 · 重试", "Search failed · Retry")}</button>}
    {query && response?.state === "invalid_tags" ? <p role="alert">
      {t("条件中有已删除的标签。", "Some tags have been deleted.")}
      <button onClick={() => change({ ...query, tagIds: query.tagIds.filter((id: string) => !response.invalidTagIds.includes(id)) })}>
        {t("移除失效标签", "Remove deleted tags")}</button></p> :
    !rows.length && !pending && !failed ? <p role="status">{!scene.cards.length ? t("当前项目没有卡片", "No cards in this project") :
      t("没有匹配的卡片", "No matching cards")}</p> : null}
    <div className="search-panes" data-preview={preview} aria-busy={pending}>
      <div className="search-results" ref={list} onScroll={event => {
        const el = event.currentTarget;
        session.listTop = el.scrollTop;
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 180 && limit < rows.length) setLimit(limit + 40);
      }}>
        {rows.slice(0, limit).map((row, i) => {
          const ids = cards.get(row.cardId)?.cardTags?.tagIds ?? [];
          return <div className="search-row" role="button" key={row.cardId} aria-current={row === current}
            aria-disabled={pending} tabIndex={row === current ? 0 : -1} onClick={() => choose(row, true)}
            onKeyDown={event => {
              if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
              if (event.key === "Enter") { event.preventDefault(); void openResult(); }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault(); focusRow(i + (event.key === "ArrowDown" ? 1 : -1));
              }
            }}>
            <div><strong>{marked(row.title || untitled, row.titleHits)}</strong>
              {row.summary && <p>{!!row.offset && "…"}{marked(row.summary, row.bodyHits.filter(h =>
                h.segment === row.bodyHits[0]?.segment), row.offset)}{row.more && "…"}</p>}
              {!row.summary && row.imageCount > 0 && <small>{row.imageCount + t(" 张图片", row.imageCount === 1 ? " image" : " images")}</small>}
              {ids.length > 0 && <ResultTags tags={ids.map(id => tags.find(tag => tag.id === id)!)} />}
            </div>
            {row.firstImage && <SearchImage key={row.firstImage} q={q} t={t} id={row.firstImage}/>}
          </div>;
        })}
        {current && <button className="narrow-only" disabled={pending} onClick={() => setPreview(true)}>{t("查看预览", "Preview")}</button>}
      </div>
      {current && <section className="search-reader">
        <div className="search-tools">
          <button className="narrow-only" onClick={() => setPreview(false)}>{t("返回结果", "Back to results")}</button>
          {!!current.bodyHits.length && <>
            <button disabled={!index} onClick={() => { delete session.scroll.top; setIndex(session.index = index - 1); }}>{t("上一处", "Previous")}</button>
            {index + 1} / {current.bodyHits.length}
            <button disabled={index + 1 >= current.bodyHits.length} onClick={() => {
              delete session.scroll.top; setIndex(session.index = index + 1);
            }}>{t("下一处", "Next")}</button>
          </>}
        </div>
        <SearchPreview key={current.cardId + ":" + current.bodyVersion} q={q} t={t}
          row={current} index={index} scroll={session.scroll}/>
        <button className="primary" disabled={pending} onClick={() => void openResult()}>{t("在画布中打开", "Open on canvas")}</button>
      </section>}
    </div>
  </dialog>;
}

function ResultTags({ tags }: { tags: Tag[] }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current!;
    const pills = [...el.querySelectorAll<HTMLElement>(".tag-pill")];
    const more = el.querySelector<HTMLElement>(".tag-more")!;
    const fit = () => {
      if (!el.clientWidth) return;
      for (const pill of pills) pill.hidden = false;
      more.hidden = true;
      for (let n = pills.length; n > 0 && el.scrollWidth > el.clientWidth; n--) {
        pills[n - 1]!.hidden = true;
        more.textContent = "+" + (pills.length - n + 1);
        more.hidden = false;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tags]);
  return <div ref={list} className="result-tags">
    {tags.map(tag => <span className="tag-pill" key={tag.id} style={{ backgroundColor: tag.color }} title={tag.name}>{tag.name}</span>)}
    <span className="tag-more" hidden />
  </div>;
}
