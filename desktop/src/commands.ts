import { z } from "zod";
import type { Block, Card, Project, Receipt } from "../../backend/src/mapping/contracts";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const number = z.number().finite();
const point = { x: number, y: number };
const title = z.string().max(200_000);
const name = z.string().trim().min(1).max(240);
const versions = z.object({ thought: id, body: id, pose: id }).strict();
const followers = z.array(z.object({ id, pose: id, attachment: id }).strict());
const upload = z.object({
  id, ticket: id, block: id, name: z.string().max(512),
  mime: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), base64: z.string().min(1),
}).strict();
const envelope = { activation: digest, projectId: id, commandId: id };
const history = { ...envelope, expected: number.int().positive(), action: id };
const drawing = z.object({ id, value: z.record(z.unknown()).nullable() }).strict();

export const Command = z.discriminatedUnion("type", [
  z.object({ ...envelope, type: z.literal("project.create"), name }).strict(),
  z.object({ ...envelope, type: z.literal("project.rename"), name, expected: id }).strict(),
  z.object({ ...envelope, type: z.literal("card.create"), id, ...point, group: id }).strict(),
  z.object({ ...envelope, type: z.literal("card.title"), id, expected: id, title, group: id,
    layout: z.object({ pose: id, height: number.positive(), followers }).strict().optional() }).strict(),
  z.object({ ...envelope, type: z.literal("card.delete"), id, expected: versions, followers }).strict(),
  z.object({ ...envelope, type: z.literal("card.move"), id, expected: id, ...point, followers,
    native: z.object({ previous: digest, update: z.string().min(1) }).strict().optional() }).strict(),
  z.object({ ...envelope, type: z.literal("body.edit"), id, expected: id, previous: digest,
    update: z.string().min(1), blocks: z.array(z.record(z.unknown())).min(1), group: id,
    followers, uploads: z.array(upload) }).strict(),
  z.object({ ...envelope, type: z.literal("canvas.draw"), previous: digest, update: z.string().min(1),
    drawings: z.array(drawing).min(1) }).strict(),
  z.object({ ...envelope, type: z.literal("annotation.add"), id, target: id, expected: id }).strict(),
  z.object({ ...history, type: z.literal("history.undo") }).strict(),
  z.object({ ...history, type: z.literal("history.redo") }).strict(),
]);
export type Command = z.infer<typeof Command>;
export type Operation =
  { [K in Command["type"]]: Omit<Extract<Command, { type: K }>, keyof typeof envelope> }[Command["type"]];
export type Upload = z.infer<typeof upload>;
export type Follower = z.infer<typeof followers>[number];

const scope = { projectId: id, activation: digest };
export const Query = z.discriminatedUnion("type", [
  z.object({ type: z.literal("directory"), creation: z.object(scope).strict().optional() }).strict(),
  z.object({ type: z.literal("creation.access"), ...scope }).strict(),
  z.object({ type: z.literal("project"), ...scope }).strict(),
  z.object({ type: z.literal("body"), ...scope, id }).strict(),
  z.object({ type: z.literal("asset"), ...scope, id }).strict(),
  z.object({ type: z.literal("receipt"), ...scope, request: Command }).strict(),
]);
export type Query = z.infer<typeof Query>;
export interface Directory { activation: string; projects: Project[]; creationAllowed?: boolean }
export interface NativeState { digest: string; seq: number; state: string }
export interface CardIndex extends Omit<Card, "body"> {
  body: Pick<Card["body"], "id" | "versionId">;
  excerpt: string;
  versions: z.infer<typeof versions>;
}
export interface BodyView extends NativeState {
  id: string; version: string; blocks: Block[];
}
export interface Drawing {
  id: string;
  versionId: string;
  kind: "shape" | "stroke";
  item: Card["item"];
  native: Record<string, unknown>;
  attachment?: { id: string; versionId: string; target: { itemId: string } };
}
export interface Action {
  id: string; target: string; title: string; type: Command["type"];
  actor: string; first: number; last: number; group?: string;
}
export interface Stack { undo: Action[]; redo: Action[] }
export interface Research {
  project: Project; cards: CardIndex[]; canvas: NativeState; drawings: Drawing[];
  history: Stack; deleted: { id: string; action: string }[];
}
export type QueryResults = {
  directory: Directory; "creation.access": true; project: Research; body: BodyView;
  asset: { mime: string; base64: string }; receipt: Receipt | null;
};

export function followerVersions(drawings: Drawing[], item: string): Follower[] {
  return drawings.flatMap(d => d.attachment?.target.itemId === item
    ? [{ id: d.id, pose: d.item.versionId, attachment: d.attachment.versionId }] : [])
    .sort((a, b) => a.id.localeCompare(b.id));
}
