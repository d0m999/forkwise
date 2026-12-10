import { z } from 'zod';
import { parseCardReference } from './card-reference.js';

const Id = z.string().min(1).max(160);
const Reference = z.string().min(1).max(6000);
const MAX_SOURCES = 40;
const Point = { x: z.number().finite(), y: z.number().finite() };
const CardSource = z.strictObject({ kind: z.literal('card'), reference: Reference,
  part: z.enum(['title', 'body']), version: Id });
const CandidateSource = z.discriminatedUnion('kind', [CardSource,
  z.strictObject({ kind: z.literal('pdf'), reference: Reference, version: Id,
    firstPage: z.int().positive(), lastPage: z.int().positive() }),
  z.strictObject({ kind: z.literal('unverified'), reference: Reference }),
]);
const Target = z.union([
  z.strictObject({ ...Point, frame: z.null() }),
  z.strictObject({ ...Point, frame: Reference, shareId: z.uuid() }),
]);

export const ExternalCandidateRequest = z.strictObject({ commandId: Id,
  text: z.string().max(16_000).refine(text => text.trim().length > 0, '请选择非空段落'),
  sources: z.array(CandidateSource).max(MAX_SOURCES), target: Target });
export const ExternalCandidateSubmission = z.strictObject({ commandId: Id, previewId: z.uuid() });
export const ExternalCandidateDecision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('cancel'), previewId: z.uuid() }),
  z.strictObject({ action: z.literal('select'), previewId: z.uuid(), displayVersion: z.uuid() }),
  z.strictObject({ action: z.enum(['approve', 'execute']), previewId: z.uuid(), displayVersion: z.uuid(), selectionId: z.uuid() }),
]);
export const ExternalCandidatePayload = z.strictObject({ id: z.uuid(), displayVersion: z.uuid(), ...Point });
const SourceSelection = { displayVersion: z.uuid(), sourceIndex: z.int().min(0).max(MAX_SOURCES - 1) };
export const ExternalCandidateBodyRead = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('preview'), previewId: z.uuid(), ...SourceSelection }),
  z.strictObject({ kind: z.literal('card'), cardId: Id, ...SourceSelection }),
]);

const VerifiedReference = Reference.refine(reference => {
  try { return !!parseCardReference(reference); }
  catch { return false; }
}, '来源须使用正规卡片引用');
const VerifiedSource = z.union([
  CardSource.extend({ reference: VerifiedReference, part: z.literal('title'), titlePreview: z.string().max(257) }),
  CardSource.extend({ reference: VerifiedReference, part: z.literal('body'), bodyId: z.string().min(1) }),
]);
const SourceGap = z.strictObject({ index: z.int().positive().nullable(),
  reason: z.enum(['unverified', 'pdf-unverified', 'unprovided']) });
const Agent = z.strictObject({ id: Id, label: z.string().min(1).max(100), type: z.literal('agent') });
export const ExternalCandidateOrigin = z.strictObject({ agent: Agent, commandId: Id, displayVersion: z.uuid(),
  selectionId: z.uuid(), approvedBy: Id, sources: z.array(VerifiedSource).max(MAX_SOURCES), gaps: z.array(SourceGap).max(MAX_SOURCES) });

export type ExternalCandidateRequest = z.infer<typeof ExternalCandidateRequest>;
export type ExternalCandidateDecision = z.infer<typeof ExternalCandidateDecision>;
export type ExternalCandidateOrigin = z.infer<typeof ExternalCandidateOrigin>;
export type ExternalCandidateBodyRead = z.infer<typeof ExternalCandidateBodyRead>;
export const ExternalCandidateTitleVersion = z.strictObject({ id: Id, versionId: Id, title: z.string() });
export type ExternalCandidateTitleVersion = z.infer<typeof ExternalCandidateTitleVersion>;
type OriginSource = ExternalCandidateOrigin['sources'][number];
export type ExternalCandidateDisplaySource = OriginSource & { title?: string };
type FrameReference = { reference: string; version: string; name: string };

export type ExternalCandidateDisplay = Pick<ExternalCandidateOrigin, 'gaps'> & {
  title: string;
  text: string;
  sources: ExternalCandidateDisplaySource[];
  target: { x: number; y: number; frame: (FrameReference & { ancestors?: FrameReference[] }) | null };
};

export type ExternalCandidateOutcome = {
  action: 'candidate.add';
  status: 'applied';
  previewId: string;
  reference: string;
  itemId: string;
  versions: { title: string; body: string; pose: string; containment: string | null };
  display: ExternalCandidateDisplay;
  origin: ExternalCandidateOrigin;
};
