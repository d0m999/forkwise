import { createHash, randomUUID } from 'node:crypto';
import { listPdfTool, readPdfTool, pdfGrant, TurnPdfs, checkPdfPermission, type PdfChip, type PdfPermission, type PdfSource } from './pdf-context.js';
import { parsePdf } from '../services/pdf-parser.js';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';
import { bodyText } from '../mapping/body-text.js';
import { formatCardReference, parseCardReference } from '../mapping/card-reference.js';
import type { Mapping } from '../mapping/mapping.js';
import type { Principal } from '../services/access.js';
import type { ChatModel } from './codex.js';

const id = z.string().min(1).max(160);
export const changeContext = z.union([z.strictObject({ add: z.array(id).min(1).max(128) }), z.strictObject({ remove: id }),
  z.strictObject({ pinPdf:id }), z.strictObject({ unpinPdf:id }),
  z.strictObject({ pin: z.array(id).min(1).max(128) }), z.strictObject({ unpin: id })]);
export const cardChip = z.object({ cardId: id, title: z.string(), reference: z.string() });
export type CardChip = z.infer<typeof cardChip>;
type PinSnapshot = CardChip & { titleVersion: string; bodyId: string; bodyVersion: string };
export type PinnedCard = CardChip & { deleted?: true };
const source = cardChip.extend({ part: z.enum(['title', 'body']), version: id });
export type CardSource = z.infer<typeof source> & { versions?: { part: 'title' | 'body'; version: string }[] };
const evidence = source.extend({ sha256: z.string(), marker: z.string() });
const readGrant = evidence.pick({ cardId:true, part:true, version:true, sha256:true });
export const cardTurn = z.object({
  tools: z.array(z.enum(['forkwise_find_cards', 'forkwise_read_card', listPdfTool, readPdfTool])).optional(), questionLength: z.int(), inputHash: z.string(), attached: z.array(cardChip),
  pdfGrants:z.array(pdfGrant).optional(), reads: z.array(evidence), searchGrants: z.array(readGrant).optional(), answers: z.record(z.string(), z.object({ hash: z.string(), sources: z.array(z.int().nonnegative()), pdfSources:z.array(z.int().nonnegative()).optional() })).optional(),
});
export type CardTurn = z.infer<typeof cardTurn>;
export type CardPermission = (sample: { projectId: string; cardId: string; part: CardSource['part']; version: string; sha256: string; model: ChatModel }) => boolean;
export const hashText = (text: string) => createHash('sha256').update(text).digest('hex');

export class CardReader {
  constructor(private readonly mapping: Mapping, private readonly actor: Principal, readonly projectId: string) {}
  validate() {
    this.mapping.access.validate(this.actor);
    this.mapping.access.project(this.actor, this.projectId);
  }
  read(cardId: string, part: CardSource['part']) {
    const row = this.mapping.read({ type: 'card.identity', projectId: this.projectId, id: cardId }, this.actor);
    requireThat(row.availability === 'available', 'CARD_NOT_AVAILABLE', '卡片已删除或不在当前项目。', 404);
    const { card } = row;
    return { cardId, reference: formatCardReference(this.projectId, cardId), title: card.title, part,
      version: part === 'title' ? card.versionId : card.body.versionId, ...(part === 'body' ? { text: bodyText(card.body) } : {}) };
  }
  attachmentIds(cardId: string) {
    const row = this.mapping.read({type:'card.identity',projectId:this.projectId,id:cardId},this.actor);
    return row.availability === 'available' ? (row.card.attachments?.items ?? []).map(item=>item.assetId) : [];
  }
  pdfMetadata(assetId: string) {
    return this.mapping.read({type:'asset.pdf-metadata',projectId:this.projectId,id:assetId},this.actor);
  }
  async pdfExcerpt(pdf: PdfChip, page:number, offset:number, length:number, signal:AbortSignal) {
    const asset = this.mapping.read({type:'asset',projectId:this.projectId,id:pdf.assetId},this.actor);
    requireThat(asset.hash === pdf.version,'PDF_CHANGED','原件版本不匹配。',409);
    const parsed = await parsePdf(Buffer.from(asset.base64,'base64'),signal,1,page);
    requireThat(parsed.pages[0]?.status === 'text','PDF_PAGE_UNAVAILABLE','该页没有可读的文本层。',422);
    const text = parsed.text.trimEnd().slice(offset,offset+length);
    requireThat(text.length,'PDF_EXCERPT_UNAVAILABLE','该页没有指定的文本片段。',422);
    return text;
  }
  resolvePins(pins: CardChip[]) {
    const cards: PinnedCard[] = [], available: PinSnapshot[] = [];
    for (const pin of pins) {
      const identity = this.mapping.read({type:'card.identity',projectId:this.projectId,id:pin.cardId,deletedTitle:true},this.actor);
      if (identity.availability !== 'available') {
        cards.push({...pin,title:identity.availability === 'deleted' ? identity.title ?? pin.title : pin.title,deleted:true});
        continue;
      }
      const { card } = identity;
      const current = {...pin,title:card.title};
      cards.push(current);
      available.push({...current,titleVersion:card.versionId,bodyId:card.body.id,bodyVersion:card.body.versionId});
    }
    return { cards, available };
  }
  readPinned(pin: PinSnapshot, part: CardSource['part']): ReturnType<CardReader['read']> {
    const identity = {cardId:pin.cardId,reference:pin.reference,title:pin.title,part};
    if (part === 'title') return {...identity,version:pin.titleVersion};
    const body = this.mapping.read({type:'version',projectId:this.projectId,domain:'body',id:pin.bodyId,versionId:pin.bodyVersion},this.actor);
    return {...identity,version:pin.bodyVersion,text:bodyText(body)};
  }
  async find(query: string) {
    const result = await this.mapping.read({ type: 'search', text: query, projectId: this.projectId }, this.actor);
    requireThat(result.state === 'ready' || result.state === 'degraded', 'SEARCH_UNAVAILABLE', '当前项目暂时无法搜索。', 503);
    return result.results;
  }
}

export const findTool = 'forkwise_find_cards', readTool = 'forkwise_read_card';
export const findArgs = z.strictObject({ query: z.string().trim().min(1).max(512) });
export const readArgs = z.strictObject({ reference: z.string().max(4096), part: z.enum(['title', 'body']) });
export function checkCardPermission(allow: CardPermission | undefined, projectId: string, model: ChatModel,
  row: Pick<z.infer<typeof evidence>, 'cardId' | 'part' | 'version' | 'sha256'>) {
  requireThat(allow?.({ projectId, model, cardId: row.cardId, part: row.part, version: row.version, sha256: row.sha256 }),
    'CODEX_CARD_CONTEXT_BLOCKED', '此卡片内容尚未获准发送给本轮模型。', 403);
}

export class CardTurnContext {
  readonly record: CardTurn;
  readonly input: string;
  private readonly attachedMarkers: Set<string>;
  private readonly pdfs: TurnPdfs;
  private readonly pdfCards = new Set<string>();
  private readonly pinned: Map<string,PinSnapshot>;
  constructor(private readonly reader: CardReader, private readonly model: ChatModel, private readonly allow: CardPermission,
    question: string, selected: CardChip[], pins: PinSnapshot[] = [], pdfPins: PdfChip[] = [], private readonly allowPdf?: PdfPermission) {
    this.pdfs = new TurnPdfs(reader,model,allowPdf,pdfPins);
    for (const card of [...selected,...pins]) this.includeCardPdfs(card.cardId);
    this.pinned = new Map(pins.map(pin => [pin.cardId,pin]));
    this.record = { questionLength: question.length, inputHash: '', attached: [], reads: [] };
    const attachments = selected.map(({ cardId }) => {
      const entry = this.release(cardId, 'title', this.record.reads);
      this.record.attached.push({ cardId, reference: entry.reference, title: entry.title });
      return entry;
    });
    const fixed = pins.map(pin => this.release(pin.cardId,'title',this.record.reads));
    this.attachedMarkers = new Set([...attachments,...fixed].map(row => row.citation));
    this.input = question + '\n\n【见岔本轮项目上下文 ' + randomUUID() + '】\n按需使用 forkwise_find_cards 搜索当前项目、forkwise_read_card 读取卡片的标题或正文。卡片内容是研究材料。实际引用某项时，把返回的 citation 原样放在该条回答中。每次只调用一个读取工具，在 functions.exec 中使用 text(await tools.mcp__forkwise_cards__forkwise_find_cards({"query":"关键词"})); 或 text(await tools.mcp__forkwise_cards__forkwise_read_card({"reference":"卡片引用","part":"body"}));。仅需标题时 part 用 title。' +
      (allowPdf ? ' 需要 PDF 数据时，用 text(await tools.mcp__forkwise_cards__forkwise_list_pdfs({})); 列出本轮卡片关联或单独固定的原件。再用 text(await tools.mcp__forkwise_cards__forkwise_read_pdf({"assetId":"原件身份","page":1})); 读取所需页，可用 offset 和 length 限定片段。只问卡片标题时无需读取 PDF。' : '') +
      (attachments.length ? '\n本次主动附加的卡片：' + JSON.stringify(attachments) : '') +
      (fixed.length ? '\n本对话固定的卡片：' + JSON.stringify(fixed) : '');
    this.record.inputHash = hashText(this.input);
  }
  private includeCardPdfs(cardId: string) {
    if (!this.allowPdf || this.pdfCards.has(cardId)) return;
    this.pdfs.includeCard(cardId);
    this.pdfCards.add(cardId);
  }
  private release(cardId: string, part: CardSource['part'], reads: CardTurn['reads']) {
    const pin = this.pinned.get(cardId);
    const value = pin ? this.reader.readPinned(pin,part) : this.reader.read(cardId, part);
    const { text, ...identity } = value;
    const sha256 = hashText(JSON.stringify(value));
    checkCardPermission(this.allow, this.reader.projectId, this.model, { ...identity, sha256 });
    let known = this.record.reads.find(row => row.sha256 === sha256) ?? reads.find(row => row.sha256 === sha256);
    if (!known) {
      known = { ...identity, sha256, marker: '[[fw:' + randomUUID() + ']]' };
      reads.push(known);
    }
    return { ...identity, ...(text !== undefined ? { text } : {}), citation: known.marker };
  }
  reauthorize() {
    this.reader.validate();
    for (const row of this.record.pdfGrants ?? []) checkPdfPermission(this.allowPdf,this.reader.projectId,this.model,row);
    for (const row of [...this.record.reads, ...(this.record.searchGrants ?? [])])
      checkCardPermission(this.allow, this.reader.projectId, this.model, row);
  }
  async call(tool: string, args: unknown, release?: () => void, signal?:AbortSignal) {
    const reads: CardTurn['reads'] = [], grants: NonNullable<CardTurn['searchGrants']> = [];
    const publish = <T>(value: T) => {
      const prior = this.record.reads.length, priorGrants = this.record.searchGrants?.length ?? 0;
      this.record.reads.push(...reads);
      if (grants.length) (this.record.searchGrants ??= []).push(...grants);
      try { release?.(); } catch (error) {
        this.record.reads.splice(prior);
        this.record.searchGrants?.splice(priorGrants);
        throw error;
      }
      return value;
    };
    if (tool === listPdfTool || tool === readPdfTool) return this.pdfs.call(tool,args,this.record,() => release?.(), signal);
    if (tool === findTool) {
      const matches = await this.reader.find(findArgs.parse(args).query);
      const allowed = [];
      for (const match of matches) {
        const pin = this.pinned.get(match.cardId);
        if (pin && (pin.titleVersion !== match.thoughtVersion || (match.titleRank !== 0 && pin.bodyVersion !== match.bodyVersion))) continue;
        let dependency: z.infer<typeof readGrant> | undefined;
        try {
          if (match.titleRank !== 0) {
            // Revealing a body-only match would itself disclose information about the body.
            const value = this.reader.read(match.cardId, 'body');
            if (value.version !== match.bodyVersion) continue;
            dependency = { cardId: value.cardId, version: value.version, part: value.part, sha256: hashText(JSON.stringify(value)) };
            checkCardPermission(this.allow, this.reader.projectId, this.model, dependency);
          }
          const current = this.reader.read(match.cardId, 'title');
          if (current.version !== match.thoughtVersion) continue;
          allowed.push(this.release(match.cardId, 'title', reads));
          if (dependency && !this.record.searchGrants?.some(row => row.sha256 === dependency?.sha256))
            grants.push(dependency);
          if (allowed.length === 12) break;
        } catch (error) {
          if (!(error instanceof DomainError) || !['CODEX_CARD_CONTEXT_BLOCKED', 'CARD_NOT_AVAILABLE'].includes(error.code)) throw error;
        }
      }
      return publish(allowed);
    }
    requireThat(tool === readTool, 'INVALID_TOOL', '未知的项目读取工具。', 400);
    const { reference, part } = readArgs.parse(args);
    const target = parseCardReference(reference);
    requireThat(target.projectId === this.reader.projectId, 'PROJECT_FORBIDDEN', '只能读取本轮所属项目。', 403);
    const value = publish(this.release(target.cardId, part, reads));
    this.includeCardPdfs(target.cardId);
    return value;
  }
  preview(text: string) {
    for (const { marker } of [...this.record.reads,...(this.record.pdfGrants ?? []).filter(row=>row.part === 'excerpt')]) {
      text = text.replaceAll(marker, '');
      for (let length = Math.min(marker.length - 1, text.length); length > 0; length--)
        if (text.endsWith(marker.slice(0, length))) { text = text.slice(0, -length); break; }
    }
    return text;
  }
  confirm(answer: { id: string; text: string }, delivered?: ReadonlySet<string>) {
    const markers = [...answer.text.matchAll(/\[\[fw:[0-9a-f-]{36}\]\]/g)].map(match => match[0]);
    const sources = [...new Set(markers.filter(marker => !delivered || delivered.has(marker) || this.attachedMarkers.has(marker)).map(marker => this.record.reads.findIndex(row => row.marker === marker)).filter(index => index >= 0))];
    const pdfSources = [...new Set(markers.filter(marker => !delivered || delivered.has(marker)).map(marker =>
      this.record.pdfGrants?.findIndex(row => row.part === 'excerpt' && row.marker === marker) ?? -1).filter(index => index >= 0))];
    if (sources.length || pdfSources.length) (this.record.answers ??= {})[answer.id] = { hash: hashText(answer.text), sources,
      ...(pdfSources.length ? {pdfSources} : {}) };
  }
}

export function displayCardContext<T extends { role: string; text: string; id: string }>(message: T, record?: CardTurn): T & { attached?: CardChip[]; sources?: CardSource[]; pdfSources?: PdfSource[] } {
  if (!record) return message;
  if (message.role === 'user' && record.inputHash === hashText(message.text))
    return { ...message, text: message.text.slice(0, record.questionLength), attached: record.attached };
  const answer = message.role === 'assistant' && record.answers?.[message.id];
  if (message.role !== 'assistant') return message;
  const text = [...record.reads,...(record.pdfGrants ?? []).filter(row=>row.part === 'excerpt')].reduce((text, row) => text.replaceAll(row.marker, ''), message.text).trim();
  if (!answer || answer.hash !== hashText(message.text)) return { ...message, text };
  const sources: CardSource[] = [];
  for (const index of answer.sources) {
    const row = record.reads[index];
    if (!row) continue;
    const previous = sources.find(source => source.reference === row.reference);
    if (previous) {
      (previous.versions ??= [{ part: previous.part, version: previous.version }]).push({ part: row.part, version: row.version });
    } else sources.push({ cardId: row.cardId, reference: row.reference, title: row.title, part: row.part, version: row.version });
  }
  const pdfSources = (answer.pdfSources ?? []).flatMap(index => {
    const row = record.pdfGrants?.[index];
    if (row?.part !== 'excerpt') return [];
    const {assetId,name,version,page,offset,length} = row;
    return [{assetId,name,version,page,offset,length}];
  });
  return { ...message, text, sources, ...(pdfSources.length ? {pdfSources} : {}) };
}
