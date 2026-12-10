import { FollowerFields } from './attachment-contracts.js';
import { FramePlacement } from './frame-spatial.js';
import { ContainerEndpointExpected } from './container-endpoints.js';
import { z } from 'zod';

const Id = z.string().min(1).max(160);
export const minGroupCreationTargets = 2;
export const DeleteMember = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), thought: Id, body: Id, pose: Id, appearance: Id.nullable(), cardTags: Id.nullable() }).strict(),
  z.object({ kind: z.literal('text'), text: Id, pose: Id }).strict(),
  z.object({ kind: z.literal('shape'), shape: Id, pose: Id }).strict(),
  z.object({ kind: z.literal('image'), image: Id, pose: Id }).strict(),
  z.object({ kind: z.literal('video'), video: Id, pose: Id }).strict(),
  z.object({ kind: z.literal('stroke'), stroke: Id, pose: Id }).strict(),
]);
export const GroupCommands = z.discriminatedUnion('type', [
  z.object({ commandId: Id, projectId: Id, placement: FramePlacement.optional(), type: z.literal('canvas.delete-selection'),
    expected: z.object({ endpoints: ContainerEndpointExpected.optional(), groups: z.record(Id, Id), containment: z.record(Id, Id.nullable()),
      items: z.record(Id, DeleteMember), connectors: z.record(Id, Id), frames: z.record(Id, Id).optional() }).strict(),
    payload: z.object({ groupIds: z.array(Id), directItemIds: z.array(Id), ungroupIds: z.array(Id).optional(), frameIds: z.array(Id).optional(), connectorIds: z.array(Id).optional() }).strict()
      .refine(value => value.groupIds.length + value.directItemIds.length + (value.ungroupIds?.length ?? 0) + (value.frameIds?.length ?? 0) + (value.connectorIds?.length ?? 0) > 0, '至少选择一个删除目标')
      .refine(value => [value.ungroupIds ?? [], value.frameIds ?? [], value.connectorIds ?? []].every(ids => new Set(ids).size === ids.length) && !(value.ungroupIds ?? []).some(id => value.groupIds.includes(id)), '删除目标重复或语义冲突') }).strict(),
  z.object({ commandId: Id, projectId: Id, placement: FramePlacement.optional(), ...FollowerFields, type: z.literal('canvas.move-selection'),
    expected: z.object({ groups: z.record(Id, Id), containment: z.record(Id, Id.nullable()), poses: z.record(Id, Id) }).strict(),
    payload: z.object({ groupIds: z.array(Id), directItemIds: z.array(Id), dx: z.number().finite(), dy: z.number().finite() })
      .strict().refine(value => value.groupIds.length + value.directItemIds.length > 0, '至少选择一个移动目标') }).strict(),
  z.object({ commandId: Id, projectId: Id, placement: FramePlacement.optional(), type: z.literal('group.delete'),
    expected: z.object({ endpoints: ContainerEndpointExpected.optional(), group: Id, parentContainment: Id.nullable().optional(), containment: z.record(Id, Id), items: z.record(Id, DeleteMember), connectors: z.record(Id, Id) }).strict(),
    payload: z.object({ id: Id }).strict() }).strict(),
  z.object({ commandId: Id, projectId: Id, placement: FramePlacement.optional(), type: z.literal('group.ungroup'),
    expected: z.object({ endpoints: ContainerEndpointExpected.optional(), group: Id, parentContainment: Id.nullable().optional(), containment: z.record(Id, Id) }).strict(),
    payload: z.object({ id: Id }).strict() }).strict(),
  z.strictObject({ commandId:Id, projectId:Id, type:z.literal('group.add-members'),
    expected:z.strictObject({group:Id,parentContainment:Id.nullable(),containment:z.record(Id,Id.nullable())}),
    payload:z.strictObject({id:Id,itemIds:z.array(Id).min(1).refine(ids=>new Set(ids).size === ids.length)}) }),
  z.object({ commandId: Id, projectId: Id, placement: FramePlacement.optional(), type: z.literal('group.remove-member'),
    expected: z.object({ endpoints: ContainerEndpointExpected.optional(), group: Id, parentContainment: Id.nullable().optional(), containment: Id }).strict(),
    payload: z.object({ id: Id, itemId: Id }).strict() }).strict(),
  z.object({
    commandId: Id, projectId: Id, placement: FramePlacement.optional(), type: z.literal('group.create'),
    expected: z.object({ endpoints: ContainerEndpointExpected.optional(), groups: z.record(Id, Id.nullable()), containment: z.record(Id, Id.nullable()) }).strict(),
    payload: z.object({ id: Id, itemIds: z.array(Id).min(minGroupCreationTargets).refine(ids => new Set(ids).size === ids.length) }).strict(),
  }).strict(),
  z.object({
    commandId: Id, projectId: Id, placement: FramePlacement.optional(), ...FollowerFields, type: z.literal('group.move'),
    expected: z.object({ group: Id, containment: z.record(Id, Id), poses: z.record(Id, Id) }).strict(),
    payload: z.object({ id: Id, dx: z.number().finite(), dy: z.number().finite() }).strict(),
  }).strict(),
]);
export type GroupCommand = z.infer<typeof GroupCommands>;
export interface GroupRecord {
  id: string;
  itemId: string;
  versionId: string;
  createdOrder: number;
}
export interface Containment {
  id: string;
  versionId: string;
  parent: { kind: 'group' | 'frame'; id: string } | null;
}
export interface CanvasGroup extends GroupRecord {
  kind: 'group';
  memberItemIds: string[];
  bounds: { x: number; y: number; width: number; height: number };
}
export type GroupChange = { before: GroupRecord | null; after: GroupRecord | null };
export type ContainmentChange = { before: Containment | null; after: Containment | null };
