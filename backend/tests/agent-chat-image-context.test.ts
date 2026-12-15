import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { afterEach, expect, it, vi } from 'vitest';
import { inspectProjectDirectory } from '../src/mapping/project-directory.js';
import { AgentChat, openAgentChatDirectory } from '../src/agent-chat/chat.js';
import { CardReader } from '../src/agent-chat/card-context.js';
import { groupFixture, closeGroupFixtures } from './group-fixture.js';

afterEach(closeGroupFixtures);
it('纯卡临时置前遮住固定图，取消置前时恢复；无重叠的连线标签不影响取图', async () => {
  const f = groupFixture(),
    card = f.card(),
    reader = new CardReader(f.mapping, f.human, 'p');
  const source = createCanvas(4, 4),
    c = source.getContext('2d');
  c.fillStyle = 'red';
  c.fillRect(0, 0, 4, 4);
  f.execute({
    type: 'asset.save',
    expected: null,
    payload: {
      id: 'red',
      name: 'red.png',
      mime: 'image/png',
      base64: source.toBuffer('image/png').toString('base64'),
    },
  });
  f.execute({
    type: 'image.create',
    expected: null,
    payload: {
      id: 'plot',
      content: { assetId: 'red', crop: { x: 0, y: 0, width: 1, height: 1 } },
      pose: { ...card.item.pose, width: 48, height: 48, rotation: 0 },
    },
  });
  f.execute({
    type: 'connector.create',
    expected: null,
    payload: {
      id: 'line',
      start: { kind: 'free', point: { x: 0, y: 0 } },
      end: { kind: 'free', point: { x: 700, y: 700 } },
    },
  });
  f.execute({
    type: 'connector.label',
    expected: f.state().connectors![0]!.versionId,
    payload: {
      id: 'line',
      label: { text: '1', position: 0.5, fontSize: 14, color: '#000000', bold: false },
    },
  });
  const targets = reader.imageChips([f.state().images![0]!.item.id]);
  const read = async (raised: string[]) => (await reader.images(targets, raised))!.grant;
  const lower = await read([]),
    covered = await read([card.item.id]);
  expect(lower.pixelSha256).not.toEqual(covered.pixelSha256);
  expect((await read([])).pixelSha256).toEqual(lower.pixelSha256);
});

it('世界坐标内只合成所选裁剪内容，保留图层、空心轮廓和可见笔迹；每轮重新取样', async () => {
  const f = groupFixture(),
    reader = new CardReader(f.mapping, f.human, 'p');
  const source = createCanvas(30, 20),
    c = source.getContext('2d');
  c.fillStyle = '#ff00ff';
  c.fillRect(0, 0, 10, 20);
  c.fillStyle = '#ff0000';
  c.fillRect(10, 0, 10, 20);
  c.fillStyle = '#00ff00';
  c.fillRect(20, 0, 10, 20);
  const image = (id: string, x: number, rotation: 0 | 90 = 0) => {
    f.execute({
      type: 'asset.save',
      expected: null,
      payload: {
        id: id + '-asset',
        name: id + '.png',
        mime: 'image/png',
        base64: source.toBuffer('image/png').toString('base64'),
      },
    });
    f.execute({
      type: 'image.create',
      expected: null,
      payload: {
        id,
        content: { assetId: id + '-asset', crop: { x: 1 / 3, y: 0, width: 2 / 3, height: 1 } },
        pose: { x, y: 40000, width: 20, height: 20, rotation },
      },
    });
    return f.state().images!.find((row) => row.id === id)!;
  };
  const a = image('左', -20000),
    b = image('右', -19990, 90);
  const group = f.group([a.item.id, b.item.id]);
  f.execute({
    type: 'shape.create',
    expected: null,
    payload: {
      id: 'note',
      content: { shapeType: 'rectangle', shortText: '私有便签', fill: '#fff000' },
      pose: { x: -19996, y: 40000, width: 5, height: 20 },
    },
  });
  f.execute({
    type: 'shape.create',
    expected: null,
    payload: {
      id: 'outline',
      content: { shapeType: 'ellipse', shortText: '', strokeWidth: 2 },
      pose: { x: -19981, y: 40003, width: 10, height: 14 },
    },
  });
  const stroke = (id: string, opacity: number, y: number) =>
    f.execute({
      type: 'stroke.create',
      expected: null,
      payload: {
        id,
        content: {
          penKind: 'pen',
          path: [
            { x: 2, y: 2 },
            { x: 8, y: 2 },
          ],
          width: 2,
          color: '#123abc',
          opacity,
        },
        pose: { x: -19990, y, width: 10, height: 4 },
      },
    });
  stroke('transparent', 0, 40004);
  const read = async () => {
    const actual = (await reader.images([{ kind: 'group', id: group.id, title: '组合' }]))!;
    const bitmap = await loadImage(Buffer.from(actual.url.split(',')[1]!, 'base64'));
    const output = createCanvas(bitmap.width, bitmap.height).getContext('2d');
    output.drawImage(bitmap, 0, 0);
    return {
      grant: actual.grant,
      pixel: (x: number, y: number) => Array.from(output.getImageData(x, y, 1, 1).data),
    };
  };
  const first = await read(),
    red = [255, 0, 0, 255],
    green = [0, 255, 0, 255],
    gray = [163, 163, 163, 255];
  expect(first.grant).toMatchObject({
    width: 30,
    height: 20,
    images: [{ itemId: a.item.id }, { itemId: b.item.id }],
  });
  expect(first.pixel(0, 1)).toEqual(red);
  expect(first.pixel(5, 8)).toEqual(gray);
  expect(first.pixel(12, 2)).toEqual(red);
  expect(first.pixel(12, 18)).toEqual(green);
  expect(first.pixel(24, 12)).toEqual(green);
  expect(first.pixel(14, 4)).toEqual(red);
  expect(first.pixel(14, 6)).toEqual(red);
  f.execute({
    type: 'shape.move',
    expected: f.state().shapes!.find((row) => row.id === 'note')!.item.versionId,
    payload: { id: 'note', x: 100, y: 100 },
  });
  const second = await read();
  expect(second.pixel(5, 8)).toEqual(red);
  expect(second.grant.sha256).not.toBe(first.grant.sha256);
  stroke('visible', 1, 40002);
  expect((await read()).pixel(14, 4)).toEqual(gray);
});

it('固定图片标签轮询只读项目内身份，临时选图按对话隔离，重启仅恢复固定图片', async () => {
  const f = groupFixture(),
    reader = new CardReader(f.mapping, f.human, 'p');
  const image = f.image(),
    directory = openAgentChatDirectory(f.directory);
  const host = { projectDirectory: () => inspectProjectDirectory(f.directory) };
  let chat = new AgentChat(directory, 'test', host);
  try {
    const a = chat.create('p').id,
      b = chat.create('p').id;
    chat.changeCards(a, 'p', { pinImages: [image.item.id] }, reader);
    chat.changeCards(b, 'p', { addImages: [image.item.id] }, reader);
    const peek = vi.spyOn(f.mapping, 'read');
    expect(chat.context(a, 'p', reader)).toMatchObject({
      pinnedObjects: [{ kind: 'image', id: image.item.id }],
      pendingObjects: [],
    });
    expect(chat.context(b, 'p', reader)).toMatchObject({
      pinnedObjects: [],
      pendingObjects: [{ kind: 'image', id: image.item.id }],
    });
    expect(peek.mock.calls.map((call) => call[0].type)).toEqual([
      'canvas.image-chips',
      'canvas.image-chips',
    ]);
    await chat.close();
    chat = new AgentChat(directory, 'test', host);
    expect(chat.context(a, 'p', reader).pinnedObjects.map((row) => row.id)).toEqual([
      image.item.id,
    ]);
    expect(chat.context(b, 'p', reader).pendingObjects).toEqual([]);
  } finally {
    await chat.close();
  }
});

it('透明水印 FF 和手写轨迹各自只留下一个实色矩形，均匀半透明与全透明保留其透明度', async () => {
  const f = groupFixture(),
    reader = new CardReader(f.mapping, f.human, 'p');
  const add = (id: string, draw: (c: SKRSContext2D) => void, x = 0) => {
    const canvas = createCanvas(20, 20);
    draw(canvas.getContext('2d'));
    f.execute({
      type: 'asset.save',
      expected: null,
      payload: {
        id: id + '-a',
        name: id + '.png',
        mime: 'image/png',
        base64: canvas.toBuffer('image/png').toString('base64'),
      },
    });
    f.execute({
      type: 'image.create',
      expected: null,
      payload: {
        id,
        content: { assetId: id + '-a', crop: { x: 0, y: 0, width: 1, height: 1 } },
        pose: { x, y: 0, width: 20, height: 20, rotation: 0 },
      },
    });
    return f.state().images!.find((i) => i.id === id)!.item.id;
  };
  const plot = add('底图', (c) => {
    c.fillStyle = 'red';
    c.fillRect(0, 0, 20, 20);
  });
  const targets = reader.imageChips([plot]);
  const pixels = async () => {
    const result = (await reader.images(targets))!;
    const canvas = createCanvas(20, 20).getContext('2d');
    canvas.drawImage(await loadImage(Buffer.from(result.url.split(',')[1]!, 'base64')), 0, 0);
    return (x: number, y: number) => Array.from(canvas.getImageData(x, y, 1, 1).data);
  };
  const red = [255, 0, 0, 255],
    gray = [163, 163, 163, 255];
  add('透明', () => {});
  expect((await pixels())(4, 4)).toEqual(red);
  add('低透明', (c) => {
    c.fillStyle = 'rgba(0,0,0,0.1)';
    c.fillRect(0, 0, 20, 20);
  });
  const low = (await pixels())(4, 4);
  expect(low[0]).toBeGreaterThan(240);
  expect(low[1]).toBeGreaterThan(0);
  add('水印', (c) => {
    for (const x of [2, 10]) {
      c.fillRect(x, 2, 1, 7);
      c.fillRect(x, 2, 4, 1);
      c.fillRect(x, 5, 3, 1);
    }
  });
  const watermarked = await pixels();
  for (let y = 2; y < 9; y++) for (let x = 2; x < 14; x++) expect(watermarked(x, y)).toEqual(gray);
  expect(watermarked(16, 8)).toEqual(low);
  f.execute({
    type: 'stroke.create',
    expected: null,
    payload: {
      id: '写字',
      content: {
        penKind: 'pen',
        path: [
          { x: 1, y: 1 },
          { x: 1, y: 6 },
          { x: 7, y: 6 },
        ],
        width: 2,
        color: '#123456',
        opacity: 1,
      },
      pose: { x: 2, y: 11, width: 10, height: 9 },
    },
  });
  expect((await pixels())(7, 14)).toEqual(gray);
});

it('放大水印后按实际插值边缘匿名遮挡，超过可见边缘仍显示底图', async () => {
  const f = groupFixture(),
    reader = new CardReader(f.mapping, f.human, 'p');
  for (const id of ['plot', 'mask']) {
    const source = createCanvas(2, 2),
      ctx = source.getContext('2d');
    ctx.fillStyle = id === 'plot' ? 'red' : 'black';
    ctx.fillRect(0, 0, id === 'plot' ? 2 : 1, 2);
    f.execute({
      type: 'asset.save',
      expected: null,
      payload: {
        id,
        name: id + '.png',
        mime: 'image/png',
        base64: source.toBuffer('image/png').toString('base64'),
      },
    });
    f.execute({
      type: 'image.create',
      expected: null,
      payload: {
        id,
        content: { assetId: id, crop: { x: 0, y: 0, width: 1, height: 1 } },
        pose: { x: 0, y: 0, width: 96, height: 32, rotation: 0 },
      },
    });
  }
  const image = f.state().images![0]!,
    result = (await reader.images(reader.imageChips([image.item.id])))!;
  const ctx = createCanvas(96, 32).getContext('2d');
  ctx.drawImage(await loadImage(Buffer.from(result.url.split(',')[1]!, 'base64')), 0, 0);
  for (const x of [48, 54, 60, 66])
    expect(Array.from(ctx.getImageData(x, 16, 1, 1).data)).toEqual([163, 163, 163, 255]);
  expect(Array.from(ctx.getImageData(80, 16, 1, 1).data)).toEqual([255, 0, 0, 255]);
});

it('透明主图下面的批注仍被中间的未选卡片遮住，单批注和整图保持相同遮挡', async()=>{
  const f=groupFixture(), reader=new CardReader(f.mapping,f.human,'p');
  f.execute({type:'shape.create',expected:null,payload:{id:'red',content:{shapeType:'rectangle',shortText:'',fill:'#ff0000'},pose:{x:30,y:36,width:24,height:24}}});
  const red=f.state().shapes![0]!;
  f.card('遮挡');
  const canvas=createCanvas(64,64);
  f.execute({type:'asset.save',expected:null,payload:{id:'clear',name:'clear.png',mime:'image/png',base64:canvas.toBuffer('image/png').toString('base64')}});
  f.execute({type:'image.create',expected:null,payload:{id:'plot',content:{assetId:'clear',crop:{x:0,y:0,width:1,height:1}},pose:{x:20,y:30,width:64,height:64,rotation:0}}});
  const plot=f.state().images![0]!;
  f.execute({type:'attachment.attach',expected:{attachment:null,containment:null,target:{itemId:plot.item.id,versionId:plot.item.versionId}},payload:{itemId:red.item.id,targetItemId:plot.item.id}});
  for(const id of [red.item.id,plot.item.id]){
    const result=(await reader.images(reader.imageChips([id])))!;
    expect(result.grant.annotations?.map(row=>row.itemId)).toEqual([red.item.id]);
    const ctx=createCanvas(64,64).getContext('2d');
    ctx.drawImage(await loadImage(Buffer.from(result.url.split(',')[1]!,'base64')),0,0);
    expect(Array.from(ctx.getImageData(20,16,1,1).data)).toEqual([163,163,163,255]);
  }
});

it('整图带三个直接批注，单圈恢复兄弟处的底图，回答仅定位本轮实际引用的摆放',async()=>{
  const {CardTurnContext,displayCardContext}=await import('../src/agent-chat/card-context.js');
  const f=groupFixture(),reader=new CardReader(f.mapping,f.human,'p');
  const bitmap=createCanvas(60,20),paint=bitmap.getContext('2d');
  paint.fillStyle='#ffffff';paint.fillRect(0,0,60,20);
  f.execute({type:'asset.save',expected:null,payload:{id:'sample',name:'sample.png',mime:'image/png',base64:bitmap.toBuffer('image/png').toString('base64')}});
  for(const [id,x] of [['left',0],['right',70]] as const) f.execute({type:'image.create',expected:null,payload:{id,content:{assetId:'sample',crop:{x:0,y:0,width:1,height:1}},pose:{x,y:0,width:60,height:20,rotation:0}}});
  const [left,right]=f.state().images!;
  const marks: NonNullable<ReturnType<typeof f.state>['shapes']> = [];
  for(const [id,x,color] of [['circle',1,'#ff0000'],['green',21,'#00ff00'],['blue',41,'#0000ff']] as const){
    f.execute({type:'shape.create',expected:null,payload:{id,content:{shapeType:id==='circle'?'ellipse':'rectangle',stroke:color,strokeWidth:3,shortText:'',
      ...(id==='green' && {fill:'#ff0000',opacity:0.5})},
      pose:{x,y:2,width:16,height:16}}});
    const mark=f.state().shapes!.find(row=>row.id===id)!;
    f.execute({type:'attachment.attach',expected:{attachment:null,containment:null,target:{itemId:left!.item.id,versionId:left!.item.versionId}},payload:{itemId:mark.item.id,targetItemId:left!.item.id}});
    marks.push(mark);
  }
  const all=(await reader.images(reader.imageChips([left!.item.id,right!.item.id])))!, single=(await reader.images(reader.imageChips([marks[0]!.item.id])))!;
  const sample=async(result:typeof all)=>{
    const ctx=createCanvas(result.grant.width,result.grant.height).getContext('2d');
    ctx.drawImage(await loadImage(Buffer.from(result.url.split(',')[1]!,'base64')),0,0);
    return ([[9,3],[29,3],[49,3],[29,10]] as const).map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));
  };
  const pixels = await sample(all);
  const half = pixels[1]![0]!;
  expect(Math.abs(half - 127.5)).toBeLessThan(2);
  expect(pixels).toEqual([[255,0,0,255],[half,255,half,255],[0,0,255,255],[255,half,half,255]]);
  expect(await sample(single)).toEqual([[255,0,0,255],[255,255,255,255],[255,255,255,255],[255,255,255,255]]);
  expect(single.grant.images.map(i=>i.itemId)).toEqual([left!.item.id]);
  expect(single.grant.annotations).toEqual([{itemId:marks[0]!.item.id,targetItemId:left!.item.id,version:marks[0]!.versionId,poseVersion:marks[0]!.item.versionId,
    attachmentVersion:f.state().attachments!.find(row=>row.id===marks[0]!.item.id)!.versionId}]);
  const turn=new CardTurnContext(reader,'gpt-6-luna',()=>false,'哪张图',[]);
  expect(()=>turn.setImage(single,sample=>sample.sha256===all.grant.sha256)).toThrow();
  turn.setImage(all,sample=>sample.annotations?.length===3 && sample.pixelSha256===all.grant.pixelSha256);
  const marker=turn.record.imageReads!.find(row=>row.itemId===right!.item.id)!.marker;
  const answer={role:'assistant',id:'answer',text:'右图'+marker};
  turn.confirm(answer);
  expect(displayCardContext(answer,turn.record)).toMatchObject({text:'右图',imageSources:[{projectId:'p',itemId:right!.item.id,version:right!.versionId}]});
  expect(displayCardContext({...answer,text:'不同回答'+marker},turn.record).imageSources).toBeUndefined();
});
