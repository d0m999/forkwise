import type Database from 'better-sqlite3';
import { requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import { parsePdf, type PdfResult } from '../services/pdf-parser.js';
import { splitsSurrogate } from './body-text.js';
import { formatPdfSegmentReference, parsePdfReference, parsePdfSegmentReference } from './card-reference.js';
import { readAsset, readPdfMetadata } from './media.js';
import { maxPdfSegmentLength, type ExternalPdfTarget, type PdfSegmentRequest, type PdfSegmentResult } from './pdf-segment-contracts.js';

function authorizePage(access: AccessService, actor: Principal, projectId: string,
  assetId: string, version: string, page: number, range: PdfSegmentRequest['range']) {
  const { external } = access.validate(actor);
  access.project(actor, projectId);
  if (actor.actor.type === 'human') return;

  requireThat(external?.state === 'active' && external.approved.actions.includes('pdf.segment'),
    'EXTERNAL_SCOPE_FORBIDDEN', '此外部会话未获准读取 PDF 页段', 403);
  let selected: ExternalPdfTarget | undefined;
  for (const target of external.approved.pdf ?? []) {
    if (target.assetId !== assetId || target.version !== version || page < target.firstPage || page > target.lastPage) continue;
    if (!target.range || (range && target.range.start <= range.start && target.range.end >= range.end)) return target;
    if (!range && (!selected?.range || target.range.start < selected.range.start ||
      target.range.start === selected.range.start && target.range.end > selected.range.end)) selected = target;
  }
  requireThat(selected, 'PDF_SEGMENT_FORBIDDEN', 'PDF 原件或页段不在本会话的授权范围内', 403);
  return selected;
}

export async function readPdfSegment(db: Database.Database, access: AccessService, projectId: string,
  input: PdfSegmentRequest, actor: Principal, signal: AbortSignal): Promise<PdfSegmentResult> {
  const precise = input.reference.includes('#');
  requireThat(!precise || !(input.version || input.page || input.range),
    'INVALID_PDF_REFERENCE', '精确 PDF 引用已包含版本、页码和区间', 400);
  const target = precise ? parsePdfSegmentReference(input.reference) : { ...input, ...parsePdfReference(input.reference) };
  const { assetId, version, page, range } = target;
  requireThat(version && page, 'INVALID_PDF_REFERENCE', '读取 PDF 页段需要指定原件版本和页码', 400);
  requireThat(target.projectId === projectId, 'PROJECT_FORBIDDEN', 'PDF 引用不属于此项目', 403);
  const authorize = () => authorizePage(access, actor, projectId, assetId, version, page, range);
  const granted = authorize();
  requireThat(!range || range.end - range.start <= maxPdfSegmentLength,
    'PDF_SEGMENT_BUDGET_EXCEEDED', '请求的 PDF 页段超过单次预算', 422);

  const metadata = readPdfMetadata(db, projectId, assetId);
  requireThat(metadata, 'PDF_NOT_AVAILABLE', '指定的 PDF 原件不存在', 404);
  requireThat(metadata.version === version, 'PDF_CHANGED', 'PDF 原件版本与引用不一致', 409);
  const original = readAsset(db, projectId, assetId);
  let parsed: PdfResult;
  try {
    parsed = await parsePdf(Buffer.from(original.base64, 'base64'), signal, 1, page, { segment: true });
  } finally {
    // Revocation and expiry take precedence over both excerpts and parse diagnostics.
    authorize();
  }

  requireThat(page <= parsed.pageCount, 'PDF_PAGE_OUT_OF_BOUNDS', 'PDF 不含指定页码', 422);
  const status = parsed.pages[0]?.status;
  requireThat(status && status !== 'failed', 'PDF_INVALID', '此页文本层无法读取', 422);
  const pageText = parsed.text.trimEnd();
  requireThat(status === 'text' && pageText.length > 0, 'PDF_NO_TEXT', '此页没有可提取的文本', 422);
  const limit = range ?? granted?.range ?? { start: 0, end: pageText.length };
  requireThat(limit.end <= pageText.length, 'PDF_RANGE_OUT_OF_BOUNDS', '指定文字区间超出 PDF 页内范围', 422);
  const endBeforeCharacterCheck = Math.min(limit.end, limit.start + maxPdfSegmentLength);
  const start = limit.start + Number(splitsSurrogate(pageText, limit.start));
  const end = endBeforeCharacterCheck - Number(splitsSurrogate(pageText, endBeforeCharacterCheck));
  requireThat(start < end, 'PDF_RANGE_OUT_OF_BOUNDS', '指定 PDF 页段没有完整字符', 422);
  const actual = { start, end };
  const limitedBy = endBeforeCharacterCheck < limit.end ? 'budget'
    : start !== limit.start || end !== limit.end ? 'character-boundary' : null;
  return {
    ...metadata, page, range: actual, normalizer: parsed.normalizerVersion,
    coverage: { complete: limitedBy === null, limitedBy },
    reference: formatPdfSegmentReference(projectId, assetId, version, page, actual),
    text: pageText.slice(start, end),
  };
}
