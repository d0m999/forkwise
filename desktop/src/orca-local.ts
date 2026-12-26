import { createElement } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";

// 本地草稿没有 Orca 工作目录、远程主机和同步设置。
const state = { settings: { nativeChatComposerSpellcheck: false }, worktrees: {}, repos: [], activeWorktreeId: null };
export const useAppStore = Object.assign(
  <T>(select: (value: typeof state) => T) => select(state),
  { getState: () => state, getInitialState: () => state, subscribe: () => () => {} },
);
export const translate = (key: string, fallback?: string) => typeof fallback === "string" ? fallback : key;
export const i18n = { t: translate, language: "zh-CN", on() {}, off() {} };
export const getIntlLocale = () => "zh-CN";
export const getIntlLocaleForCopy = getIntlLocale;
export const getTranslationScope = () => translate;

// 编辑器只接收文本。没有代理头像、附件上传或远程语法包。
export const AgentTypeIcon = () => null;
export function NativeChatFileReferencePill({ node }: NodeViewProps) {
  return createElement(NodeViewWrapper, { as: "span" }, String(node.attrs.token));
}
export function reconcileNativeChatStagedDraft() {}
export const loadedSyntaxHighlighter = () => null;
export const loadSyntaxLanguage = async () => "unavailable";
export function noteRestoredNativeChatDraft() {}
