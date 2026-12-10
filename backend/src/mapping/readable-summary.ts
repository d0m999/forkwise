import type { Block, ProjectState } from './contracts.js';
import { blockPlainText } from './body-text.js';
import type { ConnectorEndpoint } from './connector-contracts.js';
import type { ExportFrameMember, SharedExportScene } from './external-export-contracts.js';

type SummaryState = ProjectState | SharedExportScene;
type SelectionSummary = { scopeDigest: string; total: number; included: number; gaps: string[]; frameMembers: ExportFrameMember[] };

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function joinedRuns(runs: { text: string }[]): string {
  return runs.map((run) => run.text).join('');
}

function cardTitle(card: { title: string; id: string }): string {
  return `${oneLine(card.title) || '未命名卡片'}（${card.id}）`;
}

function readableBlock(block: Block): string {
  if (block.type === 'image') {
    const label = oneLine(stringField(block.caption) ?? stringField(block.alt) ?? stringField(block.name) ?? stringField(block.assetId) ?? block.id);
    return `正文图片：${label}（${oneLine(stringField(block.name) ?? stringField(block.assetId) ?? block.id)}）`;
  }
  const text = blockPlainText(block).trim();
  if (block.type === 'code') return text ? `代码（${oneLine(stringField(block.language) ?? '未标注')}）：\n${text}` : `代码（${oneLine(stringField(block.language) ?? '未标注')}）：（空代码块）`;
  if (text) return text;
  if (block.type === 'table') return '表格：（空表格）';
  if (block.type === 'divider') return '---';
  if (block.type === 'text' || block.type === 'heading' || block.type === 'listItem' || block.type === 'quote') return '';
  return `未支持块 ${block.type}（${block.id}）：原始结构未展开`;
}

function itemLabel(state: SummaryState, itemId: string, selection = false): string {
  const card = state.cards.find((value) => value.item.id === itemId);
  if (card) return cardTitle(card);
  const text = state.texts?.find((value) => value.item.id === itemId);
  if (text) return `${oneLine(joinedRuns(text.content.runs)) || '独立文字'}（${text.id}/${itemId}）`;
  const shape = state.shapes?.find((value) => value.item.id === itemId);
  if (shape) return `${oneLine(shape.content.shortText) || shape.content.shapeType}（${shape.id}/${itemId}）`;
  const image = state.images?.find((value) => value.item.id === itemId);
  if (image) return `图片 ${image.id}（${itemId}）`;
  const stroke = state.strokes?.find((value) => value.item.id === itemId);
  if (stroke) return `笔迹 ${stroke.id}（${itemId}）`;
  const video = selection && state.videos?.find((value) => value.item.id === itemId);
  if (video) return `${oneLine(video.content.title ?? video.content.site)}（${video.id}）`;
  const group = state.groups?.find((value) => value.itemId === itemId);
  if (group) return `组合（${group.id}）`;
  return `未知对象（${itemId}）`;
}

function endpointLabel(state: SummaryState, endpoint: ConnectorEndpoint, selection: boolean): string {
  if (endpoint.kind === 'free') return `自由点（${endpoint.point.x}, ${endpoint.point.y}）`;
  if ((endpoint.targetKind ?? 'item') === 'frame') {
    const frame = state.frames?.find((value) => value.id === endpoint.itemId);
    return frame ? `${oneLine(frame.name)}（${frame.id}）` : `未知分区（${endpoint.itemId}）`;
  }
  if (selection && endpoint.targetKind === 'group') {
    const group = state.groups?.find((value) => value.itemId === endpoint.itemId);
    return group ? `组合（${group.id}）` : '组合';
  }
  return itemLabel(state, endpoint.itemId, selection);
}

export function readableMarkdown(state: SummaryState, exportedAt: string, selection?: SelectionSummary): string {
  // A shared summary carries visible text only. User text must not turn into
  // an image, raw HTML, a link definition or another Markdown construct.
  const literal = (text: string) => selection ? text
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\`*_{}\[\]()#+.!|~=-]/g, '\\$&')
    .replace(/^[\t ]+/gm, indent => '&nbsp;'.repeat(indent.length)) : text;
  const line = (text: string) => literal(oneLine(text));
  const tags = new Map((state.tags ?? []).map((tag) => [tag.id, tag.name]));
  const lines = [
    `# ${line(state.project.name) || '未命名项目'}`,
    '',
    `项目 id：${line(state.project.id)}`,
    `revision：${state.project.revision}`,
    `导出时间：${exportedAt}`,
    '',
    '> 这是可读摘要，不是完整恢复，也不是备份；它不是完整 JSON、画布图像或本机备份。',
    '',
    ...(selection ? [
      '## 分享覆盖', '',
      `固定选区校验值：${selection.scopeDigest}`,
      `纳入 ${selection.included} / ${selection.total} 个分享对象。`,
      ...(selection.gaps.length ? selection.gaps.map(gap => `- ${gap}`) : ['- 未发现影响当前分享范围的缺口。']),
      '',
    ] : []),
    '## 卡片',
    '',
  ];
  for (const card of state.cards) {
    lines.push(`### ${line(card.title) || '未命名卡片'}`, '', `卡片 id：${line(card.id)}`, '');
    if (card.aiOrigin) lines.push(`内容起点：${card.aiOrigin.mode === 'simulate' ? '模拟整理' : 'AI 候选'}`, '');
    if (card.verificationOrigin) lines.push(`内容起点：${card.verificationOrigin.fixture ? '模拟查证夹具' : 'SEC 披露'} · 原文 SHA-256 ${card.verificationOrigin.hash}`, '');
    if (card.aiOrigin && 'chat' in card.aiOrigin) {
      const source = card.aiOrigin.chat;
      lines.push(`回答来源：项目 ${oneLine(source.projectId)}，对话 ${source.conversationId}，原生会话 ${source.threadId}，回合 ${oneLine(source.turnId)}，消息 ${oneLine(source.messageId)}，第 ${source.paragraph} 段。`, '');
    }
    const cardTags = (card.cardTags?.tagIds ?? []).map((id) => tags.get(id) ?? `已删除标签（${id}）`);
    lines.push(`标签：${cardTags.length ? cardTags.map(line).join('、') : '无'}`, '');
    lines.push(card.body.blocks.map(block => literal(readableBlock(block))).join('\n') || '（无正文）', '');
    const attachments = card.attachments?.items ?? [];
    lines.push(`卡片附件：${attachments.length ? attachments.map((item) => oneLine(item.name)).join('、') : '无'}`, '');
  }

  if (state.frames?.length) {
    lines.push('## 分区', '');
    const frames = new Map(state.frames.map((frame) => [frame.id, frame]));
    const nestedFrames = new Set(selection?.frameMembers.flatMap(member => member.kind === 'frame' ? [member.id] : []));
    const visit = (id: string, depth: number, ancestors: ReadonlySet<string>) => {
      const frame = frames.get(id);
      if (!frame || ancestors.has(id)) {
        lines.push(`${'  '.repeat(depth)}- 无法解析的分区（${id}）`);
        return;
      }
      lines.push(`${'  '.repeat(depth)}- ${line(frame.name)}（${line(frame.id)}）`);
      const nextAncestors = new Set([...ancestors, id]);
      if (selection) {
        for (const member of selection.frameMembers.filter(row => row.frameId === id)) {
          if (member.kind === 'frame') visit(member.id, depth + 1, nextAncestors);
          else {
            const label = member.kind === 'group' ? `组合（${member.id}）` : itemLabel(state, member.id, true);
            lines.push(`${'  '.repeat(depth + 1)}- ${line(label)}`);
          }
        }
        return;
      }
      for (const child of state.frames!.filter((candidate) =>
        state.containment?.some((row) => row.id === candidate.id && row.parent?.kind === 'frame' && row.parent.id === id),
      )) visit(child.id, depth + 1, nextAncestors);
    };
    const roots = state.frames.filter((frame) => {
      if (selection) return !nestedFrames.has(frame.id);
      const parent = state.containment?.find((row) => row.id === frame.id)?.parent;
      return parent?.kind !== 'frame';
    });
    for (const frame of roots) visit(frame.id, 0, new Set());
    lines.push('');
  }

  if (state.connectors?.length) {
    lines.push('## 普通连线', '');
    for (const connector of state.connectors) {
      const label = connector.label?.text ? `；标签：${line(connector.label.text)}` : '；无标签';
      lines.push(`- ${line(endpointLabel(state, connector.start, !!selection))} → ${line(endpointLabel(state, connector.end, !!selection))}${label}（${line(connector.id)}）`);
    }
    lines.push('', '普通连线由用户定义含义；几何和用户定义的含义不是证明、推导、证据或个人立场。', '');
  }

  if (state.attachments?.some((row) => row.target)) {
    lines.push('## 随动批注', '');
    for (const attachment of state.attachments.filter((row) => row.target)) {
      lines.push(`- ${line(itemLabel(state, attachment.id, !!selection))} → ${line(itemLabel(state, attachment.target!.itemId, !!selection))}`);
    }
    lines.push('');
  }

  if (state.texts?.length || state.shapes?.length || state.images?.length || state.strokes?.length || selection && state.videos?.length) {
    lines.push('## 独立对象', '');
    for (const text of state.texts ?? [])
      lines.push(`- 独立文字 ${line(text.id)}：${literal(joinedRuns(text.content.runs)) || '（无文字）'}（对象 ${line(text.item.id)}）`);
    for (const shape of state.shapes ?? [])
      lines.push(`- 形状 ${line(shape.id)}：${literal(shape.content.shortText || shape.content.shapeType)}（对象 ${line(shape.item.id)}）`);
    for (const image of state.images ?? [])
      lines.push(`- 图片 ${line(image.id)}：${selection ? '画布媒体' : image.content.assetId}（对象 ${line(image.item.id)}；原件字节与裁剪结果不在此文件中展开）`);
    for (const stroke of state.strokes ?? [])
      lines.push(`- 笔迹 ${line(stroke.id)}：${stroke.content.penKind}（对象 ${line(stroke.item.id)}；路径不在此文件中展开）`);
    if (selection) for (const video of state.videos ?? [])
      lines.push(`- 视频 ${line(video.id)}：${line(video.content.title ?? video.content.site)}（对象 ${line(video.item.id)}）`);
    lines.push('');
  }

  if (state.groups?.length) {
    lines.push('## 组合', '');
    for (const group of state.groups)
      lines.push(`- 组合 ${line(group.id)}：${group.memberItemIds.map((itemId) => line(itemLabel(state, itemId, !!selection))).join('、')}`);
    lines.push('');
  }

  lines.push(
    '## 不能表达的结构与已知缺口',
    '',
    '- 画布几何、坐标、尺寸、遮挡顺序、图片裁剪与旋转不在此文件中恢复。',
    '- 笔迹路径、图片与卡片附件的原件字节不嵌入此文件；这里只保留可读文字、名称或索引。',
    '- 正文按可读文本写出，不保证完整富文本往返；行内样式、块属性、折叠状态和未知块结构不编造为等价 Markdown。',
    '- 未知块只保留类型与身份提示，原始块内容未在此文件中展开；既有原数据不因摘要被修改。',
    '- 普通连线的几何和用户定义的含义不是证明、推导、证据或个人立场。',
    '- 无权导出的原文不写入摘要，只保留既有来源索引与缺口。',
    '- 旧研究模型中的主张、推导、立场、条件和历史判断不在本文件中；它们仍保留在原项目数据中，本摘要未迁移或改写。',
    '',
  );
  return lines.join('\n');
}
