import { z } from 'zod';
import { BodyPatchRange } from './contracts.js';
import { ExternalPdfTarget } from './pdf-segment-contracts.js';

const Id = z.string().min(1).max(160);
export const externalActions = ['card.read', 'canvas.read', 'card.title', 'body.patch', 'canvas.layout',
  'candidate.add', 'pdf.segment', 'export.png', 'export.markdown'] as const;
export type ExternalAction = (typeof externalActions)[number];
export const EXPORT_READ_REQUIRED = '导出选区需要启用「查阅卡片」或「查阅本人分享的非卡片对象」。';
export function exportReadMissing(actions: readonly ExternalAction[]) {
  return (actions.includes('export.png') || actions.includes('export.markdown')) &&
    !actions.includes('card.read') && !actions.includes('canvas.read');
}
export const externalConfirmation = {
  'card.read': 'none',
  'canvas.read': 'none',
  'card.title': 'per_operation',
  'body.patch': 'none',
  'canvas.layout': 'per_operation',
  'candidate.add': 'per_operation',
  'pdf.segment': 'none',
  'export.png': 'none',
  'export.markdown': 'none',
} satisfies Record<ExternalAction, 'none' | 'per_operation'>;

export const ExternalScope = z.strictObject({
  objects: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('project') }),
    z.strictObject({ kind: z.literal('cards'), cardIds: z.array(Id).min(1).max(200) }),
  ]),
  actions: z.array(z.enum(externalActions)).min(1).max(externalActions.length)
    .refine(actions => new Set(actions).size === actions.length),
  body: z.array(z.strictObject({ cardId: Id, blockId: Id, bodyVersionId: Id, range: BodyPatchRange })).min(1).max(200).optional(),
  pdf: z.array(ExternalPdfTarget).min(1).max(200).optional(),
}).superRefine((scope, ctx) => {
  if (scope.actions.includes('body.patch') !== !!scope.body ||
    scope.actions.includes('pdf.segment') !== !!scope.pdf)
    ctx.addIssue({ code: 'custom', message: '正文和 PDF 权限需要各自的精确范围。' });
  if (scope.objects.kind === 'cards') {
    const ids = scope.objects.cardIds;
    if (new Set(ids).size !== ids.length || scope.body?.some(target => !ids.includes(target.cardId)))
      ctx.addIssue({ code: 'custom', message: '对象范围须列出不同卡片并覆盖所请求的正文块。' });
  }
});
export type ExternalScope = z.infer<typeof ExternalScope>;

export const OpenExternalSession = z.strictObject({
  label: z.string().trim().min(1).max(100),
  lifetimeMinutes: z.int().min(1).max(1440),
});

const common = { mode: z.literal('external-v1'), label: OpenExternalSession.shape.label, requested: ExternalScope.optional() };
export const ExternalSession = z.discriminatedUnion('state', [
  z.strictObject({ ...common, state: z.literal('pending') }),
  z.strictObject({ ...common, state: z.literal('cancelled'), endedBy: Id }),
  z.strictObject({ ...common, state: z.literal('active'), approvedBy: Id, approved: ExternalScope }),
  z.strictObject({ ...common, state: z.literal('revoked'), approvedBy: Id, approved: ExternalScope, endedBy: Id }),
]);
export type ExternalSession = z.infer<typeof ExternalSession>;
export type ActiveExternalSession = Extract<ExternalSession, { state: 'active' }>;

export function allowsExternalCard(scope: ExternalScope, cardId: string): boolean {
  return scope.objects.kind === 'project' || scope.objects.cardIds.includes(cardId);
}
