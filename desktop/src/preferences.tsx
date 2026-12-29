import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, Sun, Moon, Monitor, X } from "lucide-react";
import { ColorScheme } from "@blocksuite/affine-model";
import { signal } from "@preact/signals-core";

export type Language = "zh-CN" | "en";
export type Translate = (zh: string, en: string) => string;
export const editorScheme = signal(ColorScheme.Light);
export const editorLanguage = signal<Language>("zh-CN");
export function usePreferences() {
  const [language, setLanguage] = useState<Language>(() => {
    const preferred = localStorage.getItem("language");
    return preferred === "en" || preferred === "zh-CN" ? preferred : navigator.language.startsWith("en") ? "en" : "zh-CN";
  });
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") ?? "apricot");
  const [mode, setMode] = useState(() => localStorage.getItem("mode") ?? "light");
  const [dots, setDots] = useState(() => localStorage.getItem("dots") !== "false");
  const [toolLocked, setToolLocked] = useState(() => localStorage.getItem("toolLocked") === "true");
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme:dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme:dark)");
    const update = () => setDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    editorLanguage.value = language;
    localStorage.setItem("language", language);
  }, [language]);
  useLayoutEffect(() => localStorage.setItem("toolLocked", String(toolLocked)), [toolLocked]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const useDark = mode === "system" ? dark : mode === "dark";
    editorScheme.value = useDark ? ColorScheme.Dark : ColorScheme.Light;
    root.dataset.scheme = editorScheme.value;
    root.dataset.dots = String(dots);
    for (const [key, value] of Object.entries({ theme, mode, dots })) localStorage.setItem(key, String(value));
  }, [theme, mode, dark, dots]);
  const t: Translate = (zh, en) => language === "en" ? en : zh;
  return { t, language, setLanguage, mode, setMode, dots, setDots, theme, setTheme, toolLocked, setToolLocked };
}
export type Preferences = ReturnType<typeof usePreferences>;

export function PreferenceControls({ value: p }: { value: Preferences }) {
  const { t } = p;
  return <div className="preferences">
    <fieldset><legend>{t("主题", "Theme")}</legend>
      {[["apricot", t("杏橙暖白", "Apricot")], ["mist", t("雾蓝灰", "Mist")], ["pine", t("松绿墨色", "Pine")]].map(([theme, label]) =>
        <button key={theme} data-theme-option={theme} aria-pressed={p.theme === theme} onClick={() => p.setTheme(theme!)}>
          <i className="swatch" />{label}</button>)}
    </fieldset>
    <fieldset><legend>{t("明暗", "Appearance")}</legend>
      {([["light", t("浅色", "Light"), Sun], ["dark", t("深色", "Dark"), Moon], ["system", t("跟随系统", "System"), Monitor]] as const)
        .map(([mode, name, Icon]) => <button key={mode} data-mode={mode} aria-pressed={mode === p.mode} onClick={() => p.setMode(mode)}>
          <Icon />{name}</button>)}
    </fieldset>
    <fieldset><legend>{t("语言", "Language")}</legend>
      {(["zh-CN", "en"] as const).map(lang => <button key={lang} lang={lang} data-language={lang}
        aria-pressed={p.language === lang} onClick={() => p.setLanguage(lang)}>{lang === "en" ? "English" : "简体中文"}</button>)}
    </fieldset>
    <button role="switch" aria-checked={p.dots} onClick={() => p.setDots(!p.dots)}>{p.dots && <Check />}{t("点阵背景", "Dot grid")}</button>
    <button role="switch" aria-checked={p.toolLocked} onClick={() => p.setToolLocked(!p.toolLocked)}
      aria-describedby="tool-lock-detail">{p.toolLocked && <Check />}{t("工具锁定", "Tool lock")}</button>
    <p id="tool-lock-detail">{t("开启后可连续创建卡片、形状和连线。在画布上按 Q 切换。",
      "Keep creating cards, shapes and connectors. Press Q on the canvas to toggle.")}</p>
  </div>;
}

export function Modal({ title, close, children, t }: { title: string; close(): void; children: ReactNode; t: Translate }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.select();
    // 卸载前交还原生模态焦点，不能直接移除仍处于顶层的 dialog。
    return () => node.close();
  }, []);
  return <dialog className="modal" aria-label={title} ref={dialog} onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{title}</h2><button aria-label={t("关闭", "Close")} onClick={close}><X /></button></header>
    {children}
  </dialog>;
}

// 控件卸载或禁用时先交给对话框内的稳定区域。异步结束后尊重用户已移到其他控件的焦点。
export function restoreModalFocus(section: HTMLElement | null, target?: HTMLElement | null) {
  const active = document.activeElement;
  if (section?.closest("dialog:modal") && (active === document.body || active === section || active?.matches(":disabled"))) {
    (target ?? section).focus();
  }
}

export function SpaceControls({ activation, reset, t }: {
  activation: string; reset(retry: boolean): void; t: Translate;
}) {
  const [info, setInfo] = useState<{ bytes: number; failed: boolean }>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState(false);
  const section = useRef<HTMLElement>(null);
  const clear = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    restoreModalFocus(section.current, busy ? null : confirm ? cancel.current : retry.current ?? clear.current);
  }, [confirm, busy, info]);
  useEffect(() => {
    let current = true;
    window.forkwise.readResearch({ type: "preview.info", activation })
      .then(data => { if (current) setInfo(data); })
      .catch(() => { if (current) setInfo({ failed: true, bytes: 0 }); });
    return () => { current = false; };
  }, [activation]);
  async function apply(retry: boolean) {
    setBusy(true);
    setConfirm(false);
    setCleared(false);
    try {
      reset(false);
      const value = await window.forkwise.applyCommand(retry ? { type: "preview.retry", activation } :
        { type: "preview.clear", activation, confirmed: true });
      setInfo(value);
      if (!value.failed) {
        if (retry) reset(true);
        else setCleared(true);
      }
    } catch { setInfo({ failed: true, bytes: 0 }); }
    finally { setBusy(false); }
  }
  return <section ref={section} className="preferences" tabIndex={-1} aria-busy={busy}>
    <h3>{t("画布预览缓存", "Canvas preview cache")}</h3>
    {info?.failed ? <>
      <p role="alert">{t("无法读写缓存，请检查空间和权限。上次清理失败时，请重新确认清理。",
        "Check space and permissions. If clearing failed, confirm the cleanup again.")}</p>
      <button ref={retry} disabled={busy} onClick={() => void apply(true)}>{t("重试", "Retry")}</button>
    </> : <p role="status">{info ? info.bytes.toLocaleString() + t(" 字节", " bytes") : "…"}
      {cleared && t(" · 已清理预览", " · Previews cleared")}</p>}
    {confirm ? <>
      <p>{t("清理当前工作台所有研究的画布预览缓存？再次查看时会重新生成。正文、原件、备份和草稿保留。",
        "Clear previews for all projects in this workspace? They will be rebuilt on demand. Pages, originals, backups and drafts stay intact.")}</p>
      <button autoFocus ref={cancel} onClick={() => setConfirm(false)}>{t("取消", "Cancel")}</button>
      <button onClick={() => void apply(false)}>{t("确认清理", "Confirm clearing")}</button>
    </> : <button ref={clear} disabled={busy || !info} onClick={() => setConfirm(true)}>{t("清理画布预览缓存", "Clear canvas preview cache")}</button>}
  </section>;
}
