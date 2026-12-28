import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, GripVertical, Plus, Tag as TagIcon, Trash2, X } from "lucide-react";
import { TAG_COLORS } from "../../backend/src/mapping/tag-contracts";
import type { Tag } from "../../backend/src/mapping/contracts";
import type { CardIndex, Operation, Research } from "./commands";
import { Modal, restoreModalFocus, type Translate } from "./preferences";

export function TagEditor({ card, scene, t, save, locked, undo, prepare }: {
  card: CardIndex; scene: Research; t: Translate; save(op: Operation): Promise<void>; locked: boolean; undo(action: string): void; prepare(): Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Tag>();
  const [removal, setRemoval] = useState<Extract<Operation, { type: "tag.delete" }>>();
  const [drag, setDrag] = useState("");
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLButtonElement>(null);
  const deleting = useRef("");
  const revision = scene.project.revision;
  const affected = removal ? Object.keys(removal.expected.cardTags).length : 0;
  const last = scene.history.undo.at(-1);
  const ids = card.cardTags?.tagIds ?? [];
  const tags = scene.tags.filter(tag => !tag.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const selected = ids.map(id => tags.find(tag => tag.id === id)!);
  const existing = tags.find(tag => tag.name.toLowerCase() === name.trim().toLowerCase());
  const expected = card.cardTags?.versionId ?? null;
  useLayoutEffect(() => {
    const root = section.current;
    if (removal) deleting.current = removal.payload.id;
    const trigger = deleting.current && root?.querySelector<HTMLButtonElement>("[data-delete=" + CSS.escape(deleting.current) + "]");
    restoreModalFocus(root, busy || locked ? null : removal ? cancel.current :
      trigger || (deleting.current && restore.current) || field.current);
    if (!removal) deleting.current = "";
  });
  const submit = async (op: Operation) => {
    if (busy || locked) return;
    setBusy(true);
    try { await save(op); }
    finally { setBusy(false); setRemoval(undefined); setEditing(undefined); setName(""); }
  };
  const assign = (tagIds: string[]) => submit({ type: "card.tags", revision, expected, payload: { id: card.id, tagIds } });
  const move = (id: string, index: number) => {
    if (!id || ids.indexOf(id) === index) return;
    const next = ids.filter(value => value !== id);
    next.splice(index, 0, id);
    void assign(next);
  };
  const chip = (tag: Tag) => <span className="tag-pill" style={{ backgroundColor: tag.color }} title={tag.name}>{tag.name}</span>;
  const close = () => { setOpen(false); setRemoval(undefined); setEditing(undefined); setName(""); };
  const title = t("管理标签", "Manage tags");
  return <>
    <button className="tag-trigger" aria-label={title} title={title} onClick={async () => { if (await prepare()) setOpen(true); }}>
      <TagIcon />{ids.length > 0 && ids.length}
    </button>
    {open && <Modal title={title} t={t} close={close}>
      <section className="tag-editor" tabIndex={-1} ref={section} aria-busy={busy}>
        {!removal && last?.type === "tag.delete" && <div role="status">{t("已删除标签", "Tag deleted")}
          <button ref={restore} disabled={busy || locked} onClick={() => undo(last.id)}>{t("撤销", "Undo")}</button></div>}
        {removal ? <>
          <h3>{t("删除标签", "Delete tag")} · {tags.find(tag => tag.id === removal.payload.id)?.name}</h3>
          <p>{t("将从本项目的 " + affected + " 张卡片中移除此标签。可通过项目撤销恢复。",
            "This will remove the tag from " + affected + (affected === 1 ? " card" : " cards") + " in this project. You can undo this deletion.")}</p>
          <button autoFocus ref={cancel} disabled={busy} onClick={() => setRemoval(undefined)}>{t("取消", "Cancel")}</button>
          <button className="primary" disabled={busy || locked} onClick={() => void submit(removal)}>{t("确认删除", "Confirm deletion")}</button>
        </> : <fieldset disabled={busy || locked}>
          {selected.length > 0 && <h3>{t("本卡标签", "Tags on this card")}</h3>}
          {selected.map((tag, i) => <div key={tag.id} className="tag-line" draggable onDragStart={event => {
            setDrag(tag.id);
            event.dataTransfer.setData("text/plain", tag.name);
          }} onDragEnd={() => setDrag("")} onDragOver={event => { if (drag) event.preventDefault(); }}
            onDrop={event => { event.preventDefault(); move(drag, i); }}>
            <GripVertical />{chip(tag)}
            <button disabled={!i} aria-label={t("前移", "Move earlier")} onClick={() => move(tag.id, i - 1)}><ChevronLeft /></button>
            <button disabled={i === ids.length - 1} aria-label={t("后移", "Move later")} onClick={() => move(tag.id, i + 1)}><ChevronRight /></button>
            <button aria-label={t("从本卡移除", "Remove from card")} onClick={() => void assign(ids.filter(x => x !== tag.id))}><X /></button>
          </div>)}
          <h3>{editing ? t("修改项目标签", "Edit project tag") : t("项目标签", "Project tags")}</h3>
          <form className="tag-line" onSubmit={event => {
            event.preventDefault();
            if (!name.trim()) return;
            if (editing) void submit({ type: "tag.update", expected: editing.versionId, payload: { id: editing.id, name: name.trim() } });
            else void submit({ type: "tag.create", revision, expected: { cardTags: expected },
              payload: { id: crypto.randomUUID(), name: name.trim(), cardId: card.id } });
          }}>
            <input ref={field} maxLength={240} value={name} placeholder={t("标签名称", "Tag name")} aria-label={t("标签名称", "Tag name")}
              onChange={event => setName(event.currentTarget.value)} />
            <button className="primary" disabled={!name.trim() || (editing ? (!!existing && existing.id !== editing.id) || name.trim() === editing.name : !!existing && ids.includes(existing.id))}>
              {editing ? t("保存", "Save") : existing ? t("添加", "Add") : t("创建并添加", "Create and add")}
            </button>
            {editing && <button type="button" onClick={() => { setEditing(undefined); setName(""); }}>{t("取消", "Cancel")}</button>}
          </form>
          {editing && <>
            {existing && existing.id !== editing.id && <p role="alert">{t("这个名称已使用", "This name is in use")}</p>}
            <div className="tag-colors">{TAG_COLORS.map(color => <button key={color} aria-label={t("改色", "Change color") + " " + color}
              aria-pressed={editing.color === color} disabled={editing.color === color} onClick={() => void submit({
                type: "tag.update", expected: editing.versionId, payload: { id: editing.id, color },
              })}><i style={{ backgroundColor: color }} /></button>)}</div>
          </>}
          {tags.map(tag => <div key={tag.id} className="tag-line">
            {chip(tag)}
            {!ids.includes(tag.id) && <button aria-label={t("添加到本卡", "Add to card")} onClick={() => void assign([...ids, tag.id])}><Plus /></button>}
            <button onClick={() => { setEditing(tag); setName(tag.name); field.current?.focus(); }}>{t("编辑", "Edit")}</button>
            <button data-delete={tag.id} aria-label={t("删除标签", "Delete tag") + " " + tag.name} onClick={() => setRemoval({
              type: "tag.delete", revision, payload: { id: tag.id }, expected: { tag: tag.versionId,
                cardTags: Object.fromEntries(scene.cards.filter(c => c.cardTags?.tagIds.includes(tag.id)).map(c => [c.id, c.cardTags!.versionId])) },
            })}><Trash2 /></button>
          </div>)}
        </fieldset>}
      </section>
    </Modal>}
  </>;
}
