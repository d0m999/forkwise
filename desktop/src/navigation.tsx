import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Columns2, Ellipsis, Grid2X2, HardDrive, LayoutGrid, NotebookPen, PanelRight, Pin, Plus, Search, Settings2, X } from "lucide-react";
import type { Project } from "../../backend/src/mapping/contracts";
import logo from "../../assets/brand/forkwise-basic-kit/01-logos/logo-mark.svg";
import { Modal, PreferenceControls, SpaceControls, type Preferences } from "./preferences";
import { useMenu } from "./command-menu";

interface NavigationProps {
  projects: Project[];
  activation: string | undefined;
  resetPreviews(retry: boolean): void;
  active: Project | undefined;
  prefs: Preferences;
  width: number;
  height: number;
  hidden: boolean;
  chatReady: boolean;
  compact: boolean;
  navigationWidth: number;
  main: "canvas" | "page" | "split" | undefined;
  chat: boolean;
  busy: boolean;
  waiting: string | undefined;
  pendingName: string | undefined;
  retryCreation: string;
  creationError: string;
  creationBlocked: boolean;
  error: string;
  select(id: string): Promise<boolean>;
  change(name: string, rename: boolean): Promise<boolean>;
  view(pane: "canvas" | "page" | "split"): void;
  toggleChat(): void;
  search(): void;
}
function shortId(id: string, projects: Project[]) {
  let length = 6;
  while (length < id.length && projects.some(other => other.id !== id && other.id.startsWith(id.slice(0, length)))) length++;
  return id.slice(0, length);
}
export function Navigation(props: NavigationProps) {
  const { projects, active, prefs, width, main, chat, error } = props;
  const { t } = prefs;
  const [panel, setPanel] = useState<"navigation" | "project" | null>(null);
  const [pinned, setPinned] = useState(false);
  const [modal, setModal] = useState<"new" | "rename" | "preferences" | "space" | null>(null);
  const [submitted, setSubmitted] = useState<string>();
  // 点击导航操作时，焦点先离开列表再触发 click。保留最近聚焦的项目名，避免按钮在两者之间移位。
  const [focusedId, setFocusedId] = useState("");
  const focused = projects.find(p => p.id === focusedId);
  const hasLongName = projects.some(p => p.name.length > 24);
  const projectFocus = useRef<HTMLButtonElement | null>(null);
  const projectFocusHandlers = {
    onFocus({ currentTarget: button }: React.FocusEvent<HTMLButtonElement>) {
      projectFocus.current = button;
      if (button.dataset.projectId) setFocusedId(button.dataset.projectId);
    },
    onBlur(event: React.FocusEvent<HTMLButtonElement>) {
      // 已转到别处时放弃回退权，但保留长名占位，避免按下到抬起之间按钮移位。
      if (event.relatedTarget) projectFocus.current = null;
    },
  };
  const brand = useRef<HTMLButtonElement>(null);
  const project = useRef<HTMLButtonElement>(null);
  const projectMenu = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const restoreNewFocus = useRef(false);
  const search = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string>();
  const closeModal = () => { setModal(null); setDraft(undefined); };
  useLayoutEffect(() => {
    if (props.creationBlocked && modal === "new") {
      setSubmitted(undefined);
      closeModal();
    }
  }, [props.creationBlocked, modal]);
  useLayoutEffect(() => {
    if (!restoreNewFocus.current) return;
    restoreNewFocus.current = false;
    // 原生 dialog 先还焦。欢迎页入口随首个研究卸载时才需要回退。
    if (!modal && !props.hidden && document.activeElement === document.body) brand.current?.focus({ preventScroll: true });
  }, [modal]);
  const mobile = width <= 520;
  const visible = props.hidden ? null : panel;
  useMenu(visible === "project" && !modal, project, projectMenu, () => setPanel(null));
  const duplicates = (p: Project) => projects.some(other => other.id !== p.id && other.name === p.name);
  const description = (p: Project) => p.name + (duplicates(p) ? " · " + shortId(p.id, projects) : "");
  const close = (restore: boolean) => {
    returnFocus.current = restore && panel ? (panel === "project" ? project : brand).current : null;
    setPanel(null);
    if (restore && !panel) requestAnimationFrame(() => brand.current?.focus());
  };
  const choose = async (id: string) => {
    if (id !== active?.id && !await props.select(id)) return;
    if (pinned && !mobile && panel === "navigation") return;
    close(true);
  };
  const focusPanel = () => {
    const current = document.activeElement;
    const target = panel === "navigation" ? nav.current : document.querySelector("#project-menu");
    if (current && target?.contains(current) && !current.matches(":disabled")) return;
    if (panel === "navigation") {
      (nav.current?.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
        nav.current?.querySelector<HTMLButtonElement>(".new-project:enabled") ??
        nav.current?.querySelector<HTMLButtonElement>("header button:last-child"))?.focus();
    } else if (panel === "project") {
      (document.querySelector<HTMLButtonElement>("#project-menu button:enabled") ?? project.current)?.focus();
    }
  };
  // 面板卸载并解除背景 inert 后，在画布收到下一次指针进入前归还焦点。
  useLayoutEffect(() => {
    if (visible) focusPanel();
    else if (returnFocus.current) {
      returnFocus.current.focus();
      returnFocus.current = null;
    }
  }, [visible, mobile]);
  useLayoutEffect(() => {
    // 错误提示也会改变列表可见高度。键盘焦点应露出整行，不在指针按压时挪动目标。
    const row = nav.current?.querySelector(".project-list button:focus");
    if (error || row?.matches(":focus-visible")) row?.scrollIntoView({ block: "nearest" });
  }, [focusedId, error, hasLongName, width, props.height]);
  useLayoutEffect(() => {
    // 页签和更多按钮可能随窗口宽度隐藏或卸载。仅在原焦点失效时回退，保留已转入的编辑器或弹窗焦点。
    const button = projectFocus.current;
    if (!button) return;
    const lost = !button.getClientRects().length;
    if (!lost && document.activeElement === button) return;
    projectFocus.current = null;
    if (!lost || props.hidden || (button.hasAttribute("aria-current") && visible !== "navigation")) return;
    if (document.activeElement !== document.body && document.activeElement !== button) return;
    if (panel) focusPanel();
    else {
      const tab = document.querySelector<HTMLButtonElement>('.tabs [aria-selected="true"]');
      (tab?.getClientRects().length ? tab : brand.current)?.focus();
    }
  }, [projects, width, active?.id, props.compact, props.hidden, visible]);
  useLayoutEffect(() => {
    // 局部失权可能移除查回按钮、关闭弹窗或禁用新建。保留仍可用的焦点。
    if (!props.creationBlocked || (document.activeElement !== document.body && !document.activeElement?.matches(":disabled"))) return;
    if (panel) focusPanel();
    else brand.current?.focus();
  }, [props.creationBlocked]);
  useEffect(() => {
    if (visible !== "navigation" || modal) return;
    const cancel = new AbortController();
    const target = nav.current;
    const hide = (event: PointerEvent) => {
      if (target?.contains(event.target as Node) || (event.target as Element)?.closest(".workspace-brand,.project-menu-trigger,.overflow")) return;
      if (panel === "navigation" && pinned && !mobile) return;
      close(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || document.querySelector("dialog:modal")) return;
      // 固定导航不接管正文、标题、对话编辑器及其浮层的键盘操作。
      if (panel === "navigation" && pinned && !mobile && !target?.contains(event.target as Node) &&
          !(event.target instanceof Element && event.target.closest(".topbar"))) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(true); }
      if (event.key === "Tab" && mobile && panel === "navigation") {
        const buttons = [...nav.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        if (!nav.current!.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
          return;
        }
        if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus(); }
        if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus(); }
      }
    };
    document.addEventListener("pointerdown", hide, { capture: true, signal: cancel.signal });
    document.addEventListener("keydown", key, { capture: true, signal: cancel.signal });
    return () => cancel.abort();
  }, [visible, modal, mobile, pinned]);
  useLayoutEffect(() => {
    if (!mobile || visible !== "navigation") return;
    const root = nav.current!.parentElement!;
    const update = (inert: boolean) => {
      for (const region of root.querySelectorAll<HTMLElement>(":scope > :not(#project-navigation):not(dialog)")) region.inert = inert;
    };
    update(true);
    // 保存提示、重试入口可能在模态期间才挂载。
    const observer = new MutationObserver(() => update(true));
    observer.observe(root, { childList: true });
    return () => { observer.disconnect(); update(false); };
  }, [mobile, visible]);

  const openNavigation = () => setPanel(panel === "navigation" ? null : "navigation");
  const create = t("新建研究", "New research");
  const rename = t("重命名研究", "Rename research");
  const pending = modal === "new" ? props.pendingName : undefined;
  const fixed = modal === "new" ? submitted ?? pending : undefined;
  const name = fixed ?? draft ?? (modal === "rename" ? active?.name ?? "" : t("未命名研究", "Untitled research"));
  const waiting = modal === "new" ? props.waiting : undefined;
  const formError = modal === "new" ? props.creationError || error : error;
  const busy = props.busy || submitted !== undefined || !!waiting;
  const names = { canvas: t("画布", "Canvas"), page: t("写字板", "Writing board"), split: t("并排", "Side by side") };
  const navigation = t("项目导航", "Project navigation");
  const viewCount = active && width >= 1250 ? Math.min(2, projects.length) : active ? 1 : 0;
  const tabs = active ? [active, ...projects.filter(p => p.id !== active.id)].slice(0, viewCount) : [];
  return <>
    <header className="topbar" data-floating="" data-compact-topbar={width <= 850} data-compact-navigation={props.compact} hidden={props.hidden}>
      <div className="floating-start island">
        <button className="workspace-brand" id="brand" ref={brand} aria-label={navigation} aria-controls="project-navigation"
          aria-expanded={panel === "navigation"} onClick={openNavigation}><img src={logo} alt="" />
          <span>{t("见岔", "Forkwise")}</span><ChevronDown /></button>
        {active && <div className="tabs" role="tablist" aria-label={t("研究项目", "Research projects")}>
          {tabs.map(p => <button key={p.id} role="tab" title={description(p)} data-project-id={p.id} aria-selected={active.id === p.id}
            {...projectFocusHandlers}
            onKeyDown={e => {
              if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
              const items = [...e.currentTarget.parentElement!.querySelectorAll("button")];
              items[(items.indexOf(e.currentTarget) + 1) % items.length]?.focus();
            }} onClick={() => void choose(p.id)}>
            <span className="project-name">{description(p)}</span></button>)}
        </div>}
        {projects.length > tabs.length && <button className="overflow" aria-label={t("更多项目 ", "More projects ") + (projects.length - tabs.length)}
          {...projectFocusHandlers} onClick={openNavigation}><Ellipsis /></button>}
        <button className="new-project" title={create} aria-label={create} disabled={props.creationBlocked}
          onClick={() => setModal("new")}><Plus /></button>
        {active && <nav aria-label={t("工作区", "Workspace")}>
          {([["canvas", LayoutGrid], ["page", NotebookPen], ["split", Columns2]] as const).map(([view, Icon]) =>
            <button key={view} aria-label={names[view]} title={names[view]} aria-pressed={main === view}
              onClick={() => props.view(view)}><Icon /><span>{names[view]}</span></button>)}
        </nav>}
      </div>
      {active ? <button ref={search} className="floating-center island" aria-label={t("搜索当前项目卡片", "Search cards in this project")}
        onClick={props.search}><Search /><span>{t("搜索卡片", "Search cards")}</span></button>
        : <button className="floating-center island" aria-label={create} disabled={props.creationBlocked} onClick={() => setModal("new")}>
          <Plus /><span>{create}</span></button>}
      <div className="floating-end island">
        <button className="project-menu-trigger" ref={project} aria-label={t("项目菜单", "Project menu")}
          aria-haspopup="menu" aria-expanded={panel === "project"} onClick={() => setPanel(panel === "project" ? null : "project")}>
          <span>{t("项目", "Project")}</span><ChevronDown /></button>
        {active && <button className="codex-toggle" disabled={!props.chatReady} aria-label="Codex" aria-pressed={chat} onClick={props.toggleChat}>
          <PanelRight /><span>Codex</span></button>}
      </div>
    </header>
    {visible === "navigation" && <div ref={nav} id="project-navigation" className="island" role={mobile ? "dialog" : "complementary"}
      aria-label={navigation} aria-modal={mobile || undefined} data-pinned={pinned}
      style={{ width: mobile ? "100%" : props.navigationWidth }}
      onMouseDown={event => {
        if (mobile && !(event.target as Element).closest("button")) event.preventDefault();
      }}>
      <header><h2>{t("研究项目", "Research projects")}</h2>
        {!mobile && <button aria-label={t("保持展开", "Keep open")} aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Pin /></button>}
        <button aria-label={t("关闭", "Close")} onClick={() => close(true)}><X /></button></header>
      <div className="project-list" role="group" aria-label={t("项目列表", "Project list")} onKeyDown={event => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const items = [...event.currentTarget.querySelectorAll("button")];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : i + (event.key === "ArrowDown" ? 1 : -1);
        items[(next + items.length) % items.length]?.focus();
        event.preventDefault();
      }}>
        {projects.map(p => <button key={p.id} data-project-id={p.id} aria-current={active?.id === p.id} title={description(p)}
          {...projectFocusHandlers} onClick={() => void choose(p.id)}>
          <span className="project-name">{p.name}</span>
          {duplicates(p) && <small>{shortId(p.id, projects)}</small>}{p.id === active?.id && <Check />}</button>)}
        {!projects.length && <p>{t("还没有研究项目", "No research projects yet")}</p>}
      </div>
      {hasLongName && <div className="project-detail">
        {focused && focused.name.length > 24 && <div key={focused.id} className="full-name">{description(focused)}</div>}
      </div>}
      {error && <p role="alert">{error}</p>}
      <button className="new-project" disabled={props.creationBlocked} onClick={() => setModal("new")}><Plus />{create}</button>
      <section aria-label={t("工作台", "Workbench")}>
        <button disabled={!props.activation} onClick={() => setModal("space")} title={t("管理空间", "Manage storage")}>
          <HardDrive /><span>{t("管理空间", "Manage storage")}</span></button>
        <button onClick={() => setModal("preferences")} title={t("偏好设置", "Preferences")}>
          <Settings2 /><span>{t("偏好设置", "Preferences")}</span></button>
        <button role="switch" title={t("点阵背景", "Dot grid")} aria-checked={prefs.dots} onClick={() => prefs.setDots(!prefs.dots)}>
          <Grid2X2 /><span>{t("点阵背景", "Dot grid")}</span>{prefs.dots && <Check />}</button>
      </section>
    </div>}
    {visible === "project" && <div className="island" id="project-menu" role="menu" ref={projectMenu} tabIndex={-1} aria-label={t("项目菜单", "Project menu")}>
      {active ? <>
        <h2>{description(active)}</h2>
        <button role="menuitem" onClick={() => setModal("rename")}>{rename}</button>
        <button role="menuitem" onClick={() => {
          // 菜单项会被卸载，先把原生弹窗的返回焦点交给常驻搜索入口。
          search.current?.focus();
          props.search();
          close(false);
        }}>{t("搜索卡片", "Search cards")}</button>
      </> : <button role="menuitem" disabled={props.creationBlocked} onClick={() => setModal("new")}>{create}</button>}
    </div>}
    {modal && !(modal === "new" && props.creationBlocked) && <Modal t={t} title={modal === "space" ? t("管理空间", "Manage storage") : modal === "preferences" ? t("偏好设置", "Preferences") :
      modal === "rename" ? rename : t("创建研究", "Create research")} close={closeModal}>
      {modal === "space" ? <SpaceControls activation={props.activation!} reset={props.resetPreviews} t={t} /> :
        modal === "preferences" ? <PreferenceControls value={prefs} /> :
        <form onSubmit={event => {
          event.preventDefault();
          const value = name.trim();
          if (!value || busy) return;
          const form = event.currentTarget;
          if (modal === "new") setSubmitted(value);
          void props.change(value, modal === "rename").then(ok => {
            setSubmitted(undefined);
            if (!ok) return;
            if (modal === "new" && !panel) {
              if (!form.isConnected) return;
              restoreNewFocus.current = true;
            } else if (!pinned || mobile || panel === "project") close(true);
            closeModal();
          });
        }}>
          <label>{t("研究名称", "Research name")}
            <input required maxLength={240} value={name} readOnly={fixed !== undefined}
              onChange={e => setDraft(e.currentTarget.value)} />
          </label>
          {pending && !submitted && <p role="status">{props.retryCreation}</p>}
          {!formError && waiting && <p role="status">{waiting}</p>}
          {formError && <p role="alert">{formError}</p>}
          <div className="actions">
            <button type="button" onClick={closeModal}>{t("取消", "Cancel")}</button>
            <button className="primary" disabled={busy}>{modal === "rename" ? t("保存", "Save")
              : submitted ? t("处理中…", "Working…") : pending ? t("查回原请求", "Check original request") : t("创建", "Create")}</button>
          </div>
        </form>}
    </Modal>}
  </>;
}
