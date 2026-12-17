import { readNativePreview } from "./agent-chat-preview";
import { expect, test } from 'vitest';
import { nativeToolMessage, inputActivityMessage } from '../../backend/src/agent-chat/tool-activity';
import { chatText, toolRecordText, chatFeedback } from './chat-language';
import { matchingChatMentions } from './chat-mention-picker';

const ui = chatText('en');
const scope = { conversationId: 'example', threadId: 'thread', turnId: 'turn' };

test('工具记录只翻译应用生成的标签，命令、目录、输出、补丁和问题逐字保留', () => {
  const command = nativeToolMessage({ id: 'a', type: 'commandExecution', command: 'echo 工作目录 🐈',
    cwd: '/工作目录', exitCode: 0, aggregatedOutput: '退出码 1\n失败', status: 'completed' }, scope, 'completed');
  expect(command.text).toBe('已完成\necho 工作目录 🐈\n工作目录 /工作目录\n退出码 0\n退出码 1\n失败');
  expect(toolRecordText(command.text, command.tool, ui)).toBe('Completed\necho 工作目录 🐈\nWorking directory /工作目录\nExit code 0\n退出码 1\n失败');
  const file = nativeToolMessage({ id: 'b', type: 'fileChange', changes: [
    { kind: { type: 'update', movePath: '新增' }, path: '删除', diff: '修改 A\n移动至 B' },
  ], status: 'inProgress' }, scope, 'interrupted');
  expect(toolRecordText(file.text, file.tool, ui)).toBe('Turn interrupted. Tool result unconfirmed.\nUpdated 删除\nMoved to 新增\n修改 A\n移动至 B');
  const input = inputActivityMessage({ ...scope, itemId: 'q' }, [{ header: '失败', question: '已完成' }], 'unverified', true);
  expect(toolRecordText(input.text, input.tool, ui)).toBe('Outcome unconfirmed\n失败\n已完成\nPosition within the turn unconfirmed.');
  expect(toolRecordText(input.text, input.tool, chatText('zh-CN'))).toBe(input.text);
  expect(toolRecordText('已完成\n退出码 1', { ...scope, itemId: "old", status: "completed", kind: "commandExecution", summary: "" }, ui)).toBe('Completed\n退出码 1');
});

test('英文搜索区分空标题和真实中文标题', () => {
  const cards = ['', '未命名卡片'].map((title, index) => ({ cardId: String(index), title, body: '', reading: false, selected: false }));
  expect(matchingChatMentions(cards, 'untitled card', 'en').map(row => row.cardId)).toEqual(['0']);
  expect(matchingChatMentions(cards, '未命名卡片', 'en').map(row => row.cardId)).toEqual(['1']);
});

test('未确认中断、模型拒绝、过期授权和未留存回执均不显示成功', () => {
  expect(chatFeedback('中断未确认。暂时无法处理原生请求。', ui)).toBe('Stop unconfirmed. Couldn’t process the native request.');
  expect(chatFeedback('见岔只允许 gpt-6.1-terra，本轮未发送。', ui)).toContain('Turn not sent');
  expect(chatFeedback('见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。', ui)).toContain('unconfirmed');
  expect(chatFeedback('此外部会话已结束申请', ui)).toContain('no longer pending');
  expect(chatFeedback('已取得 SEC 原文，未能在本机保存可核对副本。', ui)).toContain('not saved');
  expect(chatFeedback('未知原始诊断', ui)).toContain('未知原始诊断');
});

test('流式工具标签范围必须有序且位于原文内', async () => {
  const activity = nativeToolMessage({ id: 'tool', type: 'commandExecution', command: '工作目录', cwd: '/tmp' }, scope, 'inProgress');
  const stream = (labelRanges: number[][]) => {
    const event = { ...scope, projectId: 'project', model: 'sample', state: 'active', revision: 1, checkOrder: 1,
      messages: [], activities: [{ ...activity, tool: { ...activity.tool, projectId: 'project', model: 'sample', labelRanges } }] };
    return readNativePreview(new Response('data: ' + JSON.stringify(event) + '\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }), () => {});
  };
  await expect(stream(activity.tool.labelRanges)).resolves.toBeUndefined();
  await expect(stream([[0, 3], [2, 5]])).rejects.toThrow('格式无效');
  await expect(stream([[0, activity.text.length + 1]])).rejects.toThrow('格式无效');
});

test('外部会话恢复和工作目录错误提供英文操作说明', () => {
  expect(chatFeedback('无法启动或恢复这段原生 Codex 会话。', ui)).toContain('start or resume');
  expect(chatFeedback('Codex 回报的工作目录与项目不符。', ui)).toContain('different working directory');
  expect(chatFeedback('Codex 未返回独立的空会话，本轮未发送。', ui)).toContain('Turn not sent');
});
