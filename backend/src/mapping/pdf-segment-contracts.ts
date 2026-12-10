import { z } from 'zod';

export const pdfTextNormalizer = 'pdf-text@1';
export const maxPdfSegmentLength = 3000;
const PdfVersionHash = z.string().regex(/^[a-f0-9]{64}$/);
const PdfId = z.string().min(1).max(160);
const PdfPage = z.int().positive();
export const PdfSegmentRange = z.strictObject({ start: z.int().nonnegative(), end: z.int().positive() })
  .refine(range => range.start < range.end, 'PDF 页内区间须包含文字位置。');
export type PdfSegmentRange = z.infer<typeof PdfSegmentRange>;

export const ExternalPdfTarget = z.strictObject({
  assetId: PdfId, version: PdfVersionHash,
  firstPage: PdfPage, lastPage: PdfPage, range: PdfSegmentRange.optional(),
}).refine(target => target.firstPage <= target.lastPage && (!target.range || target.firstPage === target.lastPage),
  'PDF 页段须按页码排序，页内区间仅适用于单页。');
export type ExternalPdfTarget = z.infer<typeof ExternalPdfTarget>;

export const PdfSegmentRequest = z.strictObject({
  reference: z.string().max(4096),
  version: PdfVersionHash.optional(),
  page: PdfPage.optional(),
  range: PdfSegmentRange.optional(),
});
export type PdfSegmentRequest = z.infer<typeof PdfSegmentRequest>;
export const PdfSegmentProjectId = PdfId;

export type PdfSegmentResult = {
  assetId: string;
  name: string;
  version: string;
  normalizer: typeof pdfTextNormalizer;
  page: number;
  range: PdfSegmentRange;
  coverage: { complete: boolean; limitedBy: 'budget' | 'character-boundary' | null };
  reference: string;
  text: string;
};
