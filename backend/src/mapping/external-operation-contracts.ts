import { z } from 'zod';

const Id = z.string().min(1).max(160);
export const ExternalTitleRequest = z.strictObject({
  commandId: Id,
  reference: z.string().min(1).max(6_000),
  expectedTitleVersion: Id,
  title: z.string().max(10_000),
});
export type ExternalTitleRequest = z.infer<typeof ExternalTitleRequest>;

export const ExternalCommandKey = z.strictObject({ commandId: Id });
export const ExternalTitleSubmission = ExternalTitleRequest.extend({ previewId: z.uuid().optional() });

const TitleMeasurement = z.strictObject({
  width: z.number().positive(), poseVersion: Id,
  cardTagsVersion: Id.nullable(), attachmentsVersion: Id.nullable(), hasPreviewText: z.boolean(),
  before: z.int().positive(), after: z.int().positive(),
});
export const ExternalOwnerDecision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('prepare'), sessionId: Id, request: ExternalTitleRequest }),
  z.strictObject({ action: z.literal('measure'), previewId: z.uuid(), measurement: TitleMeasurement }),
  z.strictObject({ action: z.literal('cancel'), previewId: z.uuid() }),
  z.strictObject({ action: z.enum(['approve', 'execute']), previewId: z.uuid(), confirmationId: z.uuid() }),
]);
export type ExternalOwnerDecision = z.infer<typeof ExternalOwnerDecision>;

type Point = { x: number; y: number };
type Bounds = Point & { width: number; height: number };
export type ExternalTitleGeometry = {
  groups: { id: string; reference: string; versionId: string; before: Bounds; after: Bounds }[];
  connectors: { id: string; reference: string; versionId: string; end: 'start' | 'end'; before: Point; after: Point }[];
};
export type ExternalTitleLayoutImpact = Partial<ExternalTitleGeometry> & {
  beforeHeight: number; afterHeight: number; beforeNecessaryHeight: number | null;
  afterNecessaryHeight: number; beforeVersion: string;
};

export interface ExternalTitleOutcome {
  action: 'card.title';
  status: 'applied' | 'unchanged';
  actor: { id: string; type: 'agent' };
  reference: string;
  title: { before: string; after: string; beforeVersion: string; afterVersion: string };
  layout?: ExternalTitleLayoutImpact & { afterVersion: string };
}
