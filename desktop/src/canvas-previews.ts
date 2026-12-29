import type { BodyView, CardIndex } from "./commands";
import type { Draft } from "./recovery";
import { errorCode, type SaveQueue } from "./save-queue";
import { imageIds, type Preview, type PreviewItem } from "./preview-slice";
import { fitPreview, type StaticPreview } from "./static-preview";

export interface CardView {
  confirmedTitle: string | undefined;
  card: CardIndex;
  status: PreviewItem["status"] | "failed";
  body?: HTMLElement;
  pending?: Preview;
  draft?: { generation: number; preview: Preview };
}

export class CanvasPreviews {
  readonly views = new Map<string, CardView>();
  // 保存回执和可见卡面有各自的生命周期。后续编辑和离屏不会取消已确认版本的写入。
  private prepared = new WeakMap<Draft, { view: CardView; preview: Preview } | null>();
  private readonly writes = new Map<string, object>();
  private readonly visible = new Set<string>();
  private readonly tasks = new Map<string, object>();
  private readonly queued = new Set<string>();
  private readonly resize = new ResizeObserver(entries => {
    for (const { target } of entries) fitPreview(target as HTMLElement);
  });
  private readonly observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const id = (target as HTMLElement).dataset.card!;
      if (isIntersecting && target.isConnected && !target.closest(".block-idle")) {
        this.visible.add(id);
        this.schedule(id);
      } else this.leave(id);
    }
  });
  private timer = 0;
  private loading = Promise.resolve();

  constructor(private queue: SaveQueue, private renderer: StaticPreview, private redraw: () => void,
    private extract: (data: BodyView) => Preview) {}

  get tags() { return this.queue.scene.tags; }
  title(view: CardView, { w, h }: { w: number; h: number }, measure: (text: string) => number) {
    const { card } = view;
    const tags = card.cardTags?.tagIds.length ? 26 : 0;
    // 移卡回执在途时，目录可能已增高，原生框还停在上一帧。只记曾经放得下的确认稿。
    const required = w === card.item.pose.width
      ? card.item.heightPolicy?.necessaryHeight ?? card.item.pose.height : measure(card.title) + tags;
    if (required <= h) view.confirmedTitle = card.title;
    const draft = this.queue.protectedTitleDraft(card.id, card.item.id);
    if (draft) {
      const height = draft.width === w && draft.height !== undefined ? draft.height : measure(draft.state);
      if (height + tags <= h) return draft.state;
    }
    if (required <= h) return card.title;
    const previous = view.confirmedTitle;
    return previous && measure(previous) + tags <= h ? previous : "";
  }

  observe(element: HTMLElement, enabled: boolean) {
    if (enabled) this.observer.observe(element);
    else {
      this.observer.unobserve(element);
      this.leave(element.dataset.card!);
    }
  }

  private leave(id: string) {
    this.visible.delete(id);
    this.queued.delete(id);
    this.tasks.delete(id);
    const view = this.views.get("body:" + id);
    if (view?.body) {
      this.resize.unobserve(view.body);
      delete view.body;
      view.status = "waiting";
      this.redraw();
    }
  }

  update(cards: CardIndex[], settled?: Draft, confirmedBody?: string) {
    const active = new Set(cards.map(card => card.body.id));
    for (const [doc, view] of this.views) if (!active.has(doc)) {
      this.leave(view.card.id);
      this.writes.delete(view.card.id);
      this.views.delete(doc);
    }
    for (const card of cards) {
      const { id, body } = card;
      const old = this.views.get(body.id);
      const draft = this.queue.protectedBody(id);
      const local = draft && draft !== settled;
      const status = card.appearance?.showPreview === false ? "off" : card.empty && !local ? "empty" : "waiting";
      if (old?.card.body.versionId !== body.versionId || status === "off" || card.empty) this.writes.delete(id);
      let pending: Preview | undefined;
      if (confirmedBody === id && settled?.kind === "body" && settled.card === id && status === "waiting" && !card.empty) {
        const match = this.prepared.get(settled);
        this.prepared.delete(settled);
        if (match && match.view === old) {
          pending = match.preview;
          void this.savePreview(card, pending);
        }
      }
      const confirmedTitle = old?.confirmedTitle !== undefined && old.card.id === id && old.card.item.id === card.item.id
        ? old.confirmedTitle : undefined;
      const retain = old && old.card.appearance?.showPreview === card.appearance?.showPreview &&
        (old.card.body.versionId === body.versionId && (!old.draft || local) || local && old.draft);
      if (retain) {
        old.confirmedTitle = confirmedTitle;
        old.card = card;
        continue;
      }
      this.tasks.delete(id);
      this.queued.delete(id);
      if (old?.body) this.resize.unobserve(old.body);
      const view: CardView = { card, status, confirmedTitle };
      if (pending && !local) view.pending = pending;
      this.views.set(body.id, view);
      this.schedule(id);
    }
  }

  private async savePreview(card: CardIndex, preview: Preview) {
    const { id } = card;
    const task = {};
    this.writes.set(id, task);
    try {
      // 空批只领取当前缓存代次。保存不读取离屏正文、缩略图或片段，也不触发渲染。
      const { epoch } = await window.forkwise.readResearch({ type: "previews", ...this.queue.scope, ids: [] });
      if (this.writes.get(id) !== task) return;
      await window.forkwise.applyCommand({ type: "preview.put", ...this.queue.scope, id,
        version: card.body.versionId, epoch, preview });
    } catch (error) {
      const code = errorCode(error);
      if (this.writes.get(id) === task && (code === "DENIED" || code === "ACTIVATION_CHANGED")) {
        this.dispose();
        this.queue.report({ status: "denied", error: code });
      }
      // 缓存失败不改变正文保存结果，可见时仍可按当前版本补建。
    } finally {
      if (this.writes.get(id) === task) {
        this.writes.delete(id);
        const view = this.views.get(card.body.id);
        if (view?.pending === preview && !this.tasks.has(id)) delete view.pending;
      }
    }
  }

  forgetSettled(cards: CardIndex[]) {
    if ([...this.views.values()].some(view => view.draft && !this.queue.protectedBody(view.card.id))) {
      this.update(cards);
      this.redraw();
    }
  }

  draft(id: string, generation: number, preview: Preview) {
    const view = this.views.get("body:" + id);
    if (!view || view.status === "off") return;
    const draft = this.queue.protectedBody(id);
    if (draft?.generation === generation && this.prepared.get(draft) !== null) {
      this.prepared.set(draft, { view, preview });
    }
    view.draft = { generation, preview };
    this.queued.delete(id);
    this.tasks.delete(id);
    if (!this.visible.has(id)) return;
    const task = {};
    this.tasks.set(id, task);
    void this.show(view, task, preview, {}).catch(() => this.failed(view, task));
  }

  private schedule(id: string) {
    const view = this.views.get("body:" + id);
    if (!this.visible.has(id) || !view || this.tasks.has(id) || view.status === "off") return;
    if (view.draft) return this.draft(id, view.draft.generation, view.draft.preview);
    if (view.status === "empty") return;
    this.queued.add(id);
    if (!this.timer) this.timer = window.setTimeout(() => {
      this.timer = 0;
      const ids = [...this.queued];
      this.queued.clear();
      for (let at = 0; at < ids.length; at += 100) void this.batch(ids.slice(at, at + 100));
    }, 32);
  }

  private async batch(ids: string[]) {
    const task = {};
    const selected = ids.filter(id => !this.tasks.has(id) && this.visible.has(id));
    if (!selected.length) return;
    for (const id of selected) this.tasks.set(id, task);
    try {
      const { epoch, items } = await window.forkwise.readResearch({ type: "previews", ...this.queue.scope, ids: selected });
      for (const item of items) {
        const { id, version } = item;
        const view = this.views.get("body:" + id);
        if (!view || this.tasks.get(id) !== task || view.card.body.versionId !== version) continue;
        // 撤销可能在批读前清空正文。空态和关闭预览都无需补建片段。
        if (item.status === "empty" || item.status === "off") {
          this.tasks.delete(id);
          view.status = item.status;
          this.redraw();
          continue;
        }
        const job = async () => {
          const current = () => this.tasks.get(id) === task;
          if (!current()) return;
          const target = { ...this.queue.scope, id, version, epoch };
          const thumbnails = item.thumbnails;
          let preview = item.preview ?? view.pending;
          if (!preview) {
            const data = await window.forkwise.readResearch({ type: "preview.body", ...target });
            if (!current() || data.version !== version) return;
            preview = this.extract(data);
            await window.forkwise.applyCommand({ type: "preview.put", ...target, preview });
          }
          if (!current()) return;
          delete view.pending;
          await this.show(view, task, preview, thumbnails);
          let changed = false;
          for (const asset of imageIds(preview.snapshot)) {
            if (!current() || thumbnails[asset]) continue;
            try {
              thumbnails[asset] = await window.forkwise.applyCommand({ type: "preview.thumbnail", ...target, asset });
              changed = true;
            } catch (error) {
              if (["DENIED", "PREVIEW_EXPIRED", "ACTIVATION_CHANGED"].includes(errorCode(error))) throw error;
            }
          }
          if (changed && current()) await this.show(view, task, preview, thumbnails);
        };
        // 缺失时只借一份临时文档，逐张让出事件循环。命中不受排队中的补建阻塞。
        if (item.preview) void job().catch(error => this.failed(view, task, error));
        else this.loading = this.loading.then(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
          .then(job).catch(error => this.failed(view, task, error));
      }
    } catch (error) {
      for (const id of selected) this.failed(this.views.get("body:" + id), task, error);
    }
  }

  private async show(view: CardView, task: object, preview: Preview, thumbnails: Record<string, string>) {
    const body = await this.renderer.render(preview, thumbnails);
    if (this.tasks.get(view.card.id) !== task) return;
    if (view.body) this.resize.unobserve(view.body);
    view.status = "ready";
    view.body = body;
    this.resize.observe(body);
    this.redraw();
  }

  private failed(view: CardView | undefined, task: object, error?: unknown) {
    if (!view || this.tasks.get(view.card.id) !== task) return;
    const code = errorCode(error);
    if (code === "DENIED" || code === "ACTIVATION_CHANGED") {
      this.dispose();
      this.queue.report({ status: "denied", error: code });
      return;
    }
    if (view.body) this.resize.unobserve(view.body);
    delete view.body;
    view.status = "failed";
    this.redraw();
  }

  reset(retry: boolean) {
    this.prepared = new WeakMap();
    this.writes.clear();
    this.tasks.clear();
    this.queued.clear();
    for (const view of this.views.values()) {
      // 清理前的输入可能还在等合并刷新。迟到的提取仍可显示草稿，但不得重新领取代次写回。
      const draft = this.queue.protectedBody(view.card.id);
      if (draft) this.prepared.set(draft, null);
      delete view.pending;
      if (retry) this.schedule(view.card.id);
    }
  }

  dispose() {
    clearTimeout(this.timer);
    this.resize.disconnect();
    this.observer.disconnect();
    this.prepared = new WeakMap();
    this.writes.clear();
    this.tasks.clear();
    this.queued.clear();
    this.visible.clear();
    this.views.clear();
    this.renderer.dispose();
  }
}
