import { z } from 'zod';
import type { CanvasObjectKind } from './card-reference.js';
import type { Rect } from './frame-spatial.js';
import { minGroupCreationTargets } from './group-contracts.js';

const Id = z.string().min(1).max(160);
const Reference = z.string().min(1).max(1200);
const ReferenceList = z.array(Reference).max(200)
  .refine(references => new Set(references).size === references.length, '对象引用不可重复');
const References = ReferenceList.min(1);
const Axis = z.enum(['horizontal', 'vertical']);
const Point = { x: z.number().finite(), y: z.number().finite() };
const Endpoint = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('free'), point: z.strictObject(Point) }),
  z.strictObject({ kind: z.literal('bound'), reference: Reference, side: z.enum(['top', 'right', 'bottom', 'left']) }),
]);

export const ExternalLayoutIntent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('move'), targets: References, dx: z.number().finite(), dy: z.number().finite() }),
  z.strictObject({ kind: z.literal('align'), targets: References, axis: Axis, edge: z.enum(['start', 'center', 'end']) }),
  z.strictObject({ kind: z.literal('distribute'), targets: References, axis: Axis }),
  z.strictObject({ kind: z.literal('two-columns'), targets: References, gap: z.number().finite().nonnegative() }),
  z.strictObject({ kind: z.literal('group-create'), targets: ReferenceList.min(minGroupCreationTargets) }),
  z.strictObject({ kind: z.literal('group-ungroup'), group: Reference }),
  z.strictObject({ kind: z.literal('group-add'), group: Reference, targets: References }),
  z.strictObject({ kind: z.literal('group-remove'), group: Reference, target: Reference }),
  z.strictObject({ kind: z.literal('frame-create'), targets: ReferenceList, parent: Reference.nullable(),
    rect: z.strictObject({ ...Point, width: z.number().finite().positive(), height: z.number().finite().positive() }) }),
  z.strictObject({ kind: z.literal('frame-membership'), targets: References, frame: Reference.nullable() }),
  z.strictObject({ kind: z.literal('connector-create'), start: Endpoint, end: Endpoint }),
  z.strictObject({ kind: z.literal('connector-label'), connector: Reference, text: z.string().max(10000) }),
  z.strictObject({ kind: z.literal('connector-delete'), connector: Reference }),
]);

export const ExternalLayoutRequest = z.strictObject({ commandId: Id, shareId: z.uuid(), intent: ExternalLayoutIntent });
export const ExternalLayoutSubmission = ExternalLayoutRequest.extend({ previewId: z.uuid() });
export const ExternalLayoutDecision = z.strictObject({ previewId: z.uuid(), action: z.enum(['approve', 'execute', 'cancel']) });

export type ExternalLayoutIntent = z.infer<typeof ExternalLayoutIntent>;
export type ExternalLayoutRequest = z.infer<typeof ExternalLayoutRequest>;
export type ExternalLayoutDecision = z.infer<typeof ExternalLayoutDecision>;

export type LayoutGeometry = {
  kind: 'move' | 'align' | 'distribute' | 'two-columns';
  targets: { reference: string; rect: Rect }[];
  axis?: 'horizontal' | 'vertical';
  edge?: 'start' | 'center' | 'end';
  anchor?: number;
  span?: [number, number];
  gap?: number;
  origin?: { x: number; y: number };
  columns?: number;
};

export type LayoutObjectView = {
  rect?: Rect;
  parent?: string | null;
  members?: string[];
  affectedMembers?: string[];
  ancestors?: string[];
  attachedTo?: string;
  name?: string;
};

export type LayoutObjectChange = {
  kind: Exclude<CanvasObjectKind, 'connector'>;
  reference: string;
  before: LayoutObjectView | null;
  after: LayoutObjectView | null;
};

export type LayoutEndpointView = {
  kind: 'free' | 'bound';
  point: { x: number; y: number };
  reference?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
};

export type LayoutLineView = {
  start?: LayoutEndpointView;
  end?: LayoutEndpointView;
  label?: string | null;
};

export type LayoutLineChange = {
  reference: string;
  before: LayoutLineView | null;
  after: LayoutLineView | null;
};

export type ExternalLayoutDiff = {
  basis?: LayoutGeometry;
  objects: LayoutObjectChange[];
  connectors: LayoutLineChange[];
};

export type ExternalLayoutOutcome = {
  action: 'canvas.layout';
  status: 'applied' | 'unchanged';
  actor: { id: string; type: 'agent' };
  shareId: string;
  intent: ExternalLayoutIntent['kind'];
  diff: ExternalLayoutDiff;
  beforeVersions: LayoutVersions;
  versions: LayoutVersions;
};

export type LayoutVersions = Record<string, {
  pose?: string; object?: string; containment?: string | null; attachment?: string | null;
} | null>;
