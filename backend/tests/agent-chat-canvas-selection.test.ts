import Database from 'better-sqlite3';
import { join } from 'node:path';
import { repeatsScopedPreamble } from '../src/agent-chat/rollout-context.js';
import { afterEach, expect, it, vi } from 'vitest';
import { CardReader, CardTurnContext, displayCardContext, hashText, readTool } from '../src/agent-chat/card-context.js';
import { selectionTool, type SelectionPermission } from '../src/agent-chat/selection-context.js';
import { groupFixture, closeGroupFixtures } from './group-fixture.js';
import { createFrameCommand } from './nested-frame-fixture.js';
import type { CanvasTarget } from '../src/mapping/canvas-context.js';

afterEach(closeGroupFixtures);
const model = 'gpt-6-luna';
function question(reader:CardReader,target:CanvasTarget,allow:SelectionPermission = ()=>true) {
  const snapshot = reader.selection(target)!;
  return new CardTurnContext(reader,model,()=>true,'合成问题',[],[],[],undefined,{pending:[],pinned:[snapshot],allow});
}

it('移出 B 后原组保留 A，加入新 C 保留原身份、撤销重做、刷新下一轮选区', async () => {
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  const a = f.card('a'), b = f.card('b'), group = f.group([a.item.id,b.item.id]);
  const target = {kind:'group' as const,id:group.id};
  const first = question(reader,target);
  expect(first.record.reads).toEqual([]);
  expect(first.input).not.toContain('forkwise:card/p/a');
  f.execute({type:'group.remove-member',expected:{group:group.versionId,containment:f.membership(b.item.id)!.containment},
    payload:{id:group.id,itemId:b.item.id}});
  expect(reader.selection(target)?.members.map(item=>item.cardId)).toEqual(['a']);
  const c = f.card('c'), current = f.state().groups![0]!;
  const add = {type:'group.add-members',expected:{group:current.versionId,parentContainment:null,containment:{[c.item.id]:null}},
    payload:{id:group.id,itemIds:[c.item.id]}};
  const receipt = f.execute(add);
  expect(receipt.changedIds).toContain(group.id);
  expect(f.state().groups![0]).toMatchObject({id:group.id,itemId:group.itemId,memberItemIds:[a.item.id,c.item.id]});
  expect(()=>f.execute(add)).toThrow(/更新/);
  const args = {...target,part:'members'};
  const refs = (ids:string[])=>ids.map(id=>({reference:'forkwise:card/p/'+id}));
  expect(await first.call(selectionTool,args)).toMatchObject({cards:refs(['a','b'])});
  const second = question(reader,target);
  expect(await second.call(selectionTool,args)).toMatchObject({cards:refs(['a','c'])});
  expect(second.record.reads).toEqual([]);
  const cardArgs = {reference:'forkwise:card/p/c',part:'body'};
  expect(await second.call(readTool,cardArgs)).toMatchObject({text:'原始正文',version:c.body.versionId});
  const source = second.record.reads[0]!, answer = {id:'answer',role:'assistant',text:'结果'+source.marker};
  second.confirm(answer,new Set([source.marker]));
  expect(displayCardContext(answer,second.record).sources).toEqual([expect.objectContaining({cardId:'c',version:c.body.versionId})]);
  f.travel('history.undo');
  expect(reader.selection(target)?.members.map(item=>item.cardId)).toEqual(['a']);
  f.travel('history.redo');
  expect(reader.selection(target)?.members.map(item=>item.cardId)).toEqual(['a','c']);
});

it('外层分区包含子分区内的组合与直属卡，组内卡和顶层卡不能越过父分区加入', async () => {
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  for (const pose of [{x:0,y:0,width:1000,height:800},{x:0,y:0,width:400,height:300}]) f.execute(createFrameCommand(f.state(),[],pose));
  const innerA = f.card('inner-a'), innerB = f.card('inner-b');
  const group = f.group([innerA.item.id,innerB.item.id]);
  const add = (id:string,x:number) => f.execute({type:'thought.create',expected:null,payload:{id,title:id,text:'正文',x,y:50}});
  add('direct',600); add('outside',2000);
  const [outer,inner] = f.state().frames!;
  expect(reader.selection({kind:'frame',id:inner!.id})?.members.map(row=>row.cardId)).toEqual(['inner-a','inner-b']);
  const object = question(reader,{kind:'frame',id:outer!.id});
  expect(await object.call(selectionTool,{kind:'frame',id:outer!.id,part:'members'})).toMatchObject({cards:[
    {reference:'forkwise:card/p/inner-a'},{reference:'forkwise:card/p/inner-b'},{reference:'forkwise:card/p/direct'}]});
  const state = f.state(), target = state.cards.find(row=>row.id === 'outside')!;
  expect(()=>f.execute({type:'group.add-members',expected:{group:group.versionId,
    parentContainment:state.containment!.find(row=>row.id === group.itemId)!.versionId,containment:{[target.item.id]:null}},
    payload:{id:group.id,itemIds:[target.item.id]}})).toThrow(/同属/);
});

it('连线按需读标签和有方向的两端卡，历史按精确标签和归属哈希复验，单卡不附带连线', async () => {
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  const a = f.card('a'), b = f.card('b');
  const target = {kind:'connector' as const,id:'edge'};
  f.execute({type:'connector.create',expected:null,payload:{id:target.id,start:{kind:'bound',itemId:b.item.id,side:'right'},
    end:{kind:'bound',targetKind:'item',itemId:a.item.id,side:'left'}}});
  const label = {text:'合成标签',position:0.5,fontSize:14,color:'#000000',bold:false};
  f.execute({type:'connector.label',expected:f.state().connectors![0]!.versionId,payload:{id:target.id,label}});
  const {version} = reader.selection(target)!;
  const identity = {...target,title:'普通连线',version}, labelValue = {...target,version,text:label.text};
  const members = {...target,version,offset:0,cards:[{reference:'forkwise:card/p/b',endpoint:'start'},{reference:'forkwise:card/p/a',endpoint:'end'}],nextOffset:null};
  const grants = new Set([identity,labelValue,members].map(value=>hashText(JSON.stringify(value))));
  const access:SelectionPermission = sample=>sample.projectId === 'p' && sample.model === model && sample.version === version && grants.has(sample.sha256);
  const readLabel = vi.spyOn(reader,'connectorLabel');
  const q = question(reader,target,access);
  expect(q.input).not.toContain(label.text);
  expect(await q.call(selectionTool,{...target,part:'members'})).toEqual(members);
  expect(readLabel).not.toHaveBeenCalled();
  await expect(q.call(selectionTool,{...target,id:'not-selected',part:'label'})).rejects.toThrow();
  f.execute({type:'connector.label',expected:version,payload:{id:target.id,label:{...label,text:'新标签'}}});
  const old = await q.call(selectionTool,{...target,part:'label'});
  expect(old).toMatchObject(labelValue);
  const marker = q.record.selectionGrants!.find(row=>row.part === 'label')!.marker!;
  const answer = {id:'answer',role:'assistant',text:'标签'+marker};
  q.confirm(answer,new Set([marker]));
  expect(displayCardContext(answer,q.record)).toMatchObject({text:'标签',selectionSources:[{...target,version}]});
  grants.delete(hashText(JSON.stringify(members)));
  expect(()=>q.reauthorize()).toThrow();
  const single = new CardTurnContext(reader,model,()=>true,'仅此卡',[reader.read(a.id,'title')]);
  expect(single.record.attached.map(card=>card.cardId)).toEqual([a.id]);
  await expect(single.call(selectionTool,{...target,part:'members'})).rejects.toThrow();
});

it('导入的深层未知块不阻碍其他卡片或该卡加入原组合，成员清单不包含正文', async () => {
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  const a = f.card('a'), b = f.card('b'), regular = f.card('regular'), deep = f.card('deep');
  const group = f.group([a.item.id,b.item.id]), target = {kind:'group' as const,id:group.id};
  const db = new Database(join(f.directory,'workspace.sqlite'));
  try {
    const original = JSON.parse('['.repeat(1100)+'"未经发送的私有内容"'+']'.repeat(1100));
    deep.body.blocks.push({id:'opaque',type:'vendor-block',original});
    db.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(deep),deep.id,'p');
  } finally { db.close(); }
  for (const card of [regular,deep]) {
    const snapshot = reader.selection(target)!;
    f.execute({type:'group.add-members',expected:{group:snapshot.version,parentContainment:null,containment:{[card.item.id]:null}},
      payload:{id:group.id,itemIds:[card.item.id]}});
  }
  const q = question(reader,target);
  const members = await q.call(selectionTool,{...target,part:'members'});
  expect(members).toMatchObject({cards:[a,b,regular,deep].map(row=>({reference:'forkwise:card/p/'+row.id}))});
  expect(JSON.stringify([members,q.input,q.record])).not.toContain('未经发送的私有内容');
  expect(q.record.reads).toHaveLength(0);
});

it('只认可已核验设置在下一序号的完全相同副本', () => {
  const previous = {type:'event_msg',timestamp:'2026-11-28T01:00:00Z',ordinal:31,
    payload:{type:'thread_settings_applied',thread_id:'synthetic',thread_settings:{model:'gpt-6-luna'}}};
  const next = {...previous,timestamp:'2026-11-28T01:00:01Z',ordinal:32};
  expect(repeatsScopedPreamble(previous,next)).toBe(true);
  expect(repeatsScopedPreamble(previous,{...next,ordinal:33})).toBe(false);
  expect(repeatsScopedPreamble(previous,{...next,metadata:{}})).toBe(false);
  expect(repeatsScopedPreamble(previous,{...next,payload:{...next.payload,extra:true}})).toBe(false);
  expect(repeatsScopedPreamble(previous,{...next,payload:{...next.payload,thread_settings:{model:'other'}}})).toBe(false);
});

it('大组只在请求时返回当前页的成员引用，下一页沿用发送时的成员快照', async () => {
  const f = groupFixture(), reader = new CardReader(f.mapping,f.human,'p');
  const cards = Array.from({length:21},(_,index)=>f.card('member-'+index));
  const group = f.group(cards.map(card=>card.item.id));
  const target = {kind:'group' as const,id:group.id}, q = question(reader,target);
  const page = { ...target, part:'members' };
  expect(await q.call(selectionTool,page)).toMatchObject({offset:0,nextOffset:20,
    cards:cards.slice(0,20).map(card=>({reference:'forkwise:card/p/'+card.id}))});
  expect(await q.call(selectionTool,{...page,offset:20})).toMatchObject({offset:20,nextOffset:null,
    cards:[{reference:'forkwise:card/p/member-20'}]});
  expect(q.record.reads).toEqual([]);
});
