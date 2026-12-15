import { expect, it } from 'vitest';
import type { ProjectState } from './api';
import { clipboardCenter, clipboardLibrary, parseClipboard, pastePlan, restoredCopyRefs } from './canvas-snapshot';

const pose = { x: 10, y: 20, width: 280, height: 160 };
const imagePose = { x: 320, y: 20, width: 60, height: 40, rotation: 0 as const };

it('剪贴板带上卡片附件引用的文件，旧包没有附件字段仍能读入', () => {
  const document = parseClipboard(JSON.stringify({
    kind: 'forkwise-canvas-snapshot', version: 1,
    objects: [{
      kind: 'card', sourceId: 'source-card', itemId: 'item-1', stack: 1, title: '资料',
      blocks: [{ id: 'words', type: 'text', text: '笔记' }], tagIds: null, appearance: null, pose,
      attachments: [{ id: 'item', assetId: 'src-file', name: '财报.pdf' }],
    }],
    connectors: [],
  }));
  const state = { tags: [] } as unknown as ProjectState;
  const library = clipboardLibrary(state, document, [{ id: 'src-file', name: '财报.pdf', mime: 'application/pdf', base64: 'aaaa', kind: 'file' }]);
  expect(library?.assets).toEqual([{ id: 'src-file', name: '财报.pdf', mime: 'application/pdf', base64: 'aaaa', kind: 'file' }]);
  const old = parseClipboard(JSON.stringify({
    kind: 'forkwise-canvas-snapshot', version: 1,
    objects: [{ kind: 'card', sourceId: 'source-card', itemId: 'item-1', stack: 1, title: '旧', blocks: [{ id: 'w', type: 'text', text: '正文' }], tagIds: null, appearance: null, pose }],
    connectors: [],
  }));
  expect(old.objects[0] && old.objects[0].kind === 'card' ? old.objects[0].attachments : []).toBeUndefined();
});

it('剪贴板带上卡片和图片引用的标签与媒体，粘贴命令把这份材料交给目标项目', () => {
  const document = parseClipboard(JSON.stringify({
    kind: 'forkwise-canvas-snapshot', version: 1,
    objects: [
      {
        kind: 'card', sourceId: 'source-card', itemId: 'item-1', stack: 1, title: '市场观察',
        blocks: [
          { id: 'words', type: 'text', text: '需求增长' },
          { id: 'pic', type: 'image', assetId: 'src-asset', name: '图.png', mime: 'image/png', naturalWidth: 2, naturalHeight: 3 },
        ],
        tagIds: ['src-defi', 'src-ai'], appearance: null, pose,
      },
      {
        kind: 'image', sourceId: 'source-image', itemId: 'item-2', stack: 2,
        content: { assetId: 'src-asset', crop: { x: 0, y: 0, width: 1, height: 1 } }, pose: imagePose,
      },
    ],
    connectors: [],
  }));
  const state = {
    tags: [
      { id: 'src-ai', name: 'AI', color: '#f8dfc4', deleted: false, versionId: 'v1' },
      { id: 'src-defi', name: 'DeFi', color: '#f8dfc4', deleted: false, versionId: 'v2' },
      { id: 'other', name: '其他', color: '#f1f0ec', deleted: false, versionId: 'v3' },
    ],
  } as ProjectState;
  const library = clipboardLibrary(state, document, [{ id: 'src-asset', name: '图.png', mime: 'image/png', base64: 'aaaa' }]);
  expect(library).toEqual({
    tags: [
      { id: 'src-defi', name: 'DeFi', color: '#f8dfc4' },
      { id: 'src-ai', name: 'AI', color: '#f8dfc4' },
    ],
    assets: [{ id: 'src-asset', name: '图.png', mime: 'image/png', base64: 'aaaa' }],
  });
  const carried = parseClipboard(JSON.stringify({ ...document, library }));
  const plan = pastePlan('q', carried, { x: 30, y: 40 });
  expect(plan.command.projectId).toBe('q');
  if (plan.command.type !== 'canvas.paste') throw new Error('粘贴命令类型错误');
  expect(plan.command.payload.library).toEqual(library);
  const card = plan.command.payload.objects.find(value => value.kind === 'card');
  expect(card && card.kind === 'card' ? card.tagIds : []).toEqual(['src-defi', 'src-ai']);
});

it('剪切信封标明源项目与剪切编号，副本命令不携带剪切标记，恢复选择取快照根身份', () => {
  const document = parseClipboard(JSON.stringify({
    kind: 'forkwise-canvas-snapshot', version: 1,
    cut: { cutId: 'cut-1', sourceProjectId: 'p' },
    objects: [{
      kind: 'card', sourceId: 'source-card', itemId: 'item-1', stack: 1, title: '市场观察',
      blocks: [{ id: 'words', type: 'text', text: '需求增长' }], tagIds: null, appearance: null, pose,
    }],
    connectors: [],
  }));
  expect(document.cut).toEqual({ cutId: 'cut-1', sourceProjectId: 'p' });
  expect(restoredCopyRefs(document)).toEqual([{ kind: 'card', copyId: 'item-1' }]);
  const plan = pastePlan('p', document, { x: 10, y: 10 });
  if (plan.command.type !== 'canvas.paste') throw new Error('粘贴命令类型错误');
  expect('cut' in plan.command.payload).toBe(false);
});

it('嵌套分区的剪切快照只为根生成恢复选择', () => {
  const document = parseClipboard(JSON.stringify({
    kind: 'forkwise-canvas-snapshot', version: 2, roots: ['frame-1'],
    containment: [{ itemId: 'item-1', parentItemId: 'frame-1' }],
    cut: { cutId: 'cut-2', sourceProjectId: 'p' },
    objects: [
      { kind: 'frame', sourceId: 'frame-1', itemId: 'frame-1', stack: 0, name: '分区', background: null, pose: { x: 0, y: 0, width: 400, height: 300 } },
      { kind: 'card', sourceId: 'card-1', itemId: 'item-1', stack: 1, title: '卡', blocks: [{ id: 'w', type: 'text', text: '内容' }], tagIds: null, appearance: null, pose },
    ],
    connectors: [],
  }));
  expect(restoredCopyRefs(document)).toEqual([{ kind: 'frame', copyId: 'frame-1' }]);
});

it('同项目剪切首次搬动只计移动对象，副本中心包括单端线的自由端，来源只用于定位，不写入目标粘贴命令', () => {
  const snapshot = {
    kind: 'forkwise-canvas-snapshot', version: 1, sourceProjectId: 'p',
    objects: [{ kind: 'card', sourceId: 'card-1', itemId: 'item-1', stack: 1, title: '卡',
      blocks: [{ id: 'w', type: 'text', text: '内容' }], tagIds: null, appearance: null, pose }],
    connectors: [{ path: 'straight', start: { kind: 'bound', itemId: 'item-1', side: 'right' },
      end: { kind: 'free', point: { x: 490, y: 220 } } }],
  };
  const document = parseClipboard(JSON.stringify(snapshot));
  expect(document.sourceProjectId).toBe('p');
  expect(clipboardCenter(document, 'move')).toEqual({ x: 150, y: 100 });
  expect(clipboardCenter(document, 'copy')).toEqual({ x: 250, y: 120 });
  expect(clipboardCenter(document, 'legacy')).toEqual({ x: 150, y: 100 });
  const { command } = pastePlan('q', document, { x: 0, y: 0 });
  expect(command.payload).not.toHaveProperty('sourceProjectId');
  expect(() => parseClipboard(JSON.stringify({ ...snapshot, sourceProjectId: 1 }))).toThrow();
});
