import type { BlockSnapshot } from "@blocksuite/store";
import type { CacheInfo, PreviewItem } from "./preview-slice";
import { chatLayoutPatch, type ChatLayout, type ChatLayoutPatch } from "../../backend/src/mapping/chat-layout";
import { z } from "zod";
import type { BodyHit, SearchResult, SearchStateView } from "../../backend/src/mapping/search-contracts";
import { TAG_COLORS } from "../../backend/src/mapping/tag-contracts";
import type { Block, Card, Project, Receipt, Tag } from "../../backend/src/mapping/contracts";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const number = z.number().finite();
const point = { x: number, y: number };
const title = z.string().max(200_000);
const name = z.string().trim().min(1).max(240);
const versions = z.object({ thought: id, body: id, pose: id, attachments: id.optional(), cardTags: id.optional(), appearance: id.optional() }).strict();
const followers = z.array(z.object({ id, pose: id, attachment: id }).strict());
const upload = z.object({
  id, ticket: id, block: id, name: z.string().max(512),
  mime: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), base64: z.string().min(1),
}).strict();
const envelope = { activation: digest, projectId: id, commandId: id };
const history = { ...envelope, expected: number.int().positive(), action: id };
const drawing = z.object({ id, value: z.record(z.unknown()).nullable() }).strict();

const conditions = z.object({ text: z.string().max(10000), tagIds: z.array(id).max(200) }).strict();
const search = { ...envelope, expected: id.nullable() };
export const Command = z.discriminatedUnion("type", [
  z.object({ ...envelope, type: z.literal("project.create"), name }).strict(),
  z.object({ ...envelope, type: z.literal("project.rename"), name, expected: id }).strict(),
  z.object({ ...envelope, type: z.literal("card.create"), id, ...point, group: id }).strict(),
  z.object({ ...envelope, type: z.literal("card.title"), id, expected: id, title, group: id,
    layout: z.object({ pose: id, height: number.positive(), followers }).strict().optional() }).strict(),
  z.object({ ...envelope, type: z.literal("card.delete"), id, expected: versions, followers,
    connectors: z.array(z.object({ id, versionId: id }).strict()).optional() }).strict(),
  z.object({ ...envelope, type: z.literal("card.preview"), id, expected: id.nullable(), pose: id, enabled: z.boolean(), followers }).strict(),
  z.object({ ...envelope, type: z.literal("card.move"), id, expected: id, ...point, followers,
    size: z.object({ width: number.positive(), height: number.positive(),
      layout: z.object({ titleHeight: number.min(52), widthOnly: z.boolean() }).strict().optional() }).strict().optional(),
    native: z.object({ previous: digest, update: z.string().min(1) }).strict().optional() }).strict(),
  z.object({ ...envelope, type: z.literal("body.edit"), id, expected: id, previous: digest,
    update: z.string().min(1), blocks: z.array(z.record(z.unknown())).min(1), group: id,
    followers, uploads: z.array(upload) }).strict(),
  z.object({ ...envelope, type: z.literal("canvas.draw"), previous: digest, update: z.string().min(1),
    drawings: z.array(drawing).min(1) }).strict(),
  z.object({ ...envelope, type: z.literal("annotation.add"), id, target: id, expected: id }).strict(),
  z.object({ ...envelope, type: z.literal("tag.create"), revision: number.int().positive(), expected: z.object({ cardTags: id.nullable() }).strict().nullable(),
    payload: z.object({ id, name, cardId: id.optional() }).strict() }).strict(),
  z.object({ ...envelope, type: z.literal("tag.update"), expected: id,
    payload: z.object({ id, name: name.optional(), color: z.enum(TAG_COLORS).optional() }).strict() }).strict(),
  z.object({ ...envelope, type: z.literal("tag.delete"), revision: number.int().positive(), expected: z.object({ tag: id, cardTags: z.record(id, id) }).strict(),
    payload: z.object({ id }).strict() }).strict(),
  z.object({ ...envelope, type: z.literal("card.tags"), revision: number.int().positive(), expected: id.nullable(),
    payload: z.object({ id, tagIds: z.array(id) }).strict() }).strict(),
  z.object({ ...search, type: z.literal("search.save"), payload: z.object({ query: conditions }).strict() }).strict(),
  z.object({ ...search, type: z.literal("search.record"), payload: z.object({ query: conditions, intent: z.enum(["open", "exit"]) }).strict() }).strict(),
  z.object({ ...search, type: z.literal("search.clear"), payload: z.object({ query: conditions }).strict() }).strict(),
  z.object({ ...search, type: z.literal("search.delete"), payload: z.object({ query: conditions, id }).strict() }).strict(),
  z.object({ ...search, type: z.literal("search.restore"), payload: z.object({ undoId: id }).strict() }).strict(),
  z.object({ ...history, type: z.literal("history.undo") }).strict(),
  z.object({ ...history, type: z.literal("history.redo") }).strict(),
]);
export type Command = z.infer<typeof Command>;
export type Operation =
  { [K in Command["type"]]: Omit<Extract<Command, { type: K }>, keyof typeof envelope> }[Command["type"]];
export type Upload = z.infer<typeof upload>;
export type Follower = z.infer<typeof followers>[number];

const scope = { projectId: id, activation: digest };
const previewBlock: z.ZodType<BlockSnapshot> = z.lazy(() => z.object({
  type: z.literal("block"), id, flavour: z.string().regex(/^affine:(paragraph|list|code|divider|table|image|attachment)$/),
  version: number.optional(), props: z.record(z.unknown()), children: z.array(previewBlock).max(16),
}).strict() as z.ZodType<BlockSnapshot>);
const task = { ...scope, epoch: id, id, version: id };
export const CacheCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("preview.put"), ...task, preview: z.object({
    truncated: z.boolean(), snapshot: z.object({
      type: z.literal("slice"), workspaceId: id, pageId: z.string(), content: z.array(previewBlock).max(16),
    }).strict(),
  }).strict() }).strict(),
  z.object({ type: z.literal("preview.thumbnail"), ...task, asset: id }).strict(),
  z.object({ type: z.literal("preview.clear"), activation: digest, confirmed: z.literal(true) }).strict(),
  z.object({ type: z.literal("preview.retry"), activation: digest }).strict(),
]);
export type CacheCommand = z.infer<typeof CacheCommand>;
// backend 单独安装时使用 Zod 4，桌面使用 Zod 3。只跨包调用公开的校验接口。
export const LayoutCommand = z.object({
  type: z.literal("chat.save"), activation: digest,
  patch: z.custom<ChatLayoutPatch>(value => chatLayoutPatch.safeParse(value).success),
}).strict();
export type LayoutCommand = z.infer<typeof LayoutCommand>;
export const Query = z.discriminatedUnion("type", [
  z.object({ type: z.literal("directory"), creation: z.object(scope).strict().optional() }).strict(),
  z.object({ type: z.literal("creation.access"), ...scope }).strict(),
  z.object({ type: z.literal("project"), ...scope }).strict(),
  z.object({ type: z.literal("search"), ...scope, ...conditions.shape, retry: z.boolean().optional(), literal: z.boolean().optional() }).strict(),
  z.object({ type: z.literal("search.state"), ...scope }).strict(),
  z.object({ type: z.literal("previews"), ...scope, ids: z.array(id).max(128) }).strict(),
  z.object({ type: z.literal("chat.layout"), activation: digest }).strict(),
  z.object({ type: z.literal("preview.info"), activation: digest }).strict(),
  z.object({ type: z.literal("preview.body"), ...task }).strict(),
  z.object({ type: z.literal("body.access"), ...scope, id, version: id }).strict(),
  z.object({ type: z.literal("body"), ...scope, id }).strict(),
  z.object({ type: z.literal("asset"), ...scope, id }).strict(),
  z.object({ type: z.literal("receipt"), ...scope, request: Command }).strict(),
]);
export type Query = z.infer<typeof Query>;
export interface Directory { activation: string; projects: Project[]; creationAllowed?: boolean }
export interface NativeState { digest: string; seq: number; state: string }
export interface CardIndex extends Pick<Card, "id" | "versionId" | "title" | "item" | "appearance" | "cardTags"> {
  body: Pick<Card["body"], "id" | "versionId">;
  empty: boolean;
  attachments?: { items: { name: string }[] };
  versions: ReturnType<typeof import("./card-directory").versions>;
}
export interface BodyView extends NativeState {
  id: string; version: string; blocks: Block[]; excerpt: string;
}
interface DrawingIdentity { id: string; versionId: string }
export type Drawing = DrawingIdentity & ({
  kind: "connector";
  // Edgeless 根据两端生成路径和包围框，水平线、垂直线都没有可独立保存的卡片尺寸。
  item?: never;
  attachment?: never;
  native: Record<string, unknown> & { source: Endpoint; target: Endpoint };
} | {
  kind: "shape" | "stroke";
  item: Card["item"];
  native: Record<string, unknown>;
  attachment?: { id: string; versionId: string; target: { itemId: string } };
});
const ratio = number.min(0).max(1);
export const Endpoint = z.union([
  z.object({ id, position: z.tuple([ratio, ratio]).optional() }).strict(),
  z.object({ id: z.undefined().optional(), position: z.tuple([number, number]) }).strict(),
]);
type Endpoint = z.infer<typeof Endpoint>;
export interface Action {
  id: string; target: string; title: string; type: Command["type"];
  actor: string; first: number; last: number; group?: string;
}
export interface Stack { undo: Action[]; redo: Action[] }
export interface Research {
  project: Project; cards: CardIndex[]; tags: Tag[]; canvas: NativeState; drawings: Drawing[];
  legacyHistory?: true; history: Stack; deleted: { id: string; action: string }[];
}
export type SearchResponse = Omit<SearchResult, "results"> & {
  results: (Omit<SearchResult["results"][number], "segments" | "bodyHits"> & {
    summary: string; offset: number; more: boolean; firstImage?: string; imageCount: number;
    bodyHits: (BodyHit & { row?: number; column?: number })[];
  })[];
};
export type QueryResults = {
  "chat.layout": ChatLayout;
  search: SearchResponse; "search.state": SearchStateView;
  directory: Directory; "creation.access": true; project: Research; body: BodyView;
  previews: { epoch: string; items: PreviewItem[] }; "preview.info": CacheInfo; "preview.body": BodyView;
  "body.access": true;
  asset: { mime: string; base64: string }; receipt: Receipt | null;
};

export function connectorVersions(drawings: Drawing[], item: string) {
  return drawings.flatMap(d => d.kind === "connector" && (d.native.source.id === item || d.native.target.id === item)
    ? [{ id: d.id, versionId: d.versionId }] : []).sort((a, b) => a.id.localeCompare(b.id));
}

export function followerVersions(drawings: Drawing[], item: string): Follower[] {
  return drawings.flatMap(d => d.attachment && d.attachment.target.itemId === item
    ? [{ id: d.id, pose: d.item.versionId, attachment: d.attachment.versionId }] : [])
    .sort((a, b) => a.id.localeCompare(b.id));
}
