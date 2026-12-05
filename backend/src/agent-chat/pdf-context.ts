import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { requireThat } from '../domain/errors.js';
import type { ChatModel } from './codex.js';
import type { CardReader } from './card-context.js';

export const listPdfTool = 'forkwise_list_pdfs', readPdfTool = 'forkwise_read_pdf';
export const listPdfArgs = z.strictObject({});
export const readPdfArgs = z.strictObject({projectId:z.string().min(1).max(160).optional(),assetId: z.string().min(1).max(160), page: z.int().positive(),
  offset: z.int().nonnegative().optional(), length: z.int().min(1).max(3000).optional()});
export const pdfChip = z.object({assetId:z.string().min(1).max(160), name:z.string(), version:z.string().regex(/^[a-f0-9]{64}$/)});
export type PdfChip = z.infer<typeof pdfChip>;
export type PdfVersion = Pick<PdfChip, 'assetId' | 'version'>;
const grant = pdfChip.extend({projectId:z.string().optional(),sha256:z.string()});
export const pdfGrant = z.discriminatedUnion('part', [
  grant.extend({part:z.literal('metadata')}),
  grant.extend({part:z.literal('excerpt'), page:z.int().positive(), offset:z.int().nonnegative(), length:z.int().positive(), marker:z.string()}),
]);
export type PdfGrant = z.infer<typeof pdfGrant>;
export type PdfSource = PdfChip & {projectId?:string;page:number; offset:number; length:number};
export type PdfPermission = (sample: Pick<PdfGrant,'assetId'|'part'|'version'|'sha256'> & {projectId:string;model:ChatModel}) => boolean;
export function checkPdfPermission(allow: PdfPermission | undefined, projectId: string, model: ChatModel, row: PdfGrant) {
  const { assetId, part, version, sha256 } = row;
  requireThat(allow?.({projectId,model,assetId,part,version,sha256}), 'CODEX_PDF_CONTEXT_BLOCKED', '此 PDF 原件内容尚未获准发送给本轮模型。', 403);
}

export class TurnPdfs {
  private readonly assets = new Map<string,string | undefined>();
  constructor(private readonly reader: CardReader, private readonly model: ChatModel,
    private readonly allow: PdfPermission | undefined, pinned: PdfChip[], private readonly foreign?:{ids:string[]; require:(id:string)=>void},
    private readonly confirmedVersions?: ReadonlyMap<string, string>) {
    for (const id of foreign?.ids ?? []) this.assets.set(id,undefined);
    for (const pin of pinned) this.assets.set(pin.assetId,pin.version);
  }
  includeCard(cardId: string, assetIds: readonly string[] = this.reader.attachmentIds(cardId)) {
    for (const assetId of assetIds)
      if (!this.assets.has(assetId)) this.assets.set(assetId,undefined);
  }
  async call(request:z.infer<typeof readPdfArgs> | undefined, record: {pdfGrants?: PdfGrant[] | undefined}, publish: () => void, signal = new AbortController().signal) {
    signal.throwIfAborted();
    this.reader.validate();
    const staged: PdfGrant[] = [];
    const metadata = (assetId: string) => {
      if (!this.assets.has(assetId)) return;
      this.foreign?.require(assetId);
      const item = this.reader.pdfMetadata(assetId);
      const value = this.foreign && item ? {...item,projectId:this.reader.projectId} : item;
      const version = this.confirmedVersions?.get(assetId) ?? this.assets.get(assetId);
      if (!value || (version && value.version !== version)) return;
      const row = {...value,part:'metadata' as const,sha256:createHash('sha256').update(JSON.stringify(item)).digest('hex')};
      if (!this.allow?.({projectId:this.reader.projectId,model:this.model,assetId,part:row.part,version:value.version,sha256:row.sha256})) return;
      return {value,row};
    };
    let result: PdfChip[] | (PdfChip & {page:number;offset:number;text:string;citation:string});
    if (!request) {
      const entries: PdfChip[] = [];
      for (const assetId of this.assets.keys()) {
        const authorized = metadata(assetId);
        if (authorized) { entries.push(authorized.value); staged.push(authorized.row); }
      }
      result = entries;
    } else {
      const {assetId,page,offset = 0,length = 1200} = request;
      const authorized = metadata(assetId);
      requireThat(authorized,'CODEX_PDF_CONTEXT_BLOCKED','原件不在本轮获准读取的范围。',403);
      const text = await this.reader.pdfExcerpt(authorized.value,page,offset,length,signal);
      signal.throwIfAborted();
      const value = {...authorized.value,page,offset,text};
      const {projectId:sourceProject,...content} = value as typeof value & {projectId?:string};
      const sha256 = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      const previous = record.pdfGrants?.find(row => row.part === 'excerpt' && row.sha256 === sha256 && row.projectId === sourceProject);
      const marker = previous?.part === 'excerpt' ? previous.marker : '[[fw:' + randomUUID() + ']]';
      const row = {...authorized.value,page,offset,length:text.length,part:'excerpt' as const,marker,sha256};
      checkPdfPermission(this.allow,this.reader.projectId,this.model,row);
      staged.push(authorized.row,row);
      result = {...value,citation:marker};
    }
    this.reader.validate();
    for (const row of staged) {
      this.foreign?.require(row.assetId);
      checkPdfPermission(this.allow,this.reader.projectId,this.model,row);
    }
    const prior = record.pdfGrants?.length ?? 0;
    for (const row of staged) {
      if (!record.pdfGrants?.some(item => item.part === row.part && item.sha256 === row.sha256 && item.projectId === row.projectId)) (record.pdfGrants ??= []).push(row);
    }
    try { publish(); } catch (error) { record.pdfGrants?.splice(prior); throw error; }
    return result;
  }
}
