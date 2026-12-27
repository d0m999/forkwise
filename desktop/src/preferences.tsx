import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, Sun, Moon, Monitor, X } from "lucide-react";
import { ColorScheme } from "@blocksuite/affine-model";
import { signal } from "@preact/signals-core";

export type Language = "zh-CN" | "en";
export type Translate = (zh: string, en: string) => string;
export const editorScheme = signal(ColorScheme.Light);
export function usePreferences() {
  const [language, setLanguage] = useState<Language>(() => {
    const preferred = localStorage.getItem("language");
    return preferred === "en" || preferred === "zh-CN" ? preferred : navigator.language.startsWith("en") ? "en" : "zh-CN";
  });
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") ?? "apricot");
  const [mode, setMode] = useState(() => localStorage.getItem("mode") ?? "light");
  const [dots, setDots] = useState(() => localStorage.getItem("dots") !== "false");
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme:dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme:dark)");
    const update = () => setDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem("language", language);
  }, [language]);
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
  return { t, language, setLanguage, mode, setMode, dots, setDots, theme, setTheme };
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
