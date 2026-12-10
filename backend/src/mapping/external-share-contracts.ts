import { z } from 'zod';
import { canvasObjectKinds } from './card-reference.js';
import { SearchConditionsSchema } from './search-contracts.js';

const id = z.string().min(1).max(160);
const snapshot = z.string().uuid();
const objectRef = z.strictObject({ kind: z.enum(canvasObjectKinds), id });
const input = {
  sessionId: id,
  targets: z.array(objectRef).min(1).max(200),
  includeAdjacentConnectors: z.boolean(),
};
const SharePreview = z.strictObject({ ...input, action: z.literal('preview') });
export const ShareConfirmation = z.strictObject({ ...input, action: z.literal('share'), revision: z.int().nonnegative() });
export const ShareSelection = z.discriminatedUnion('action', [SharePreview, ShareConfirmation]);
export type ShareSelection = z.infer<typeof ShareSelection>;
export const ShareRequestKey = z.string().min(8).max(128);
export const ShareConfirmationAttempt = z.strictObject({ key: ShareRequestKey, input: ShareConfirmation });
export type ShareConfirmationAttempt = z.infer<typeof ShareConfirmationAttempt>;
export type ShareSubmission = z.infer<typeof SharePreview> |
  (z.infer<typeof ShareConfirmation> & { requestKey: string });

const page = {
  snapshot,
  cursor: z.string().min(1).max(2048).optional(),
  budget: z.int().positive().max(1_048_576).default(131_072),
  limit: z.int().positive().max(200).default(40),
};
export const ShareId = z.strictObject({ shareId: snapshot });
export const SharedSearch = SearchConditionsSchema.extend({
  ...page, literal: z.boolean().optional(), retry: z.boolean().optional(),
});
export type SharedSearch = z.infer<typeof SharedSearch>;
export const SharedRead = z.discriminatedUnion('view', [
  z.strictObject({ ...page, view: z.literal('selection') }),
  z.strictObject({ ...page, view: z.literal('tags') }),
  z.strictObject({ ...page, view: z.literal('object'), target: objectRef }),
  z.strictObject({ ...page, view: z.literal('frame'), frameId: id }),
  z.strictObject({ ...page, view: z.literal('neighbors'), cardId: id }),
  z.strictObject({ ...page, view: z.literal('body'), cardId: id, blockId: id.optional() }),
]);
export type SharedRead = z.infer<typeof SharedRead>;
