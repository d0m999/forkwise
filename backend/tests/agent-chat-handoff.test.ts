import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { CardReader, CardTurnContext, displayCardContext, hashText, readTool } from '../src/agent-chat/card-context.js';
import { readPdfTool } from '../src/agent-chat/pdf-context.js';
import type { Handoff } from '../src/agent-chat/handoff.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { groupFixture, closeGroupFixtures } from './group-fixture.js';
import { pdf } from './fixtures/pdf.js';

afterEach(closeGroupFixtures);

it('交接写入复核两个项目的身份，落盘失败只清理本次说明，可原请求重试',async()=>{
  const f = groupFixture(), projectId = 'p', targetProjectId = 'b';
  f.mapping.execute({commandId:randomUUID(),projectId:'b',expected:null,type:'project.create',payload:{name:'接收项目'}},f.human);
  const directory = openAgentChatDirectory(f.directory);
  const chat = new AgentChat(directory,'test',{projectDirectory:()=>({path:f.directory,identity:'synthetic'})});
  const a = chat.create(projectId), answerRef = {messageId:'answer',turnId:'turn',answerHash:hashText('第一段\n\n选定结论')};
  const request = {requestId:randomUUID(),targetProjectId,answerRef,paragraph:2};
  const selected = {text:'选定结论',origin:{...answerRef,conversationId:a.id,projectId,threadId:randomUUID(),paragraph:2,sources:[]}};
  const origin = 'http://127.0.0.1:31321', app = createWorkspaceApp(f.mapping,origin,()=>new Response(),chat);
  const endpoint = origin+'/api/agent-chat/conversations/'+a.id+'/handoffs?projectId=p';
  const send = (token:string) => app.request(endpoint,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(request)});
  const token = f.mapping.access.issue('human',[projectId,targetProjectId]), owner = f.mapping.access.authenticate(token);
  let entered!:()=>void, release!:()=>void;
  const resolving = new Promise<void>(done=>{entered=done;}), released = new Promise<void>(done=>{release=done;});
  const pick = vi.spyOn(chat,'candidate').mockImplementationOnce(async()=>{ entered(); await released; return selected; }).mockResolvedValue(selected);
  try {
    const inFlight = send(token);
    await resolving;
    f.mapping.access.revoke(owner.tokenHash); release();
    expect((await inFlight).status).toBe(401);
    expect(chat.list('b')).toEqual([]);
    const authorized = f.mapping.access.issue('human',['*']);
    const originalWrite = fs.writeFileSync;
    const before = readdirSync(directory).sort();
    const write = vi.spyOn(fs,'writeFileSync').mockImplementation((file,data,options)=>{
      if (typeof file === 'number' && typeof data === 'string' && data.includes('选定结论')) {
        originalWrite(file,data.slice(0,60)); throw new Error('模拟磁盘空间不足');
      }
      return originalWrite(file,data,options);
    });
    syncBuiltinESMExports();
    try {
      expect((await send(authorized)).ok).toBe(false);
      expect(readdirSync(directory).sort()).toEqual(before);
    } finally { write.mockRestore(); syncBuiltinESMExports(); }
    const index = join(directory,'conversations.json');
    renameSync(index,index+'.hold'); mkdirSync(index);
    try {
      expect((await send(authorized)).ok).toBe(false);
      expect(existsSync(join(directory,'card-context-'+request.requestId+'.json'))).toBe(false);
      expect(chat.list('p')).toEqual([a]);
    } finally { rmdirSync(index); renameSync(index+'.hold',index); }
    expect((await send(authorized)).status).toBe(201);
    expect((await send(authorized)).status).toBe(201);
    expect(pick).toHaveBeenCalledTimes(4);
    expect(chat.list('b')).toHaveLength(1);
    const next = new AgentChat(directory,'test');
    try {
      expect(await next.get(request.requestId,'b')).toMatchObject({threadId:null,messages:[],pendingCards:[],handoff:{sourceProjectId:'p',text:'选定结论',grants:[]}});
    } finally { await next.close(); }
    expect((await chat.get(a.id,'p'))).not.toHaveProperty('handoff');
    const bOnly = new CardReader(f.mapping,f.mapping.access.authenticate(f.mapping.access.issue('human',['b'])),'b');
    f.card('card');
    expect(()=>chat.materialAccess(request.requestId,'b',{kind:'card',id:'card',allow:true},bOnly)).toThrow();
    chat.materialAccess(request.requestId,'b',{kind:'card',id:'card',allow:true},new CardReader(f.mapping,f.human,'b'));
    expect(chat.materialAccess(request.requestId,'b',{kind:'card',id:'card',allow:false},bOnly).grants).toEqual([]);
    expect(()=>chat.sourceReader(request.requestId,'b','p','card','card',new CardReader(f.mapping,f.human,'b'))).toThrow('尚未获准');
  } finally { release(); await chat.close(); }
});

it('相同原件身份和字节仍逐项目记录许可、回执和段内 PDF 引用',async()=>{
  const f = groupFixture(), bytes = pdf(['Synthetic evidence']), version = hashText(bytes.toString('base64'));
  f.mapping.execute({commandId:randomUUID(),projectId:'b',expected:null,type:'project.create',payload:{name:'B'}},f.human);
  const original = {id:'file',name:'sample.pdf',mime:'application/pdf',kind:'file',base64:bytes.toString('base64')};
  for (const projectId of ['p','b']) f.mapping.execute({commandId:randomUUID(),projectId,type:'asset.save',expected:null,payload:original},f.human);
  f.card('source-card');
  const cardReader = new CardReader(f.mapping,f.human,'b'), source = cardReader.forProject('p');
  const handoff:Handoff = {sourceProjectId:'p',sourceConversationId:randomUUID(),answerRef:{turnId:'t',messageId:'m',answerHash:version},
    paragraph:1,text:'选定结论',grants:[]};
  const pdfCalls:string[] = [];
  const turn = () => new CardTurnContext(cardReader,'gpt-6-luna',sample=>sample.projectId === 'p','查原文',[],[],
    [cardReader.pdfMetadata('file')!],sample=>{pdfCalls.push(sample.projectId);return true;},{pending:[],pinned:[]},{reader:source,handoff});
  const args = {assetId:'file',page:1,length:9};
  const denied = turn();
  await expect(denied.call(readPdfTool,{...args,projectId:'p'})).rejects.toMatchObject({code:'HANDOFF_SOURCE_FORBIDDEN'});
  await expect(denied.call(readTool,{reference:'forkwise:card/p/source-card',part:'body'})).rejects.toMatchObject({code:'HANDOFF_SOURCE_FORBIDDEN'});
  handoff.grants.push({kind:'card',id:'source-card'},{kind:'pdf',id:'file'});
  const both = turn();
  expect(both.input).not.toContain(original.name);
  const local = await both.call(readPdfTool,args) as {citation:string};
  const foreign = z.object({citation:z.string(),projectId:z.string()}).parse(await both.call(readPdfTool,{...args,projectId:'p'}));
  expect(foreign.projectId).toBe('p');
  expect(foreign.citation).not.toBe(local.citation);
  const grants = both.record.pdfGrants!;
  expect(grants).toHaveLength(4);
  expect(grants.slice(2).map(row=>row.sha256)).toEqual(grants.slice(0,2).map(row=>row.sha256));
  expect(grants.map(row=>row.projectId ?? 'b')).toEqual(['b','b','p','p']);
  const referenced = await both.call(readTool,{reference:'forkwise:card/p/source-card',part:'body'}) as {citation:string};
  const answer = {id:'a',role:'assistant',text:'对照'+foreign.citation+referenced.citation};
  both.confirm(answer);
  expect(displayCardContext(answer,both.record)).toMatchObject({pdfSources:[{projectId:'p',assetId:'file'}],sources:[{reference:'forkwise:card/p/source-card'}]});
  expect(pdfCalls).toContain('p');
  handoff.grants = [{kind:'card',id:'source-card'}];
  expect(()=>both.reauthorize()).toThrow('尚未获准');
});
