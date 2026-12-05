import { z } from 'zod';
import type { ProjectState } from '../mapping/contracts.js';

const id = z.string().min(1).max(160);
const confirmedMaterial = z.union([
  z.strictObject({ kind: z.literal('card'), id, version: id, body: id, attachments: id.nullable() }),
  z.strictObject({ kind: z.literal('pdf'), id, version: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ kind: z.enum(['group', 'frame', 'connector', 'image']), id, version: id, revision: z.int().nonnegative() }),
]);
export type ConfirmedMaterial = z.infer<typeof confirmedMaterial>;
type ProjectMaterialKind = Exclude<ConfirmedMaterial['kind'], 'pdf'>;

export const knownExternalSendRejections: ReadonlySet<string> = new Set([
  'CODEX_MODEL_UNAVAILABLE', 'CODEX_MODEL_MISMATCH', 'CODEX_CWD_MISMATCH', 'CODEX_THREAD_UNAVAILABLE',
]);

export const materialKey = ({ kind, id }: Pick<ConfirmedMaterial, 'kind' | 'id'>) => kind + ':' + id;
// Pending and fixed cards/objects, fixed PDFs, and references in the question.
export const confirmedMaterials = z.array(confirmedMaterial).max(128 * 5 + 257)
  .refine(rows => new Set(rows.map(materialKey)).size === rows.length);

export function materialFingerprint(materials: Iterable<ConfirmedMaterial>) {
  return JSON.stringify([...materials].sort((first, second) => {
    const a = materialKey(first), b = materialKey(second);
    return a < b ? -1 : a > b ? 1 : 0;
  }));
}

export function projectDisclosureMaterial(state: ProjectState, kind: ProjectMaterialKind, id: string):
  { material: ConfirmedMaterial; title?: string } | undefined {
  if (kind === 'card') {
    const card = state.cards.find(row => row.id === id);
    if (card) return { title: card.title, material: { kind, id, version: card.versionId, body: card.body.versionId,
      attachments: card.attachments?.versionId ?? null } };
    return;
  }
  const revision = state.project.revision;
  if (kind === 'image') {
    const image = state.images?.find(row => row.item.id === id);
    if (image) return { material: { kind, id, version: image.versionId, revision } };
    const attachment = state.attachments?.find(row => row.id === id);
    if (attachment && state.images?.some(row => row.item.id === attachment.target?.itemId))
      return { material: { kind, id, version: attachment.versionId, revision } };
    return;
  }
  const rows = kind === 'group' ? state.groups : kind === 'frame' ? state.frames : state.connectors;
  const row = rows?.find(row => row.id === id);
  // A rendered image or an object's member cards can change independently of its own version.
  if (row) return { material: { kind, id, version: row.versionId, revision } };
}
