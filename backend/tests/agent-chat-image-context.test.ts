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
