import { z } from 'zod';

const id = z.string().min(1).max(160);
export const answerReference = z.strictObject({turnId:id,messageId:id,answerHash:z.hash('sha256')});
export type AnswerReference = z.infer<typeof answerReference>;

const version = {version:id};
const source = z.discriminatedUnion('kind', [
  z.strictObject({kind:z.literal('card'),projectId:id.optional(),cardId:id,part:z.enum(['title','body']),...version}),
  z.strictObject({kind:z.literal('pdf'),projectId:id.optional(),assetId:id,page:z.int().positive(),offset:z.int().nonnegative(),length:z.int().positive(),...version}),
  z.strictObject({kind:z.literal('image'),itemId:id,...version}),
  z.strictObject({kind:z.literal('connector'),id,...version}),
]);
export const chatCandidateOrigin = answerReference.extend({
  projectId:id,conversationId:z.uuid(),threadId:z.uuid(),paragraph:z.int().positive(),sources:z.array(source),
});
export type ChatCandidateOrigin = z.infer<typeof chatCandidateOrigin>;
export const candidateRequest = z.strictObject({
  requestId:z.uuid(),text:z.string().max(32_000),answerRef:answerReference,x:z.number().finite(),y:z.number().finite(),
});

// A whole imperative can write. Quoting the instruction in a longer question cannot.
export function candidateParagraph(text:string):number | undefined {
  const command = text.normalize('NFKC').trim().replace(/[。.!！]+$/u,'').trim();
  const digits = '零一二三四五六七八九';
  const match = /^(?:请\s*)?(?:把|将)\s*(?:(?:这(?:个|条)?)?(?:回答|答复)(?:中|里)?的?\s*)?[“‘「『"']?第\s*([1-9][0-9]*|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*段[”’」』"']?\s*(?:添加到|加入到?|加到|放到)\s*(?:当前(?:项目的?)?)?[“‘「『"']?画布[”’」』"']?(?:上)?$/u.exec(command);
  if (!match) return;
  const ordinal = match[1]!;
  if (/^\d/.test(ordinal)) {
    const n = Number(ordinal);
    return Number.isSafeInteger(n) ? n : undefined;
  }
  if (!ordinal.includes('十')) return digits.indexOf(ordinal);
  const [tens, units] = ordinal.split('十');
  return (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0);
}
