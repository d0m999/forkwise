import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { answerParagraph, CardReader, CardTurnContext, checkCardPermission, displayCardContext, findTool, hashText, previewCardAnswer, readTool, type CardPermission } from '../src/agent-chat/card-context.js';
import { projectDisclosureMaterial } from '../src/agent-chat/disclosure.js';
import { pdf } from './fixtures/pdf.js';
import { TurnPdfs, type PdfPermission } from '../src/agent-chat/pdf-context.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import type { ReadQuery } from '../src/mapping/read-contracts.js';
import { openMapping } from '../src/mapping/storage.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const model = 'gpt-6-luna';
function fixture() {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'fw-card-context-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const mapping = openMapping(dir, { defaultProjectParent: join(dir, 'projects') });
  cleanup.push(() => mapping.close());
  const token = mapping.access.issue('human', ['*']), owner = mapping.access.authenticate(token);
  for (const projectId of ['a', 'b']) {
    mapping.execute({ type: 'project.create', projectId, commandId: randomUUID(), expected: null,
      payload: { name: projectId, workspaceDirectory: { mode: 'default' } } }, owner);
    for (const id of [projectId+'1', projectId+'2']) mapping.execute({ type: 'thought.create', commandId: randomUUID(), projectId, expected: null,
      payload: { id, title: id+'合成财报', text: id+'合成业务数据', x: 20, y: 30 } }, owner);
  }
  const reader = new CardReader(mapping, owner, 'a');
  return { mapping, dir, reader, token, owner };
}

it('当前项目查未附加卡片，发送标题及正文分别核验所读版本，引用逐回答去重', async () => {
  const { reader, mapping, owner } = fixture();
  const selected = reader.read('a1', 'title');
  const context = new CardTurnContext(reader, model, sample => sample.projectId === 'a' && sample.model === model, '查另一张财报', [selected]);
  expect(context.input).toContain(selected.reference);
  expect(context.input).not.toContain('合成业务数据');
  const found = await context.call(findTool, { query: 'a2合成财报' });
  expect(found).toEqual([expect.objectContaining({ cardId:'a2', part:'title' })]);
  const title = context.record.reads.find(row => row.cardId === 'a2')!;
  const actual = reader.read('a2', 'body');
  const result = await context.call(readTool, { reference: actual.reference, part: 'body' });
  expect(result).toMatchObject(actual);
  expect(context.record.reads.at(-1)!.sha256).toBe(hashText(JSON.stringify(actual)));
  const body = context.record.reads.at(-1)!;
  const attached = context.record.reads[0]!;
  const local = {id:'local-answer',role:'assistant',text:'本地核对' + title.marker + body.marker + attached.marker};
  context.confirm(local,new Set([body.marker]));
  expect(displayCardContext(local,context.record)).toMatchObject({text:'本地核对',sources:[
    {cardId:'a2',part:'body',version:body.version},{cardId:'a1',part:'title',version:attached.version},
  ]});
  expect(displayCardContext({...local,text:'不同回答'+body.marker},context.record).sources).toBeUndefined();
  const message = { id:'answer', role:'assistant', text:'本轮来源' + title.marker + body.marker };
  context.confirm(message);
  const readback = displayCardContext(message, context.record);
  expect(readback.text).toBe('本轮来源');
  expect(readback.sources).toEqual([expect.objectContaining({ cardId:'a2', versions:[
    { part:'title', version:title.version }, { part:'body', version:body.version }] })]);
  expect(displayCardContext({id:'unrelated',role:'assistant',text:'没有项目引用'}, context.record).sources).toBeUndefined();
  expect(displayCardContext({ ...message, text:'原生端已改变的回答'+body.marker }, context.record).sources).toBeUndefined();
  const user = displayCardContext({id:'user',role:'user',text:context.input}, context.record);
  expect(user).toMatchObject({ text:'查另一张财报', attached:[{cardId:'a1'}] });
  expect(() => checkCardPermission(sample => sample.model === model, 'a', 'gpt-6.1-terra', body)).toThrow();
  await expect(context.call(readTool,{reference:'forkwise:card/b/b1',part:'body'})).rejects.toMatchObject({code:'PROJECT_FORBIDDEN'});
  const limited = new CardTurnContext(reader, model, sample => sample.part === 'title', '只查标题', []);
  await expect(limited.call(readTool,{reference:actual.reference,part:'body'})).rejects.toMatchObject({code:'CODEX_CARD_CONTEXT_BLOCKED'});
  const partial = new CardTurnContext(reader, model, sample => sample.cardId === 'a2' && sample.part === 'title','查合成财报', []);
  expect(await partial.call(findTool,{query:'合成财报'})).toEqual([expect.objectContaining({cardId:'a2'})]);
  expect(await partial.call(findTool,{query:'合成业务数据'})).toEqual([]);
  expect(partial.record.reads.map(row => [row.cardId,row.part])).toEqual([['a2','title']]);
  const state = mapping.read({type:'card.identity',projectId:'a',id:'a2'},owner);
  if (state.availability !== 'available') throw new Error();
  mapping.execute({ type:'body.edit',projectId:'a',commandId:randomUUID(),expected:state.card.body.versionId,
    payload:{id:'a2',text:'修订后的合成数值'} },owner);
  expect(reader.read('a2','body').version).not.toBe(body.version);
  expect(readback.sources?.[0]?.versions?.[1]?.version).toBe(body.version);
});

it('正式入口仅显式添加，可逐项移除；G4 拦截后保留，退出清空本次提问', async () => {
  const { dir,mapping,token } = fixture();
  const chatDir = openAgentChatDirectory(dir);
  const host = { projectDirectory: (id:string) => mapping.projectDirectory(id) };
  const chat = new AgentChat(chatDir, 'test', host);
  cleanup.push(() => chat.close());
  const origin = 'http://127.0.0.1:20176';
  const app = createWorkspaceApp(mapping, origin, () => new Response(), chat);
  const a = chat.create('a'), other = chat.create('a');
  const request = (route:string, body:object, auth=token) => app.request(origin+'/api/agent-chat/conversations/'+a.id+route, {
    method:'POST',headers:{Origin:origin, Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify(body) });
  const route = '/context?projectId=a';
  expect((await chat.get(a.id,'a')).pendingCards).toEqual([]);
  expect((await request(route,{addImages:['missing-image-item']})).status).toBe(404);
  expect((await request(route,{add:['b1']})).status).toBe(404);
  expect((await request(route,{add:['a1']},mapping.access.issue('human',['b']))).status).toBe(403);
  expect((await request(route,{add:['a1','a2','a1']})).status).toBe(200);
  expect((await chat.get(a.id,'a')).pendingCards?.map(row=>row.cardId)).toEqual(['a1','a2']);
  expect((await chat.get(other.id,'a')).pendingCards).toEqual([]);
  expect((await request(route,{remove:'a1'})).status).toBe(200);
  expect((await request('/turns?projectId=a',{text:'合成问题'})).status).toBe(403);
  expect((await chat.get(a.id,'a')).pendingCards?.map(row=>row.cardId)).toEqual(['a2']);
  await chat.close();
  const next = new AgentChat(chatDir,'test',host);
  cleanup.push(() => next.close());
  expect((await next.get(a.id,'a')).pendingCards).toEqual([]);
});

it('分别引用和临时加入的确认卡保留原正文，确认成员只看到已捕获的附件', async () => {
  const { mapping, owner, reader } = fixture(), projectId = 'a';
  function attachPdf(cardId: string, assetId: string) {
    const card = reader.project().cards.find(row => row.id === cardId)!;
    mapping.execute({ type: 'asset.save', projectId, commandId: randomUUID(), expected: null,
      payload: { id: assetId, name: assetId + '.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-test-' + assetId).toString('base64'), kind: 'file' } }, owner);
    mapping.execute({ type: 'card.attachment.add', projectId, commandId: randomUUID(), expected: { attachments: card.attachments?.versionId ?? null },
      payload: { id: cardId, assetId, name: assetId + '.pdf' } }, owner);
  }
  attachPdf('a2', 'original-member-pdf');
  const snapshot = reader.project();
  const a1 = snapshot.cards.find(card => card.id === 'a1')!, a2 = snapshot.cards.find(card => card.id === 'a2')!;
  const card = reader.read('a1', 'title');
  const inline = reader.resolveQuestion(['请读', { kind: 'card', projectId, cardId: 'a1' }], '');
  const context = new CardTurnContext(reader, model, () => true, '请读', [card], [], [], () => true, {
    pending: [{ kind: 'group', id: 'selected-group', title: '合成分组', version: 'group-version', members: [{
      cardId: a2.id, title: a2.title, titleVersion: a2.versionId, bodyId: a2.body.id, bodyVersion: a2.body.versionId,
    }] }], pinned: [], allow: () => true,
  }, undefined, inline, {
    cards: [{ cardId: a1.id, title: a1.title, reference: card.reference, titleVersion: a1.versionId,
      bodyId: a1.body.id, bodyVersion: a1.body.versionId }],
    attachments: new Map([[a1.id, []], [a2.id, [reader.pdfMetadata('original-member-pdf')!]]]),
  });
  const originalBody = reader.read(a1.id, 'body');
  mapping.execute({ type: 'body.edit', projectId, commandId: randomUUID(), expected: a1.body.versionId,
    payload: { id: a1.id, text: 'replacementonlyxyz' } }, owner);
  attachPdf('a2', 'late-member-pdf');
  expect(reader.read(a1.id, 'body').text).toBe('replacementonlyxyz');
  expect(await context.call(findTool, { query: 'replacementonlyxyz' })).toEqual([]);
  expect(await context.call(readTool, { reference: card.reference, part: 'body' })).toMatchObject(originalBody);
  await context.call(readTool, { reference: reader.read('a2', 'title').reference, part: 'title' });
  expect(await context.call('forkwise_list_pdfs', {})).toEqual([expect.objectContaining({ assetId: 'original-member-pdf' })]);
  expect(context.record.fixedSnapshot).toBeUndefined();
});

it('已确认的 PDF 在撤销粘贴后同 ID 重建时不能列出或读取替代文件', async () => {
  const { mapping, owner, reader } = fixture(), projectId = 'a';
  const source = reader.project().cards[0]!;
  const original = pdf(['Confirmed PDF V1']).toString('base64');
  const replacement = pdf(['Unconfirmed PDF V2']).toString('base64');
  mapping.execute({ type: 'canvas.paste', commandId: randomUUID(), projectId, expected: null, payload: {
    translation: { x: 40, y: 40 }, connectors: [],
    library: { tags: [], assets: [{ id: 'clipboard-pdf', name: '合成.pdf', mime: 'application/pdf', base64: original, kind: 'file' }] },
    objects: [{ kind: 'card', copyId: 'pasted-pdf-card', stack: 1, title: '带合成附件', blocks: source.body.blocks, pose: source.item.pose,
      tagIds: null, appearance: null, attachments: [{ id: 'clip-attachment', assetId: 'clipboard-pdf', name: '合成.pdf' }] }],
  } }, owner);
  const afterPaste = reader.project();
  const pasted = afterPaste.cards.find(card => card.id === 'pasted-pdf-card')!;
  const assetId = pasted.attachments!.items[0]!.assetId;
  const captured = reader.pdfMetadata(assetId)!;
  const turn = new TurnPdfs(reader, model, () => true, [], undefined, new Map([[assetId, captured.version]]));
  turn.includeCard(pasted.id);
  expect(await turn.call(undefined, {}, () => {})).toEqual([captured]);
  expect(await turn.call({ assetId, page: 1 }, {}, () => {})).toMatchObject({ text: 'Confirmed PDF V1', version: captured.version });
  mapping.execute({ type: 'history.undo', projectId, commandId: randomUUID(), expected: afterPaste.project.revision, payload: {} }, owner);
  expect(reader.pdfMetadata(assetId)).toBeNull();
  mapping.execute({ type: 'asset.save', projectId, commandId: randomUUID(), expected: null,
    payload: { id: assetId, name: '合成.pdf', mime: 'application/pdf', base64: replacement, kind: 'file' } }, owner);
  expect(reader.pdfMetadata(assetId)?.version).not.toBe(captured.version);
  mapping.execute({ type: 'card.attachment.add', projectId, commandId: randomUUID(), expected: { attachments: null },
    payload: { id: source.id, assetId, name: '合成.pdf' } }, owner);
  turn.includeCard(source.id);
  expect(await turn.call(undefined, {}, () => {})).toEqual([]);
  await expect(turn.call({ assetId, page: 1 }, {}, () => {})).rejects.toMatchObject({ code: 'CODEX_PDF_CONTEXT_BLOCKED' });
  const independent = new TurnPdfs(reader, model, () => true, []);
  independent.includeCard(source.id);
  expect(await independent.call({ assetId, page: 1 }, {}, () => {})).toMatchObject({ text: 'Unconfirmed PDF V2' });
});

it('已确认的工具历史按线程、参数、返回片段和首次使用回合核验，混入额外调用则拒绝', async () => {
  const { verifyCardToolRecords } = await import('../src/agent-chat/rollout-card-tools.js');
  const { verifiedTextPayload } = await import('../src/agent-chat/rollout-text.js');
  const turnId = randomUUID(), prior = randomUUID(), threadId = randomUUID();
  const previous = [{server_name:'forkwise_cards',tool_name:findTool,first_turn_id:prior}];
  const meta = {history_sequence:10,sampled_through_sequence:9,client_authored:false,model_search_state:'unused'};
  const timestamp = '2026-11-28T08:30:00Z';
  const args = {reference:'forkwise:card/a/a1',part:'body'}, result = {content:[{type:'text' as const,text:'合成片段'}]};
  const receipt = {tool:readTool, args, result, callId:'exec-one', itemId:'fc_12', confirmed:true,citations:[]} as const;
  const call = {type:'response_item',timestamp,metadata:meta,payload:{
    type:'custom_tool_call',id:'fc_12',status:'completed',call_id:'call_12',name:'exec',namespace:'functions',
    input:'text(await tools.mcp__forkwise_cards__forkwise_read_card('+JSON.stringify(args)+'));',
    internal_chat_message_metadata_passthrough:{turn_id:turnId}}};
  const completed = {type:'event_msg',timestamp,payload:{type:'item_completed',thread_id:threadId,turn_id:turnId,
    started_at_ms:1,completed_at_ms:2,item:{type:'McpToolCall',id:'exec-one',server:'forkwise_cards',tool:readTool,
      arguments:args,status:'completed',readOnlyHint:true,result,duration:{secs:0,nanos:90}}}};
  const sources = [...previous,{server_name:'forkwise_cards',tool_name:readTool,first_turn_id:turnId}];
  const output = {type:'response_item',timestamp,
    metadata:{...meta,fallback_token_limit_override:12000,mcp_attribution:{status:'complete',sources}},
    payload:{type:'custom_tool_call_output',id:'ctco_01900000-0000-7000-8000-000000000001',call_id:'call_12',
      internal_chat_message_metadata_passthrough:{turn_id:turnId,create_time:1},
      output:[{type:'input_text',text:'Script completed\nWall time 0.3 seconds\nOutput:\n'},{type:'input_text',text:JSON.stringify(result)}]}};
  const verify = () => verifyCardToolRecords(threadId,turnId,[receipt],previous);
  const exact = verify();
  expect([call,completed,output].map(exact)).toEqual([true,true,true]);
  expect(exact.complete()).toBe(true);
  expect(verify()({...call,payload:{...call.payload,input:call.payload.input+' text("额外输出");'}})).toBe(false);
  for (const call_id of ['foreign-text', 'call_13', 'call_123456789012345678901234567890'])
    expect(verify()({...call,payload:{...call.payload,call_id}})).toBe(false);
  const invoke = 'tools.mcp__forkwise_cards__forkwise_read_card(' + JSON.stringify(args) + ')';
  expect(verify()({...call,payload:{...call.payload,input:'const r = await ' + invoke + '; text(r);'}})).toBe(true);
  for (const input of ['const foreignText = await ' + invoke + '; text(foreignText);', 'text(await  ' + invoke + ');'])
    expect(verify()({...call,payload:{...call.payload,input}})).toBe(false);
  const hostedItem = 'ctc_' + 'a1'.repeat(25), hostedId = 'call_' + 'b2'.repeat(16);
  const hosted = () => verifyCardToolRecords(threadId,turnId,[{...receipt,itemId:hostedItem}],previous);
  const hostedCall = {...call,payload:{...call.payload,id:hostedItem,call_id:hostedId}};
  const hostedOutput = {...output,payload:{...output.payload,call_id:hostedId}};
  expect([hostedCall,completed,hostedOutput].map(hosted())).toEqual([true,true,true]);
  expect(hosted()({...hostedCall,payload:{...hostedCall.payload,call_id:'call_'+'z'.repeat(32)}})).toBe(false);
  const changedId = hosted(); changedId(hostedCall); changedId(completed);
  expect(changedId({...hostedOutput,payload:{...hostedOutput.payload,call_id:'call_'+'c'.repeat(32)}})).toBe(false);
  const refusal = {content:[{type:'text' as const,text:'无法读取本轮获准范围内的项目材料。'}],isError:true as const};
  const denied = () => verifyCardToolRecords(threadId,turnId,[{...receipt,result:refusal}],previous);
  const failed = {...completed,payload:{...completed.payload,item:{...completed.payload.item,status:'failed',result:refusal}}};
  const deniedOutput = {...output,payload:{...output.payload,output:[output.payload.output[0],{type:'input_text',text:JSON.stringify(refusal)}]}};
  expect([call,failed,deniedOutput].map(denied())).toEqual([true,true,true]);
  for (const change of [{status:'completed'},{result:{...refusal,content:[{type:'text',text:'陌生的错误正文'}]}}]) {
    const altered = denied();
    expect(altered(call)).toBe(true);
    expect(altered({...failed,payload:{...failed.payload,item:{...failed.payload.item,...change}}})).toBe(false);
  }
  const altered = verify(); altered(call); altered(completed);
  expect(altered({...output,metadata:{...output.metadata,mcp_attribution:{status:'complete',sources:[...sources,{...sources[0],first_turn_id:turnId}]}}})).toBe(false);
  const userMeta = { ...meta,user_input_order:0,mcp_attribution:{status:'complete',sources:previous},retained_source:{
    id:{message_id:'msg_01900000-0000-7000-8000-000000000001',turn_id:turnId,role:'user'},
    revision:'retained_01900000-0000-7000-8000-000000000002',complete:true}};
  const user = {type:'response_item',timestamp,metadata:userMeta,payload:{type:'message',role:'user',id:userMeta.retained_source.id.message_id,
    content:[{type:'input_text',text:'下一问'}],internal_chat_message_metadata_passthrough:{turn_id:turnId,create_time:1,
      content_item_kinds:['user.text'],content_item_metadata:[{provenance:{type:'user'}}]}}};
  expect(verifiedTextPayload(user,turnId,previous)).toBeDefined();
  expect(verifiedTextPayload(user,turnId,[{...previous[0]!,first_turn_id:turnId}])).toBeUndefined();
});

it('只读 MCP 在真实返回前重新检查回合，错误项目、已中断回合和已关闭监听均不能交付内容', async () => {
  const { openCardTools } = await import('../src/agent-chat/card-mcp.js');
  const { reader } = fixture();
  const thread = randomUUID(), turn = randomUUID(), current = {thread,turn,model};
  const context = new CardTurnContext(reader,model,() => true,'合成问题',[]);
  const receipts: import('../src/agent-chat/card-mcp.js').CardToolReceipt[] = [];
  let active = true, release = true;
  const tools = await openCardTools(() => context,() => active ? current : undefined,receipts,() => {
    if (!release) throw new Error('此回合已结束');
  });
  const url = /url="([^"]+)"/.exec(tools.args[1]!)![1]!;
  const meta = {sessionId:thread,threadId:thread,itemId:'fc_one',callId:'exec-one',
    'x-codex-turn-metadata':{thread_id:thread,turn_id:turn,model}};
  async function request(reference:string, scope=meta, token=tools.token) {
    return fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:readTool,arguments:{reference,part:'body'},_meta:scope}})});
  }
  try {
    expect((await request('forkwise:card/a/a1',meta,'wrong')).status).toBe(403);
    const wrong = await (await request('forkwise:card/b/b1')).json();
    expect(wrong.result).toMatchObject({isError:true});
    expect(context.record.reads).toEqual([]);
    const reported = {threadId:thread,turnId:turn,item:{type:'mcpToolCall',id:meta.callId,server:'forkwise_cards',tool:readTool,
      arguments:{reference:'forkwise:card/b/b1',part:'body'},status:'failed',result:{...wrong.result,structuredContent:null,_meta:null},error:null}};
    tools.observe('item/completed',{...reported,item:{...reported.item,result:{...reported.item.result,content:[{type:'text',text:'未知错误内容'}]}}});
    expect(receipts[0]?.confirmed).toBe(false);
    tools.observe('item/completed',{...reported,item:{...reported.item,status:'completed'}});
    expect(receipts[0]?.confirmed).toBe(false);
    tools.observe('item/completed',reported);
    expect(receipts[0]?.confirmed).toBe(true);
    release = false;
    expect((await (await request('forkwise:card/a/a1')).json()).result).toMatchObject({isError:true});
    expect(context.record.reads).toEqual([]);
    release = true;
    expect((await (await request('forkwise:card/a/a1')).json()).result.content[0].text).toContain('a1合成业务数据');
    expect(context.record.reads).toHaveLength(1);
    expect(receipts.map(row => row.citations)).toEqual([[],[],[context.record.reads[0]!.marker]]);
    active = false;
    expect((await (await request('forkwise:card/a/a2')).json()).result).toMatchObject({isError:true});
    expect(context.record.reads).toHaveLength(1);
  } finally { await tools.close(); }
  await expect(request('forkwise:card/a/a1')).rejects.toThrow();
});

it('同一卡既在句中重复提及又固定时，实际模型输入只带一份材料对象', () => {
  const { reader } = fixture();
  const financial = { kind:'card' as const, projectId:'a', cardId:'a1' };
  const guidance = { ...financial, cardId:'a2' };
  const pins = reader.resolvePins([reader.read('a1','title')]).available;
  const parts = ['用',financial,'核对',guidance,'，再总结',financial];
  const context = new CardTurnContext(reader,model,()=>true,'',[],pins,[],undefined,undefined,undefined,reader.resolveQuestion(parts,''));
  const supplied = context.input.split('\n').filter(line => line.startsWith('本轮卡片材料：') ||
    line.startsWith('本次主动附加的卡片：') || line.startsWith('本对话固定的卡片：'))
    .flatMap(line => JSON.parse(line.slice(line.indexOf('：') + 1)) as {cardId:string;citation:string}[]);
  expect(supplied.map(card => card.cardId)).toEqual(['a1','a2']);
  const positions = context.input.split('\n').find(line => line.startsWith('句中引用（offset'))!;
  expect(JSON.parse(positions.slice(positions.indexOf('：') + 1))).toEqual([
    {offset:1,reference:reader.read('a1','title').reference},
    {offset:11,reference:reader.read('a2','title').reference},
    {offset:23,reference:reader.read('a1','title').reference},
  ]);
  expect(context.record.reads.map(row=>row.cardId)).toEqual(['a1','a2']);
  const answer = {id:'selected',role:'assistant',text:'合成答案'+supplied[1]!.citation};
  context.confirm(answer);
  expect(displayCardContext(answer,context.record).sources?.map(row=>row.cardId)).toEqual(['a2']);
});

it('确认为已删的行内引用退出预览计数，未知与外项目身份仍不可用', async () => {
  const { dir, mapping, owner, token } = fixture(), projectId = 'a';
  const projectDirectory = (id: string) => mapping.projectDirectory(id);
  const chat = new AgentChat(openAgentChatDirectory(dir),'test',{projectDirectory,
    allowSyntheticDirectory:()=>true,allowSyntheticCard:()=>true});
  cleanup.push(()=>chat.close());
  const conversation = chat.create(projectId), origin = 'http://127.0.0.1:20179';
  const app = createWorkspaceApp(mapping,origin,() => new Response(),chat);
  const request = (path:string, body:object) => app.request(origin+'/api/agent-chat/conversations/'+conversation.id+path+'?projectId='+projectId,
    {method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const quote = {kind:'card',projectId,cardId:'a2'};
  const identity = mapping.read({type:'card.identity',projectId,id:quote.cardId},owner);
  if (identity.availability !== 'available') throw new Error('缺少合成指引');
  const row = identity.card;
  mapping.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:row.versionId,body:row.body.versionId,
    pose:row.item.versionId,appearance:row.appearance?.versionId ?? null,cardTags:row.cardTags?.versionId ?? null},payload:{id:row.id}},owner);
  expect(await (await request('/material-status',{model,cardIds:['a1','a2','a2']})).json()).toEqual({state:'ready',count:1});
  expect(await (await request('/material-status',{model,cardIds:['a2']})).json()).toEqual({state:'ready',count:0});
  for (const cardId of ['unknown','b1']) {
    expect(await (await request('/material-status',{model,cardIds:['a2',cardId]})).json()).toEqual({state:'pending'});
    const sent = await request('/turns',{questionParts:[quote,{...quote,cardId}]});
    expect(sent.status).toBe(404);
    expect(await sent.json()).toMatchObject({code:'CARD_NOT_AVAILABLE'});
  }
  const wrongProject = await request('/turns',{questionParts:[{...quote,projectId:'b'}]});
  expect(wrongProject.status).toBe(403);
  expect(await wrongProject.json()).toMatchObject({code:'PROJECT_FORBIDDEN'});
});

it('已删指引只发送位置和缺失标记，回答和选段使用同一可见文字及来源位置', async () => {
  const { mapping, owner, reader } = fixture(), projectId = 'a';
  const guidance = reader.read('a2','title');
  mapping.execute({type:'thought.create',projectId,commandId:randomUUID(),expected:null,
    payload:{id:'namesake',title:guidance.title,text:'不应发送的同名正文',x:0,y:0}},owner);
  const identity = reader.identity('a2');
  if (identity.availability !== 'available') throw new Error('缺少合成指引');
  const row = identity.card;
  mapping.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:row.versionId,body:row.body.versionId,
    pose:row.item.versionId,appearance:row.appearance?.versionId ?? null,cardTags:row.cardTags?.versionId ?? null},payload:{id:row.id}},owner);
  const financial = {kind:'card' as const,projectId,cardId:'a1',label:'客户端不能替代有效标题'};
  const deleted = {...financial,cardId:'a2',label:'草稿里的指引'};
  const question = reader.resolveQuestion(['用',financial,'核对',deleted,'，再核对',deleted],'');
  const permission = vi.fn<CardPermission>(()=>true);
  const context = new CardTurnContext(reader,model,permission,'',[],[],[],undefined,undefined,undefined,question);
  expect(context.input).toMatch(/^用〔卡片引用 1〕核对〔卡片引用 2〕，再核对〔卡片引用 3〕/u);
  const [missing,repeat] = context.record.missingReferences!;
  expect(missing).toMatchObject({partIndex:3,ordinal:2,marker:expect.stringMatching(/^\[\[fw-missing:[0-9a-f-]{36}\]\]$/)});
  expect(repeat).toMatchObject({partIndex:5,ordinal:3});
  expect(repeat!.marker).not.toBe(missing!.marker);
  const positions = context.input.split('\n').find(line=>line.startsWith('句中引用'))!;
  expect(JSON.parse(positions.slice(positions.indexOf('：')+1))).toEqual([
    {offset:1,reference:reader.read('a1','title').reference},
    {offset:11,unavailable:true,marker:missing!.marker},
    {offset:23,unavailable:true,marker:repeat!.marker},
  ]);
  expect(context.input).toContain('不要寻找或使用同名卡片补位');
  for (const value of [guidance.title,guidance.reference,'a2合成业务数据','namesake','不应发送的同名正文',deleted.label,financial.label])
    expect(context.input).not.toContain(value);
  expect(permission.mock.calls.map(([entry])=>entry.cardId)).toEqual(['a1']);
  expect(context.record.reads.map(entry=>entry.cardId)).toEqual(['a1']);
  await expect(context.call(readTool,{reference:guidance.reference,part:'body'})).rejects.toMatchObject({code:'CARD_NOT_AVAILABLE'});
  await expect(context.call(readTool,{reference:'forkwise:card/b/b1',part:'body'})).rejects.toMatchObject({code:'PROJECT_FORBIDDEN'});

  const user = displayCardContext({id:'question',role:'user',text:context.input},context.record);
  expect(user.text).toBe('用〔a1合成财报〕核对〔草稿里的指引〕，再核对〔草稿里的指引〕');
  expect(context.record.inputHash).toBe(hashText(context.input));
  const citation = context.record.reads[0]!.marker;
  const answer = {id:'answer',role:'assistant',text:`缺少${missing!.marker}，无法完成核对。\n\n财报可单独核对。${citation}`};
  context.confirm(answer);
  expect(answerParagraph(answer,1,context.record,projectId)).toEqual({text:'缺少草稿里的指引，无法完成核对。',sources:[]});
  expect(displayCardContext(answer,context.record)).toMatchObject({text:'缺少草稿里的指引，无法完成核对。\n\n财报可单独核对。',
    sources:[expect.objectContaining({cardId:'a1'})]});
  expect(previewCardAnswer('缺少'+missing!.marker.slice(0,-2),context.record)).toBe('缺少');
  expect(previewCardAnswer('缺少'+missing!.marker,context.record)).toBe('缺少草稿里的指引');
  expect(context.record.answers?.answer?.hash).toBe(hashText(answer.text));
  expect(answerParagraph(answer,2,context.record,projectId)).toEqual({text:'财报可单独核对。',
    sources:[{kind:'card',cardId:'a1',part:'title',version:context.record.reads[0]!.version}]});
  const earlyCitation = {id:'early-citation',text:`缺少${missing!.marker}。${citation}\n\n下一段没有引用。`};
  context.confirm(earlyCitation);
  expect(answerParagraph(earlyCitation,1,context.record,projectId)).toEqual({text:'缺少草稿里的指引。',
    sources:[{kind:'card',cardId:'a1',part:'title',version:context.record.reads[0]!.version}]});
  expect(answerParagraph(earlyCitation,2,context.record,projectId)).toEqual({text:'下一段没有引用。',sources:[]});
  const withoutMarker = {id:'without-marker',role:'assistant',text:'只总结财报。'};
  expect(displayCardContext(withoutMarker,context.record)).toEqual(withoutMarker);
});

it('空白缺失标签独占一段时仍保留该段，普通回答保持原段落', () => {
  const marker = '[[fw-missing:'+randomUUID()+']]';
  const answer = {id:'answer',role:'assistant',text:'第一段\n\n'+marker+'\n\n第三段'};
  const record = {questionLength:1,inputHash:'',attached:[],reads:[],
    questionParts:[{kind:'card' as const,projectId:'a',cardId:'a1',reference:'forkwise:card/a/a1',title:' \t '}],
    missingReferences:[{partIndex:0,ordinal:1,marker}]};
  expect(answerParagraph(answer,2,record)).toEqual({text:'未命名卡片',sources:[]});
  expect(displayCardContext(answer,record).text).toBe('第一段\n\n未命名卡片\n\n第三段');
  expect(answerParagraph(answer,3,record)).toEqual({text:'第三段',sources:[]});
  const ordinary = {id:'old',role:'assistant',text:'普通回答\n\n保留软换行\n第二行'};
  expect(displayCardContext(ordinary)).toEqual(ordinary);
  expect(answerParagraph(ordinary,2)).toEqual({text:'保留软换行\n第二行',sources:[]});
});

it('材料状态区分默认目录拒绝、卡片许可缺失、当前标题获准及旧标题失效', async () => {
  const { dir,mapping,reader,token,owner } = fixture(), projectId = 'a';
  const directory = openAgentChatDirectory(dir), origin = 'http://127.0.0.1:20179';
  const title = reader.read('a1','title');
  const projectDirectory = (id:string)=>mapping.projectDirectory(id);
  const allowSyntheticCard:CardPermission = sample=>sample.version === title.version && sample.sha256 === hashText(JSON.stringify(title)) &&
    sample.projectId === projectId && sample.model === model;
  const allowed = {projectDirectory,allowSyntheticDirectory:()=>true,allowSyntheticCard};
  const host = {projectDirectory};
  async function state(hostOptions:ConstructorParameters<typeof AgentChat>[2], setContext:(chat:AgentChat,id:string)=>void = ()=>{}, cardIds = ['a1','a1']) {
    const chat = new AgentChat(directory,'test',hostOptions);
    try {
      const entry = chat.create(projectId);
      setContext(chat,entry.id);
      const app = createWorkspaceApp(mapping,origin,()=>new Response(),chat);
      const response = await app.request(origin+'/api/agent-chat/conversations/'+entry.id+'/material-status?projectId='+projectId,{
        method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({model,cardIds}) });
      expect(response.status).toBe(200);
      return await response.json();
    } finally { await chat.close(); }
  }
  expect(await state(host)).toMatchObject({state:'blocked',reason:expect.stringContaining('外传资格')});
  expect(await state({projectDirectory,allowSyntheticDirectory:()=>true})).toMatchObject({state:'blocked',reason:expect.stringContaining('获准')});
  expect(await state(allowed,undefined,['missing'])).toEqual({state:'pending'});
  expect(await state(allowed,(chat,id)=>chat.changeCards(id,projectId,{pin:['a1']},reader))).toEqual({state:'ready',count:1});
  const itemIds = mapping.read({type:'project',projectId},owner).cards.map(card=>card.item.id);
  mapping.execute({type:'group.create',projectId,commandId:randomUUID(),expected:{groups:{group:null},containment:Object.fromEntries(itemIds.map(id=>[id,null]))},
    payload:{id:'group',itemIds}},owner);
  const group = {kind:'group' as const,id:'group'};
  const mixed = (chat:AgentChat,id:string) => {
    chat.changeCards(id,projectId,{pinObject:group},reader);
    chat.changeCards(id,projectId,{addObject:group},reader);
  };
  expect(await state(allowed,mixed)).toMatchObject({state:'blocked',reason:expect.stringContaining('画布选区')});
  expect(await state({...allowed,allowSyntheticSelection:()=>true},mixed)).toEqual({state:'pending',count:2});
  mapping.execute({type:'thought.title',projectId,commandId:randomUUID(),expected:title.version,payload:{id:'a1',title:'更新的合成标题'}},owner);
  expect(await state(allowed)).toMatchObject({state:'blocked',reason:expect.stringContaining('获准')});
});

it('会话列表的目录签名随缺失和同路径换绑变化，不对其他项目公开绑定身份', async () => {
  const { dir,mapping,owner,token } = fixture(), projectId = 'a', origin = 'http://127.0.0.1:20180';
  const chat = new AgentChat(openAgentChatDirectory(dir),'test',{projectDirectory:id=>mapping.projectDirectory(id)});
  cleanup.push(()=>chat.close());
  const app = createWorkspaceApp(mapping,origin,()=>new Response(),chat);
  const list = (project:string,credential = token) => app.request(origin+'/api/agent-chat/conversations?projectId='+project,
    {headers:{Origin:origin,Authorization:'Bearer '+credential}});
  const data = async () => (await (await list(projectId)).json()) as {workspaceDirectory:string;workspaceDirectorySignature:string};
  const binding = mapping.projectDirectory(projectId)!;
  const revision = mapping.read({type:'project',projectId},owner).project.revision;
  const first = await data();
  expect(first.workspaceDirectory).toBe(binding.path);
  expect(first.workspaceDirectorySignature).toMatch(/^[a-f0-9]{64}$/);
  expect(first.workspaceDirectorySignature).not.toContain(binding.identity);
  expect(await data()).toEqual(first);
  expect((await list(projectId,mapping.access.issue('human',['b']))).status).toBe(403);
  renameSync(binding.path,binding.path+'-moved');
  const missing = await data();
  expect(missing.workspaceDirectory).toBe(first.workspaceDirectory);
  expect(missing.workspaceDirectorySignature).not.toBe(first.workspaceDirectorySignature);
  mkdirSync(binding.path,{mode:0o700});
  mapping.execute({type:'project.directory.bind',projectId,commandId:randomUUID(),expected:binding,payload:{path:binding.path}},owner);
  const rebound = await data();
  expect(rebound.workspaceDirectory).toBe(first.workspaceDirectory);
  expect(rebound.workspaceDirectorySignature).not.toBe(first.workspaceDirectorySignature);
  expect(rebound.workspaceDirectorySignature).not.toBe(missing.workspaceDirectorySignature);
  expect(mapping.read({type:'project',projectId},owner).project.revision).toBe(revision);
});

it('交接撤权端点使既有原项目读取的材料预览拒绝', async () => {
  const { dir,mapping,reader,token } = fixture();
  const directory = openAgentChatDirectory(dir), origin = 'http://127.0.0.1:20181';
  const host = {projectDirectory:(id:string)=>mapping.projectDirectory(id),allowSyntheticDirectory:()=>true,
    allowSyntheticHandoff:()=>true,allowSyntheticCard:()=>true};
  const original = new AgentChat(directory,'test',host), from = original.create('a');
  cleanup.push(()=>original.close());
  const text = '合成结论', answerRef = {messageId:'answer',turnId:'turn',answerHash:hashText(text)};
  const pick = vi.spyOn(original,'candidate').mockResolvedValue({text,
    origin:{...answerRef,conversationId:from.id,projectId:'a',threadId:randomUUID(),paragraph:1,sources:[]}});
  const requestId = randomUUID();
  try { await original.handoff(from.id,'a',{requestId,targetProjectId:'b',answerRef,paragraph:1},()=>{}); }
  finally { pick.mockRestore(); }
  const target = reader.forProject('b');
  original.materialAccess(requestId,'b',{kind:'card',id:'a1',allow:true},target);
  await original.close();
  // Use the actual source reader to seed the release record that an earlier native turn would have saved.
  const journal = join(directory,'card-context-'+requestId+'.json');
  const saved = JSON.parse(readFileSync(journal,'utf8'));
  const context = new CardTurnContext(target,model,()=>true,'合成问题',[],[],[],undefined,undefined,{reader,handoff:saved.handoff});
  await context.call(readTool,{reference:reader.read('a1','title').reference,part:'body'});
  writeFileSync(journal,JSON.stringify({...saved,cardTurns:{[answerRef.turnId]:context.record}}));
  const chat = new AgentChat(directory,'test',host);
  cleanup.push(()=>chat.close());
  const app = createWorkspaceApp(mapping,origin,()=>new Response(),chat);
  const post = (path:string,body:object) => app.request(origin+'/api/agent-chat/conversations/'+requestId+path+'?projectId=b',{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const status = () => post('/material-status',{model,cardIds:[]});
  expect(await (await status()).json()).toEqual({state:'ready',count:0});
  expect(await (await post('/handoff/access',{kind:'card',id:'a1',allow:false})).json()).toMatchObject({grants:[]});
  expect(await (await status()).json()).toEqual({state:'blocked',reason:'此对话尚未获准读取这项原项目材料。'});
});

it('固定图片文字批注的版本随实际读取内容变化，附着关系版保持原样', async () => {
  const { mapping,owner,reader } = fixture(), projectId = 'a';
  const textContent = {runs:[{text:'H'}],fontSize:24,lineHeight:1.5,align:'left' as const,widthMode:'fixed' as const,width:60};
  mapping.execute({type:'asset.save',projectId,commandId:randomUUID(),expected:null,
    payload:{id:'pixel',name:'合成图片.png',mime:'image/png',base64:createCanvas(2,2).toBuffer('image/png').toString('base64')}},owner);
  mapping.execute({type:'image.create',projectId,commandId:randomUUID(),expected:null,payload:{id:'plot',content:{assetId:'pixel',crop:{x:0,y:0,width:1,height:1}},
    pose:{x:100,y:100,width:100,height:100,rotation:0}}},owner);
  mapping.execute({type:'text.create',projectId,commandId:randomUUID(),expected:null,payload:{id:'glyph',content:textContent,pose:{x:115,y:115,width:60,height:36}}},owner);
  const state = ()=>mapping.read({type:'project',projectId},owner);
  const target = state().images![0]!.item, mark = state().texts![0]!;
  mapping.execute({type:'attachment.attach',projectId,commandId:randomUUID(),expected:{attachment:null,containment:null,target:{itemId:target.id,versionId:target.versionId}},
    payload:{itemId:mark.item.id,targetItemId:target.id}},owner);
  const fixed = reader.imageChips([mark.item.id]);
  async function readback() {
    const current = state().texts![0]!;
    const {x,y,width,height} = current.item.pose;
    const image = await reader.images(fixed,[],{revision:state().project.revision,bounds:[{id:mark.item.id,kind:'item',x,y,width,height}],
      lines:[{id:mark.item.id,run:0,start:0,end:1,x,y,width:18,height:24,fontSize:24}]});
    const grant = image!.grant.annotations![0]!;
    expect(reader.imagePins([mark.item.id])[0]?.version).toBe(grant.version);
    return grant;
  }
  const first = await readback();
  const projection = state();
  const annotation = projectDisclosureMaterial(projection, 'image', mark.item.id)!.material;
  expect(annotation).toEqual({ kind: 'image', id: mark.item.id, version: first.attachmentVersion, revision: projection.project.revision });
  expect(projectDisclosureMaterial(projection, 'image', target.id)?.material)
    .toMatchObject({ kind: 'image', id: target.id, version: projection.images![0]!.versionId });
  mapping.execute({type:'text.edit',projectId,commandId:randomUUID(),expected:first.version,payload:{id:mark.id,content:{...textContent,runs:[{text:'S'}]}}},owner);
  const second = await readback();
  expect(second.version).not.toBe(first.version);
  expect(second.attachmentVersion).toBe(first.attachmentVersion);
  expect(projectDisclosureMaterial(state(), 'image', mark.item.id)?.material).not.toEqual(annotation);
});

it('同名卡按原身份固定，每轮按发送时已保存的正文读取，删除显示最后标题，撤销及重开恢复原卡', async () => {
  const { dir, mapping, reader, owner, token } = fixture(), projectId = 'a';
  const state = () => mapping.read({type:'project',projectId},owner);
  const card = (id:string) => state().cards.find(row => row.id === id)!;
  for (const id of ['a1','a2']) {
    mapping.execute({type:'thought.title',projectId,commandId:randomUUID(),expected:card(id).versionId,payload:{id,title:'毛利率'}},owner);
    mapping.execute({type:'body.edit',projectId,commandId:randomUUID(),expected:card(id).body.versionId,payload:{id,text:'20%'}},owner);
  }
  const directory = openAgentChatDirectory(dir);
  const host = {projectDirectory:(id:string) => mapping.projectDirectory(id)};
  const chat = new AgentChat(directory,'test',host);
  const a = chat.create(projectId), b = chat.create(projectId);
  chat.changeCards(a.id,projectId,{pin:['a1','a1']},reader);
  chat.changeCards(a.id,projectId,{add:['a2']},reader);
  chat.changeCards(b.id,projectId,{pin:['a2']},reader);
  const origin = 'http://127.0.0.1:20177', app = createWorkspaceApp(mapping,origin,() => new Response(''),chat);
  const local = (project:string, credential:string) => app.request(origin+'/api/agent-chat/conversations/'+a.id+'/context?projectId='+project,
    {headers:{Origin:origin,Authorization:'Bearer '+credential}});
  expect(await (await local(projectId,token)).json()).toMatchObject({pinnedCards:[{cardId:'a1',title:'毛利率'}]});
  expect((await local('b',token)).status).toBe(404);
  expect((await local(projectId,mapping.access.issue('human',['b']))).status).toBe(403);
  const selected = chat.pinnedCards(a.id,projectId,reader);
  const question = () => new CardTurnContext(reader,model,() => true,'毛利率是多少？',[],reader.resolvePins(selected).available);
  const first = question();
  expect(first.input).toContain('本轮卡片材料：');
  expect(first.input).toContain('"scopes":["fixed"]');
  expect(first.input).not.toContain('20%');
  expect(first.record.attached).toEqual([]);
  const original = card('a1').body.versionId, reference = selected[0]!.reference;
  mapping.execute({type:'body.edit',projectId,commandId:randomUUID(),expected:original,payload:{id:'a1',text:'25%'}},owner);
  expect(await first.call(readTool,{reference,part:'body'})).toMatchObject({cardId:'a1',version:original,text:'20%'});
  const second = question();
  const read = await second.call(readTool,{reference,part:'body'});
  expect(read).toMatchObject({cardId:'a1',version:card('a1').body.versionId,text:'25%'});
  const answer = {id:'answer',role:'assistant',text:'25%'+second.record.reads.at(-1)!.marker};
  second.confirm(answer);
  expect(displayCardContext(answer,second.record).sources).toEqual([expect.objectContaining({cardId:'a1',reference,version:card('a1').body.versionId})]);
  mapping.execute({type:'thought.title',projectId,commandId:randomUUID(),expected:card('a1').versionId,payload:{id:'a1',title:'最后一次保存的标题'}},owner);
  const row = card('a1');
  mapping.execute({type:'thought.delete',projectId,commandId:randomUUID(),expected:{thought:row.versionId,body:row.body.versionId,
    pose:row.item.versionId,appearance:row.appearance?.versionId ?? null,cardTags:row.cardTags?.versionId ?? null},payload:{id:'a1'}},owner);
  expect(chat.pinnedCards(a.id,projectId,reader)).toEqual([{cardId:'a1',title:'最后一次保存的标题',reference,deleted:true}]);
  expect(question().input).not.toContain(reference);
  await chat.close();
  const next = new AgentChat(directory,'test',host); cleanup.push(() => next.close());
  expect((await next.get(a.id,projectId)).pendingCards).toEqual([]);
  expect(next.pinnedCards(a.id,projectId,reader)[0]).toMatchObject({cardId:'a1',title:'最后一次保存的标题',deleted:true});
  mapping.execute({type:'history.undo',projectId,commandId:randomUUID(),expected:state().project.revision,payload:{}},owner);
  expect(next.pinnedCards(a.id,projectId,reader)).toEqual([{cardId:'a1',title:row.title,reference}]);
  expect(await question().call(readTool,{reference,part:'body'})).toMatchObject({cardId:'a1',version:card('a1').body.versionId,text:'25%'});
  expect(next.changeCards(a.id,projectId,{unpin:'a1'},reader).pinnedCards).toEqual([]);
  expect(next.pinnedCards(b.id,projectId,reader).map(item=>item.cardId)).toEqual(['a2']);
});

it('映射原件可独立固定，取消或卡片解除只影响相应对话', async () => {
  const { dir, mapping, owner, reader, token } = fixture();
  const dirChat = openAgentChatDirectory(dir);
  const chat = new AgentChat(dirChat,'test',{projectDirectory:id=>mapping.projectDirectory(id)});
  cleanup.push(() => chat.close());
  const origin = 'http://127.0.0.1:20178';
  const app = createWorkspaceApp(mapping,origin,() => new Response(),chat);
  const a = chat.create('a'), b = chat.create('a');
  const change = (id: string, body?: object) => app.request(origin+'/api/agent-chat/conversations/'+id+'/context?projectId=a',{
    method:body ? 'POST' : 'GET', headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    ...(body ? {body:JSON.stringify(body)} : {})});
  mapping.execute({type:'asset.save',projectId:'a',commandId:randomUUID(),expected:null,
    payload:{id:'report',name:'Report.pdf',mime:'application/pdf',base64:Buffer.from('%PDF-test').toString('base64'),kind:'file'}},owner);
  mapping.execute({type:'card.attachment.add',projectId:'a',commandId:randomUUID(),expected:{attachments:null},
    payload:{id:'a1',assetId:'report',name:'Report.pdf'}},owner);
  expect((await change(a.id,{pin:['a1']})).status).toBe(200);
  expect((await change(b.id,{pinPdf:'report'})).status).toBe(200);
  expect((await change(b.id,{pinPdf:'file:///tmp/local.pdf'})).status).toBe(404);
  const version = hashText('%PDF-test');
  const pdf = {assetId:'report',name:'Report.pdf',version};
  expect(await (await change(b.id)).json()).toMatchObject({pinnedPdfs:[pdf]});
  const unavailable = vi.spyOn(reader,'pdfMetadata').mockReturnValue(null);
  try {
    expect(chat.context(b.id,'a',reader).pinnedPdfs).toEqual([{...pdf,deleted:true}]);
  } finally { unavailable.mockRestore(); }
  expect(chat.context(b.id,'a',reader).pinnedPdfs).toEqual([pdf]);
  const row = mapping.read({type:'card.identity',projectId:'a',id:'a1'},owner);
  if (row.availability !== 'available' || !row.card.attachments) throw new Error();
  const context = (pins: typeof pdf[] = [], cards = ['a1']) => new CardTurnContext(reader,model,()=>true,'查标题',[],
    reader.resolvePins(cards.map(id=>reader.read(id,'title'))).available,pins,()=>true);
  const first = context();
  expect(first.input).not.toContain('Report.pdf');
  expect(await first.call('forkwise_list_pdfs',{})).toEqual([pdf]);
  mapping.execute({type:'card.attachment.remove',projectId:'a',commandId:randomUUID(),expected:{attachments:row.card.attachments.versionId},
    payload:{id:'a1',attachmentId:row.card.attachments.items[0]!.id}},owner);
  expect(await context().call('forkwise_list_pdfs',{})).toEqual([]);
  await expect(context().call('forkwise_read_pdf',{assetId:'report',page:1})).rejects.toThrow();
  await chat.close();
  const reopened = new AgentChat(dirChat,'test',{projectDirectory:id=>mapping.projectDirectory(id)});
  cleanup.push(()=>reopened.close());
  const restored = reopened.pinnedPdfs(b.id,'a');
  expect(await context(restored,[]).call('forkwise_list_pdfs',{})).toEqual([pdf]);
  expect(reopened.changeCards(b.id,'a',{unpinPdf:'report'},reader).pinnedPdfs).toEqual([]);
  expect(await context(reopened.pinnedPdfs(b.id,'a'),[]).call('forkwise_list_pdfs',{})).toEqual([]);
});

it.each(['application/pdf', 'application/octet-stream'])('标题轮没有原件读取，%s 原件按指定页片段绑定到实际回答', async (mime) => {
  const {reader,mapping,owner} = fixture(), projectId = 'a';
  const bytes = pdf(['Private first page','Revenue 743; other numbers']);
  const version = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex');
  const original = {assetId:'file',name:'Synthetic.pdf',version};
  const metadata = hashText(JSON.stringify(original));
  const snippet = {...original,page:2,offset:8,text:'743'};
  const excerpt = hashText(JSON.stringify(snippet));
  const approved = new Set([metadata,excerpt]);
  const allow: PdfPermission = sample => sample.projectId === projectId && sample.model === model &&
    sample.assetId === original.assetId && sample.version === version && approved.has(sample.sha256) &&
    (sample.part === 'metadata' ? sample.sha256 === metadata : sample.sha256 === excerpt);
  mapping.execute({type:'asset.save',projectId,commandId:randomUUID(),expected:null,
    payload:{id:'file',name:original.name,mime,base64:bytes.toString('base64'),kind:'file'}},owner);
  mapping.execute({type:'card.attachment.add',projectId,commandId:randomUUID(),expected:{attachments:null},payload:{id:'a1',assetId:'file',name:original.name}},owner);
  const read = vi.spyOn(mapping,'read'), parse = vi.spyOn(reader,'pdfExcerpt');
  const one = new CardTurnContext(reader,model,()=>true,'只问标题',[reader.read('a1','title')],[],[],allow);
  const titleAnswer = {id:'title',role:'assistant',text:'标题'+one.record.reads[0]!.marker};
  one.confirm(titleAnswer);
  expect(one.input).not.toContain(original.name);
  expect(one.record.pdfGrants).toBeUndefined();
  expect(displayCardContext(titleAnswer,one.record)).not.toHaveProperty('pdfSources');
  expect(read.mock.calls.filter(([q]: [ReadQuery, ...unknown[]]) => q.type === 'asset')).toHaveLength(0);
  expect(parse).not.toHaveBeenCalled();
  const two = new CardTurnContext(reader,model,()=>true,'查项目里的卡',[],[],[],allow);
  await two.call(findTool,{query:'a1合成财报'});
  expect(await two.call('forkwise_list_pdfs',{})).toEqual([]);
  await two.call(readTool,{reference:reader.read('a1','title').reference,part:'title'});
  expect(await two.call('forkwise_list_pdfs',{})).toEqual([original]);
  expect(read.mock.calls.filter(([q]: [ReadQuery, ...unknown[]]) => q.type === 'asset')).toHaveLength(0);
  expect(two.record.pdfGrants).toEqual([{...original,part:'metadata',sha256:metadata}]);
  const args = {assetId:'file',page:2,offset:8,length:3};
  await expect(two.call('forkwise_read_pdf',args,()=>{throw new Error('回合已结束');})).rejects.toThrow('回合已结束');
  expect(two.record.pdfGrants).toHaveLength(1);
  const interrupted = new AbortController();
  const publish = vi.fn();
  const pending = two.call('forkwise_read_pdf', args, publish, interrupted.signal);
  interrupted.abort();
  await expect(pending).rejects.toThrow();
  expect(publish).not.toHaveBeenCalled();
  expect(two.record.pdfGrants).toHaveLength(1);
  const result = await two.call('forkwise_read_pdf',args);
  expect(result).toEqual({...snippet,citation:expect.any(String)});
  if (Array.isArray(result) || !('citation' in result)) throw new Error();
  const answer = {id:'result',role:'assistant',text:'743'+result.citation};
  two.confirm(answer,new Set());
  expect(displayCardContext(answer,two.record)).not.toHaveProperty('pdfSources');
  two.confirm(answer,new Set([result.citation]));
  expect(displayCardContext(answer,two.record)).toMatchObject({text:'743',pdfSources:[{...original,page:2,offset:8,length:3}]});
  expect(displayCardContext({...answer,text:'另一个答案'+result.citation},two.record)).not.toHaveProperty('pdfSources');
  expect(JSON.stringify(two.record)).not.toContain('Private first page');
  await expect(two.call('forkwise_read_pdf',{...args,length:10})).rejects.toMatchObject({code:'CODEX_PDF_CONTEXT_BLOCKED'});
  approved.delete(metadata);
  expect(()=>two.reauthorize()).toThrow();
  approved.add(metadata); approved.delete(excerpt);
  expect(()=>two.reauthorize()).toThrow();
  approved.add(excerpt);
  expect(()=>two.reauthorize()).not.toThrow();
  const cardOnly = new CardTurnContext(reader,model,()=>true,'合成问题',[reader.read('a1','title')]);
  expect(await cardOnly.call('forkwise_list_pdfs',{})).toEqual([]);
  await expect(cardOnly.call('forkwise_read_pdf',args)).rejects.toMatchObject({code:'CODEX_PDF_CONTEXT_BLOCKED'});
});

it('选中组合后只添加一个标签，成员引用沿用卡片身份', async () => {
  const {mapping,owner,reader,dir,token} = fixture();
  const projectId = 'a', groupId = 'group-id';
  const cards = mapping.read({type:'project',projectId},owner).cards;
  const itemIds = cards.map(row=>row.item.id);
  mapping.execute({commandId:randomUUID(),projectId,type:'group.create',expected:{
    groups:{[groupId]:null},containment:Object.fromEntries(itemIds.map(id=>[id,null]))},payload:{id:groupId,itemIds}},owner);
  const chat = new AgentChat(openAgentChatDirectory(dir),'test',{projectDirectory:id=>mapping.projectDirectory(id)});
  cleanup.push(()=>chat.close());
  const entry = chat.create(projectId), origin = 'http://127.0.0.1:20179';
  const app = createWorkspaceApp(mapping,origin,()=>new Response(),chat);
  const object = {kind:'group' as const,id:groupId};
  const response = await app.request(origin+'/api/agent-chat/conversations/'+entry.id+'/context?projectId=a',{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({addObject:object})});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({pendingCards:[],pendingObjects:[{...object,title:expect.stringMatching(/^组合 /)}]});
  const selection = reader.selection(object)!;
  expect(selection.members.map(member=>member.cardId)).toEqual(cards.map(card=>card.id));
});
