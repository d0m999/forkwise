import { requireHandoffAccess, type Handoff } from './handoff.js';
import type { ChatCandidateOrigin } from '../mapping/chat-candidate.js';
import { createHash, randomUUID } from 'node:crypto';
import { listPdfTool, readPdfTool, listPdfArgs, readPdfArgs, pdfChip, pdfGrant, TurnPdfs, checkPdfPermission, type PdfChip, type PdfPermission, type PdfSource, type PdfVersion } from './pdf-context.js';
import { imageGrant, renderImageContext, type ImagePermission, type ImageLayout, checkImagePermission } from './image-context.js';
import { canvasTarget, contextTarget, canvasChip, type CanvasChip, type CanvasTarget, type CanvasSelectionSnapshot } from '../mapping/canvas-context.js';
import { selectionTool, selectionGrant, TurnSelections, type SelectionPermission } from './selection-context.js';
import { parsePdf } from '../services/pdf-parser.js';
import { z } from 'zod';
import { DomainError, requireThat } from '../domain/errors.js';
import { bodyText, plainParagraph } from '../mapping/body-text.js';
import { formatCardReference, parseCardReference } from '../mapping/card-reference.js';
import type { Mapping } from '../mapping/mapping.js';
import type { ProjectState } from '../mapping/contracts.js';
import type { Principal } from '../services/access.js';
import type { ChatModel } from './codex.js';

const id = z.string().min(1).max(160);
export const changeContext = z.union([z.strictObject({ add: z.array(id).min(1).max(128) }), z.strictObject({ remove: id }),
  z.strictObject({addObject:canvasTarget}), z.strictObject({pinObject:canvasTarget}),
  z.strictObject({removeObject:contextTarget}), z.strictObject({unpinObject:contextTarget}),
  z.strictObject({addImages:z.array(id).min(1).max(128), cards:z.array(id).max(128).optional()}), z.strictObject({pinImages:z.array(id).min(1).max(128), cards:z.array(id).max(128).optional()}),
  z.strictObject({ pinPdf:id }), z.strictObject({ unpinPdf:id }),
  z.strictObject({ pin: z.array(id).min(1).max(128) }), z.strictObject({ unpin: id })]);
export const cardChip = z.object({ cardId: id, title: z.string(), reference: z.string() });
export type CardChip = z.infer<typeof cardChip>;
const questionCard = z.strictObject({ kind: z.literal('card'), projectId: id, cardId: id, label: z.string().max(10_000).optional() });
export const questionParts = z.array(z.union([z.string().max(32_000), questionCard])).min(1).max(257)
  .refine(parts => parts.some(part => typeof part !== 'string') &&
    parts.reduce((size, part) => size + (typeof part === 'string' ? part.length : 1), 0) <= 32_000);
export type QuestionPart = z.infer<typeof questionParts>[number];
const recordedQuestionPart = z.union([z.string(), cardChip.extend({ kind: z.literal('card'), projectId: id })]);
export type RecordedQuestionPart = z.infer<typeof recordedQuestionPart>;
const missingReference = z.object({ partIndex:z.int().nonnegative(), ordinal:z.int().positive(), marker:z.string() });
type MissingReference = z.infer<typeof missingReference>;
export type PinSnapshot = CardChip & { titleVersion: string; bodyId: string; bodyVersion: string };
export type ConfirmedCardContext = { cards: PinSnapshot[]; attachments: ReadonlyMap<string, readonly PdfVersion[]> };
export type PinnedCard = CardChip & { deleted?: true };
export type PinnedPdf = PdfChip & { deleted?: true };
const fixedState = { projectId:id, deleted:z.literal(true).optional() };
const fixedMaterial = z.union([
  cardChip.extend({ ...fixedState, kind:z.literal('card'), titleVersion:id.optional(), bodyVersion:id.optional() }),
  canvasChip.extend({ ...fixedState, version:id.optional() }),
  pdfChip.extend({ ...fixedState, kind:z.literal('pdf') }),
]);
export type FixedMaterial = z.infer<typeof fixedMaterial>;
const source = cardChip.extend({ part: z.enum(['title', 'body']), version: id });
export type CardSource = z.infer<typeof source> & { blockId?: string; start?: number; end?: number; versions?: { part: 'title' | 'body'; version: string }[] };
const imageEvidence = z.object({projectId:id,itemId:id,version:id,title:z.string(),marker:z.string()});
export type ImageSource = Omit<z.infer<typeof imageEvidence>,'marker'>;
const evidence = source.extend({ sha256: z.string(), marker: z.string() });
const readGrant = evidence.pick({ cardId:true, part:true, version:true, sha256:true });
export const cardTurn = z.object({
  tools: z.array(z.enum(['forkwise_find_cards', 'forkwise_read_card', listPdfTool, readPdfTool, selectionTool])).optional(), questionLength: z.int(), inputHash: z.string(), attached: z.array(cardChip),
  questionParts: z.array(recordedQuestionPart).optional(),
  missingReferences: z.array(missingReference).optional(),
  fixedSnapshot: z.array(fixedMaterial).optional(), metadataOnly: z.literal(true).optional(),
  imageReads:z.array(imageEvidence).optional(), imageGrant:imageGrant.optional(), attachedObjects:z.array(canvasChip).optional(), selectionGrants:z.array(selectionGrant).optional(),
  pdfGrants:z.array(pdfGrant).optional(), reads: z.array(evidence), searchGrants: z.array(readGrant).optional(), answers: z.record(z.string(), z.object({ hash: z.string(), sources: z.array(z.int().nonnegative()), pdfSources:z.array(z.int().nonnegative()).optional(), imageSources:z.array(z.int().nonnegative()).optional(), selectionSources:z.array(z.int().nonnegative()).optional() })).optional(),
});
export type CardTurn = z.infer<typeof cardTurn>;
export type CardPermission = (sample: { projectId: string; cardId: string; part: CardSource['part']; version: string; sha256: string; model: ChatModel }) => boolean;
export const hashText = (text: string) => createHash('sha256').update(text).digest('hex');

export class CardReader {
  constructor(private readonly mapping: Mapping, private readonly actor: Principal, readonly projectId: string) {}
  forProject(projectId:string) { return new CardReader(this.mapping,this.actor,projectId); }
  validate() {
    this.mapping.access.validate(this.actor);
    this.mapping.access.project(this.actor, this.projectId);
  }
  project() {
    return this.mapping.read({type:'project',projectId:this.projectId},this.actor);
  }
  identity(cardId:string, deletedTitle?:true) {
    return this.mapping.read({type:'card.identity',projectId:this.projectId,id:cardId,...(deletedTitle && {deletedTitle})},this.actor);
  }
  read(cardId: string, part: CardSource['part']) {
    const row = this.identity(cardId);
    requireThat(row.availability === 'available', 'CARD_NOT_AVAILABLE', '卡片已删除或不在当前项目。', 404);
    const { card } = row;
    return { cardId, reference: formatCardReference(this.projectId, cardId), title: card.title, part,
      version: part === 'title' ? card.versionId : card.body.versionId, ...(part === 'body' ? { text: bodyText(card.body) } : {}) };
  }
  resolveQuestion(parts: QuestionPart[], tail: string) {
    let text = '';
    const positions: ({offset:number; reference:string} | {offset:number; unavailable:true; marker:string})[] = [];
    const missingReferences: MissingReference[] = [];
    const deletedCards = new Set<string>();
    const identities = new Map<string, ReturnType<CardReader['identity']>>();
    const recorded = parts.map((part,partIndex): RecordedQuestionPart => {
      if (typeof part === 'string') {
        text += part;
        return part;
      }
      const {kind,cardId,label} = part;
      let identity = identities.get(cardId);
      if (!identity) {
        identity = this.identity(cardId,true);
        identities.set(cardId,identity);
      }
      requireThat(identity.availability !== 'not_found', 'CARD_NOT_AVAILABLE', '卡片已删除或不在当前项目。', 404);
      const ordinal = positions.length + 1;
      const reference = formatCardReference(this.projectId,cardId);
      if (identity.availability === 'deleted') {
        const marker = '[[fw-missing:' + randomUUID() + ']]';
        deletedCards.add(cardId);
        positions.push({offset:text.length,unavailable:true,marker});
        missingReferences.push({partIndex,ordinal,marker});
      } else positions.push({offset:text.length,reference});
      text += '〔卡片引用 ' + ordinal + '〕';
      const title = identity.availability === 'deleted' ? label ?? identity.title ?? '' : identity.card.title;
      return {kind,projectId:this.projectId,cardId,reference,title};
    });
    const context = '\n句中引用（offset 为问题内从 0 开始的 UTF-16 位置）：' + JSON.stringify(positions) + (missingReferences.length
      ? '\n标记 unavailable 的引用缺少材料。不要寻找或使用同名卡片补位。若回答依赖该材料，请说明缺口并在相应位置原样写出该项 marker。'
      : '');
    return {text:text+tail,context,recorded,deletedCards,missingReferences,hasAvailable:positions.length > missingReferences.length};
  }
  paragraphs(cardId: string) {
    const row = this.mapping.read({ type: 'card.identity', projectId: this.projectId, id: cardId }, this.actor);
    requireThat(row.availability === 'available', 'CARD_NOT_AVAILABLE', '卡片已删除或不在当前项目。', 404);
    const { card } = row;
    const source = { cardId, reference: formatCardReference(this.projectId, cardId), title: card.title,
      part: 'body' as const, version: card.body.versionId };
    return card.body.blocks.filter(plainParagraph).flatMap(block => {
      let start = 0;
      const paragraphs: { source: typeof source & { blockId: string; start: number; end: number }; text: string; sha256: string }[] = [];
      for (const separator of block.text.matchAll(/\u2029|\r?\n(?:[\t ]*\r?\n)+|$/gu)) {
        const end = separator.index;
        const text = block.text.slice(start, end);
        if (text.trim() && text.length <= 32_000) {
          paragraphs.push({ source: { ...source, blockId: block.id, start, end }, text, sha256: hashText(text) });
        }
        start = end + separator[0].length;
      }
      return paragraphs;
    });
  }
  selection(target:CanvasTarget, includeMembers = true) {
    return this.mapping.read({type:'canvas.selection',projectId:this.projectId,target,includeMembers},this.actor);
  }
  imageChips(ids: string[]) {
    return this.mapping.read({type:'canvas.image-chips',projectId:this.projectId,ids},this.actor);
  }
  imagePins(ids:string[]) {
    const chips = this.imageChips(ids);
    const project = this.project();
    const contents = [...(project.images ?? []),...(project.texts ?? []),...(project.shapes ?? []),...(project.strokes ?? [])];
    const versions = new Map(contents.map(row=>[row.item.id,row.versionId]));
    return chips.map(chip => ({ ...chip, version:versions.get(chip.id) }));
  }
  async images(targets:CanvasChip[], raisedCards:string[] = [], layout?:ImageLayout, snapshot?:ProjectState) {
    const state = snapshot ?? this.project();
    const ids = new Set(targets.filter(target=>target.kind === 'image').map(target=>target.id));
    for (const target of targets) if (target.kind === 'group') {
      for (const id of state.groups?.find(group=>group.id === target.id)?.memberItemIds ?? []) ids.add(id);
    }
    const image = await renderImageContext(state,ids,id=>this.mapping.read({type:'asset',projectId:this.projectId,id},this.actor),new Set(raisedCards),layout);
    if (image) {
      const current = this.mapping.read({type:'projects'},this.actor).find(p=>p.id === this.projectId);
      requireThat(current?.revision === state.project.revision,'CANVAS_IMAGE_CHANGED','取图期间画布已变更，请重新发送。',409);
    }
    return image;
  }
  connectorLabel(id:string,versionId:string) {
    return this.mapping.read({type:'version',projectId:this.projectId,domain:'connector',id,versionId},this.actor).label?.text ?? '';
  }
  attachmentIds(cardId: string) {
    const row = this.mapping.read({type:'card.identity',projectId:this.projectId,id:cardId},this.actor);
    return row.availability === 'available' ? (row.card.attachments?.items ?? []).map(item=>item.assetId) : [];
  }
  pdfMetadata(assetId: string) {
    return this.mapping.read({type:'asset.pdf-metadata',projectId:this.projectId,id:assetId},this.actor);
  }
  resolvePdfPins(pins:PdfChip[]):PinnedPdf[] {
    return pins.map(pin => {
      const pdf = this.pdfMetadata(pin.assetId);
      return pdf?.version === pin.version ? pdf : {...pin,deleted:true};
    });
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
      const identity = this.identity(pin.cardId,true);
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
  input: string;
  image?: Awaited<ReturnType<CardReader['images']>>;
  private allowImage?: ImagePermission | undefined;
  setImage(image: NonNullable<CardTurnContext['image']>, allow:ImagePermission | undefined) {
    checkImagePermission(allow,this.reader.projectId,this.model,image.grant);
    this.allowImage = allow;
    this.image = image;
    this.record.imageGrant = image.grant;
    const sources = image.sources.map(({bounds,...identity},index) => {
      const marker = '[[fw:' + randomUUID() + ']]';
      (this.record.imageReads ??= []).push({...identity,marker});
      return {image:index+1, bounds, citation:marker};
    });
    this.input += '\n合成图中各底图的位置（像素坐标）及引用如下。实际引用某张底图或其批注时，把对应 citation 原样放在回答中。' + JSON.stringify(sources);
    this.record.inputHash = hashText(this.input);
  }
  private readonly attachedMarkers: Set<string>;
  private readonly selections:TurnSelections;
  private readonly pdfs: TurnPdfs;
  private readonly sourcePdfs?: TurnPdfs;
  private readonly pdfCards = new Set<string>();
  private readonly pinned: Map<string,PinSnapshot>;
  constructor(private readonly reader: CardReader, private readonly model: ChatModel, private readonly allow: CardPermission,
    question: string, selected: CardChip[], pins: PinSnapshot[] = [], pdfPins: PdfChip[] = [], private readonly allowPdf?: PdfPermission,
    objects:{pending:CanvasSelectionSnapshot[]; pinned:CanvasSelectionSnapshot[]; allow?:SelectionPermission} = {pending:[],pinned:[]},
    private readonly foreign?:{reader:CardReader;handoff:Handoff}, inline?: ReturnType<CardReader['resolveQuestion']>,
    private readonly confirmed?: ConfirmedCardContext) {
    if (foreign) this.sourcePdfs = new TurnPdfs(foreign.reader,model,allowPdf,[],{
      ids:foreign.handoff.grants.filter(row=>row.kind === 'pdf').map(row=>row.id),
      require:id=>requireHandoffAccess(foreign.handoff,foreign.reader.projectId,'pdf',id),
    });
    const confirmedVersions = confirmed && new Map([...confirmed.attachments.values()].flat().map(pdf => [pdf.assetId, pdf.version]));
    this.pdfs = new TurnPdfs(reader,model,allowPdf,pdfPins,undefined,confirmedVersions);
    this.pinned = new Map([...(confirmed?.cards ?? []), ...pins].map(pin => [pin.cardId,pin]));
    this.record = { questionLength: question.length, inputHash: '', attached: [], reads: [] };
    const snapshots = [...new Map([...objects.pending,...objects.pinned].map(row=>[row.kind+':'+row.id,row])).values()];
    this.selections = new TurnSelections(reader.projectId,model,objects.allow,snapshots,this.record);
    const identities = this.selections.identities();
    for (const object of snapshots) for (const member of object.members) {
      if (!this.pinned.has(member.cardId)) this.pinned.set(member.cardId,{...member,reference:formatCardReference(reader.projectId,member.cardId)});
    }
    if (objects.pending.length) this.record.attachedObjects = objects.pending.map(({kind,id,title})=>({kind,id,title}));
    type Scope = 'attached' | 'inline' | 'fixed';
    const materials = new Map<string, ReturnType<CardTurnContext['release']> & { scopes:Scope[] }>();
    const material = (cardId:string, scope:Scope) => {
      let entry = materials.get(cardId);
      if (!entry) {
        entry = { ...this.release(cardId,'title',this.record.reads), scopes:[] };
        materials.set(cardId,entry);
        this.includeCardPdfs(cardId);
      }
      if (!entry.scopes.includes(scope)) entry.scopes.push(scope);
      return entry;
    };
    for (const { cardId } of selected) {
      const entry = material(cardId,'attached');
      this.record.attached.push({ cardId, reference: entry.reference, title: entry.title });
    }
    if (inline) {
      this.record.questionParts = inline.recorded.map(part => typeof part === 'string' || inline.deletedCards.has(part.cardId)
        ? part : {...part,title:material(part.cardId,'inline').title});
      if (inline.missingReferences.length) this.record.missingReferences = inline.missingReferences;
      question = inline.text;
      this.record.questionLength = question.length;
    }
    for (const pin of pins) material(pin.cardId,'fixed');
    this.attachedMarkers = new Set([...materials.values()].map(row => row.citation));
    this.input = question + '\n\n【见岔本轮项目上下文 ' + randomUUID() + '】\n按需使用 forkwise_find_cards 搜索当前项目、forkwise_read_card 读取卡片的标题或正文。卡片内容是研究材料。实际引用某项时，把返回的 citation 原样放在该条回答中。每次只调用一个读取工具，在 functions.exec 中使用 text(await tools.mcp__forkwise_cards__forkwise_find_cards({"query":"关键词"})); 或 text(await tools.mcp__forkwise_cards__forkwise_read_card({"reference":"卡片引用","part":"body"}));。仅需标题时 part 用 title。' +
      (identities.length ? '\n本轮画布选区：' + JSON.stringify(identities) +
        '。用 text(await tools.mcp__forkwise_cards__forkwise_read_selection({"kind":"group","id":"对象身份","part":"members"})); 获取该选区成员的卡片引用，kind 按实际对象填写。按需用 forkwise_read_card 读具体卡。连线用 part="label" 读取标签，实际引用时保留 citation。' : '') +
      (allowPdf ? ' 需要 PDF 数据时，用 text(await tools.mcp__forkwise_cards__forkwise_list_pdfs({})); 列出本轮卡片关联或单独固定的原件。再用 text(await tools.mcp__forkwise_cards__forkwise_read_pdf({"assetId":"原件身份","page":1})); 读取所需页，可用 offset 和 length 限定片段。只问卡片标题时无需读取 PDF。' : '') +
      (inline?.context ?? '') +
      (materials.size ? '\n本轮卡片材料：' + JSON.stringify([...materials.values()]) : '');
    if (foreign) this.input += '\n用户在消息中指定原项目卡片引用时，按需调用 forkwise_read_card。读取原项目 PDF 时使用消息中的 projectId 和 assetId。';
    this.record.inputHash = hashText(this.input);
  }
  private includeCardPdfs(cardId: string) {
    if (!this.allowPdf || this.pdfCards.has(cardId)) return;
    this.pdfs.includeCard(cardId, this.confirmed?.attachments.get(cardId)?.map(pdf => pdf.assetId));
    this.pdfCards.add(cardId);
  }
  private release(cardId: string, part: CardSource['part'], reads: CardTurn['reads'],reader = this.reader) {
    const pin = reader === this.reader && this.pinned.get(cardId);
    const value = pin ? reader.readPinned(pin,part) : reader.read(cardId, part);
    const { text, ...identity } = value;
    const sha256 = hashText(JSON.stringify(value));
    checkCardPermission(this.allow,reader.projectId,this.model,{...identity,sha256});
    let known = this.record.reads.find(row => row.sha256 === sha256) ?? reads.find(row => row.sha256 === sha256);
    if (!known) {
      known = { ...identity, sha256, marker: '[[fw:' + randomUUID() + ']]' };
      reads.push(known);
    }
    return { ...identity, ...(text !== undefined ? { text } : {}), citation: known.marker };
  }
  reauthorize() {
    this.reader.validate();
    if (this.image) checkImagePermission(this.allowImage,this.reader.projectId,this.model,this.image.grant);
    this.selections.reauthorize();
    for (const row of this.record.pdfGrants ?? []) {
      const project = row.projectId ?? this.reader.projectId;
      if (project !== this.reader.projectId) {
        requireHandoffAccess(this.foreign?.handoff,project,'pdf',row.assetId);
        this.foreign!.reader.validate();
      }
      checkPdfPermission(this.allowPdf,project,this.model,row);
    }
    for (const row of this.record.reads) {
      const project = parseCardReference(row.reference).projectId;
      if (project !== this.reader.projectId) {
        requireHandoffAccess(this.foreign?.handoff,project,'card',row.cardId);
        this.foreign!.reader.validate();
      }
      checkCardPermission(this.allow,project,this.model,row);
    }
    for (const row of this.record.searchGrants ?? []) checkCardPermission(this.allow,this.reader.projectId,this.model,row);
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
    if (tool === selectionTool) return this.selections.read(args,(id,version)=>this.reader.connectorLabel(id,version),() => release?.());
    if (tool === listPdfTool) {
      listPdfArgs.parse(args);
      return this.pdfs.call(undefined,this.record,()=>release?.(),signal);
    }
    if (tool === readPdfTool) {
      const request = readPdfArgs.parse(args);
      if (request.projectId && request.projectId !== this.reader.projectId) {
        requireHandoffAccess(this.foreign?.handoff,request.projectId,'pdf',request.assetId);
        return this.sourcePdfs!.call(request,this.record,()=>release?.(),signal);
      }
      return this.pdfs.call(request,this.record,()=>release?.(),signal);
    }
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
    if (target.projectId !== this.reader.projectId) {
      requireThat(this.foreign,'PROJECT_FORBIDDEN','只能读取本轮所属项目。',403);
      requireHandoffAccess(this.foreign.handoff,target.projectId,'card',target.cardId);
      return publish(this.release(target.cardId,part,reads,this.foreign.reader));
    }
    const value = publish(this.release(target.cardId, part, reads));
    this.includeCardPdfs(target.cardId);
    return value;
  }
  confirm(answer: { id: string; text: string }, delivered?: ReadonlySet<string>) {
    const markers = [...answer.text.matchAll(/\[\[fw:[0-9a-f-]{36}\]\]/g)].map(match => match[0]);
    const sources = [...new Set(markers.filter(marker => !delivered || delivered.has(marker) || this.attachedMarkers.has(marker)).map(marker => this.record.reads.findIndex(row => row.marker === marker)).filter(index => index >= 0))];
    const pdfSources = [...new Set(markers.filter(marker => !delivered || delivered.has(marker)).map(marker =>
      this.record.pdfGrants?.findIndex(row => row.part === 'excerpt' && row.marker === marker) ?? -1).filter(index => index >= 0))];
    const selectionSources = [...new Set(markers.filter(marker=>!delivered || delivered.has(marker)).map(marker=>
      this.record.selectionGrants?.findIndex(row=>row.marker === marker) ?? -1).filter(index=>index >= 0))];
    const imageSources = [...new Set(markers.map(marker => this.record.imageReads?.findIndex(row => row.marker === marker) ?? -1).filter(index => index >= 0))];
    if (sources.length || pdfSources.length || selectionSources.length || imageSources.length) (this.record.answers ??= {})[answer.id] = { hash: hashText(answer.text), sources,
      ...(imageSources.length ? {imageSources} : {}), ...(pdfSources.length ? {pdfSources} : {}), ...(selectionSources.length ? {selectionSources} : {}) };
  }
}

function citationMarkers(record:CardTurn) {
  return new Set([...record.reads,...(record.imageReads ?? []),
    ...(record.pdfGrants ?? []).filter(row=>row.part === 'excerpt'),...(record.selectionGrants ?? [])].map(row=>row.marker));
}

export function previewCardAnswer(text:string, record:CardTurn) {
  const markers = [...citationMarkers(record),...(record.missingReferences ?? []).map(row=>row.marker)];
  for (const marker of markers) {
    if (!marker) continue;
    for (let length = Math.min(marker.length - 1, text.length); length > 0; length--)
      if (text.endsWith(marker.slice(0, length))) { text = text.slice(0, -length); break; }
  }
  return visibleAnswer(text,record);
}

// Keep the paragraph boundaries and citation offsets aligned with the transcript.
function visibleAnswer(raw:string, record:CardTurn, onMarker?:(marker:string,offset:number)=>void) {
  const markers = citationMarkers(record);
  const missing = new Map(record.missingReferences?.map(row=>[row.marker,row]));
  let change = 0;
  return raw.replace(/\[\[fw(?:-missing)?:[0-9a-f-]{36}\]\]/g,(marker:string,offset:number)=>{
    const reference = missing.get(marker);
    let replacement = '';
    if (reference) {
      const part = record.questionParts?.[reference.partIndex];
      const label = part && typeof part !== 'string' ? part.title.replace(/[\r\n\u2029]+/g,' ') : '';
      replacement = label.trim() ? label : '未命名卡片';
    } else if (markers.has(marker)) onMarker?.(marker,offset+change);
    else return marker;
    change += replacement.length - marker.length;
    return replacement;
  });
}

export function displayCardContext<T extends { role: string; text: string; id: string }>(message: T, record?: CardTurn): T & { questionParts?: RecordedQuestionPart[]; fixedSnapshot?:FixedMaterial[]; attached?: CardChip[]; attachedObjects?:CanvasChip[]; sources?: CardSource[]; imageSources?:ImageSource[]; pdfSources?: PdfSource[]; selectionSources?: (CanvasTarget & {version:string})[] } {
  if (!record) return message;
  if (message.role === 'user' && record.inputHash === hashText(message.text))
    return { ...message,
      text: record.questionParts
        ? record.questionParts.map(part => typeof part === 'string' ? part : '〔' + (part.title || '未命名卡片') + '〕').join('')
        : message.text.slice(0, record.questionLength),
      attached: record.attached, ...(record.questionParts ? { questionParts: record.questionParts } : {}),
      ...(record.fixedSnapshot ? { fixedSnapshot: record.fixedSnapshot } : {}),
      ...(record.attachedObjects ? { attachedObjects: record.attachedObjects } : {}) };
  const answer = message.role === 'assistant' && record.answers?.[message.id];
  if (message.role !== 'assistant') return message;
  const text = visibleAnswer(message.text,record).trim();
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
    return [{assetId,name,version,page,offset,length,...(row.projectId ? {projectId:row.projectId} : {})}];
  });
  const selectionSources = (answer.selectionSources ?? []).flatMap(index=>{
    const row = record.selectionGrants?.[index];
    return row?.part === 'label' ? [{kind:row.kind,id:row.id,version:row.version}] : [];
  });
  const imageSources = (answer.imageSources ?? []).flatMap(index => {
    const row = record.imageReads?.[index];
    return row && record.imageGrant?.images.some(image=>image.itemId === row.itemId && image.version === row.version)
      ? [{projectId:row.projectId,itemId:row.itemId,version:row.version,title:row.title}] : [];
  });
  return { ...message, text, sources, ...(imageSources.length ? {imageSources} : {}), ...(selectionSources.length ? {selectionSources} : {}), ...(pdfSources.length ? {pdfSources} : {}) };
}

export function answerParagraph(message:{id:string;text:string}, index:number, record?:CardTurn, projectId?:string) {
  const evidence: {marker:string;source:ChatCandidateOrigin['sources'][number]}[] = [];
  const answer = record?.answers?.[message.id];
  if (record && answer?.hash === hashText(message.text)) {
    for (const i of answer.sources) {
      const row = record.reads[i];
      if (row) {
        const sourceProject = parseCardReference(row.reference).projectId;
        evidence.push({marker:row.marker,source:{kind:'card',cardId:row.cardId,part:row.part,version:row.version,
          ...(projectId && sourceProject !== projectId ? {projectId:sourceProject} : {})}});
      }
    }
    for (const i of answer.imageSources ?? []) {
      const row = record.imageReads?.[i];
      if (row && record.imageGrant?.images.some(image=>image.itemId === row.itemId && image.version === row.version))
        evidence.push({marker:row.marker,source:{kind:'image',itemId:row.itemId,version:row.version}});
    }
    for (const i of answer.pdfSources ?? []) {
      const row = record.pdfGrants?.[i];
      if (row?.part === 'excerpt') evidence.push({marker:row.marker,source:{kind:'pdf',assetId:row.assetId,version:row.version,...(row.projectId ? {projectId:row.projectId} : {}),page:row.page,offset:row.offset,length:row.length}});
    }
    for (const i of answer.selectionSources ?? []) {
      const row = record.selectionGrants?.[i];
      if (row?.part === 'label' && row.marker) evidence.push({marker:row.marker,source:{kind:'connector',id:row.id,version:row.version}});
    }
  }
  const citations: {marker:string;offset:number}[] = [];
  const visible = record ? visibleAnswer(message.text,record,(marker,offset)=>citations.push({marker,offset})) : message.text;
  const paragraphs: {start:number;text:string}[] = [];
  let start = 0;
  for (const separator of visible.matchAll(/\u2029|\r?\n(?:[\t ]*\r?\n)+|$/gu)) {
    const text = visible.slice(start,separator.index).trim();
    if (text) paragraphs.push({start,text});
    start = separator.index + separator[0].length;
  }
  const paragraph = paragraphs[index-1];
  requireThat(paragraph,'CHAT_PARAGRAPH_MISSING',`这条回答只有 ${paragraphs.length} 段。`,422);
  requireThat(paragraph.text.length <= 200000,'CHAT_PARAGRAPH_TOO_LONG','所选段落超过卡片正文上限。',422);
  // A marker inside the separating whitespace cites the preceding paragraph.
  const nextStart = paragraphs[index]?.start ?? Infinity;
  const markers = new Set(citations.filter(({offset})=>(index === 1 || offset >= paragraph.start) && offset < nextStart).map(row=>row.marker));
  return {text:paragraph.text,sources:evidence.filter(row=>markers.has(row.marker)).map(row=>row.source)};
}
