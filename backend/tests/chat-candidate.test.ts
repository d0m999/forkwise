import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { answerParagraph, CardReader, CardTurnContext, hashText } from '../src/agent-chat/card-context.js';
import { candidateParagraph } from '../src/mapping/chat-candidate.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { closeGroupFixtures, groupFixture } from './group-fixture.js';

afterEach(closeGroupFixtures);

it('只把明确的添加指令解释成画布写入',()=>{
  for (const text of ['把第二段加到画布','请将第 2 段添加到画布。','把“第２段”加入画布！','将回答的「第二段」加到画布','把‘第２段’加入画布！'])
    expect(candidateParagraph(text)).toBe(2);
  for (const text of ['不要把第二段加到画布','他说“把第二段加到画布”','把第二段加到画布吗？','请解释把第二段加到画布的含义'])
    expect(candidateParagraph(text)).toBeUndefined();
});

it('按显示后的空行和 Unicode 段落分隔符编号，只保留所选段落已核验的引用',()=>{
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  f.card('a'); f.card('b');
  const context = new CardTurnContext(reader,'gpt-6-luna',()=>true,'提问',[reader.read('a','title'),reader.read('b','title')]);
  const [a,b] = context.record.reads;
  const message = {id:'answer',text:'第一段\n'+a!.marker+'\n第二段\n保留软换行'+b!.marker+b!.marker+'\u2029第三段'};
  context.confirm(message);
  expect(answerParagraph(message,1,context.record)).toEqual({text:'第一段',sources:[{kind:'card',cardId:'a',part:'title',version:a!.version}]});
  expect(answerParagraph(message,2,context.record)).toEqual({text:'第二段\n保留软换行',sources:[{kind:'card',cardId:'b',part:'title',version:b!.version}]});
  expect(answerParagraph(message,3,context.record)).toEqual({text:'第三段',sources:[]});
  expect(answerParagraph({...message,text:message.text+'有改动'},2,context.record).sources).toEqual([]);
  expect(()=>answerParagraph(message,4,context.record)).toThrow('只有 3 段');
  expect(()=>answerParagraph({id:'long',text:'长'.repeat(200001)},1)).toThrow('超');
});

it('本机项目写回使用 Mapping 的原子历史和持久回执，响应丢失后可离线重放',async()=>{
  const f = groupFixture(), origin = 'http://127.0.0.1:31321';
  const chat = new AgentChat(openAgentChatDirectory(f.directory),'fixture');
  const conversationId = randomUUID(), threadId = randomUUID();
  const answerRef = {turnId:'round',messageId:'final',answerHash:hashText('第一段\n\n第二段')};
  const provenance = {...answerRef,projectId:'p',conversationId,threadId,paragraph:2,sources:[]};
  const resolve = vi.spyOn(chat,'candidate').mockResolvedValue({text:'第二段',origin:provenance});
  const body = {text:'把第二段加到画布',requestId:randomUUID(),answerRef,x:30,y:40};
  const path = '/api/agent-chat/conversations/'+conversationId+'/candidates?projectId=p';
  const human = f.mapping.access.issue('human',['*']);
  const agent = f.mapping.access.issue('agent',['p'],60_000,undefined,['p']);
  const request = (endpoint:string, data?:unknown, token=human) => createWorkspaceApp(f.mapping,origin,()=>new Response(),chat).request(origin+endpoint,{
    method:data===undefined?'GET':'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},
    ...(data===undefined ? {} : {body:JSON.stringify(data)}),
  });
  try {
    expect((await request(path,body,agent)).status).toBe(403);
    expect((await request(path,{...body,content:'任意正文'})).status).toBe(400);
    expect((await request(path,{...body,text:'不要把第二段加到画布'})).status).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
    expect(f.state().cards).toEqual([]);
    const [a,b] = await Promise.all([request(path,body),request(path,body)]);
    expect([a.status,b.status]).toEqual([200,200]);
    const receipt = await a.json();
    expect(await b.json()).toEqual(receipt);
    expect(receipt).toMatchObject({commandId:body.requestId,projectId:'p',versions:{thought:expect.any(String)}});
    const cards = f.state().cards;
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({aiOrigin:{mode:'real',chat:provenance},body:{blocks:[{text:'第二段'}]}});
    expect(f.history().undo.at(-1)).toMatchObject({label:'chat.candidate.add',target:{id:cards[0]!.id}});
    f.travel('history.undo'); expect(f.state().cards).toEqual([]);
    f.travel('history.redo'); expect(f.state().cards[0]).toMatchObject({id:cards[0]!.id,aiOrigin:cards[0]!.aiOrigin});
    f.reopen();
    resolve.mockClear().mockRejectedValue(new Error('原生对话已离线'));
    expect(await (await request(path,body)).json()).toEqual(receipt);
    expect((await request(path,{...body,x:31})).status).toBe(409);
    expect((await request(path,{...body,answerRef:{...answerRef,messageId:'另一次回答'}})).status).toBe(409);
    expect(resolve).not.toHaveBeenCalled();
    expect((await request('/api/mapping/execute',{commandId:body.requestId,projectId:'p',type:'chat.candidate.add',expected:null,
      payload:{conversationId,...answerRef,paragraph:2,x:30,y:40}})).status).toBe(403);
    const exported = await request('/api/mapping/projects/p/export.package');
    expect(exported.status).toBe(200);
    f.mapping.execute({commandId:randomUUID(),projectId:'copy',type:'project.import',expected:null,payload:{
      name:'导入副本',base64:Buffer.from(await exported.arrayBuffer()).toString('base64'),
    }},f.human);
    expect(f.mapping.read({type:'project',projectId:'copy'},f.human).cards[0]?.aiOrigin).toEqual(cards[0]!.aiOrigin);
  } finally { await chat.close(); }
});
