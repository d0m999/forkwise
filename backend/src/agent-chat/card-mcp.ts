import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import type { NativeRequest } from './codex.js';
import { randomBytes } from 'node:crypto';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { selectionTool, selectionArgs } from './selection-context.js';
import { listPdfTool, readPdfTool, listPdfArgs, readPdfArgs } from './pdf-context.js';
import { findArgs, readArgs, findTool, readTool, type CardTurnContext } from './card-context.js';

export const cardServer = 'forkwise_cards';
export const cardTokenEnv = 'FORKWISE_TURN_CARD_TOKEN';
export type CardToolAccess = { args: string[]; token: string; approve(request: NativeRequest): boolean; observe(method: string, params: unknown): void; cancelReads(): void; close(): Promise<void> };
export interface CardToolReceipt { tool: z.infer<typeof toolNames>; args: unknown; itemId: string; callId: string; confirmed: boolean; citations: readonly string[]; result: { content: { type: 'text'; text: string }[]; isError?: true } }

// The token belongs to one local writer process. Its argv contains only the environment variable's name.
const toolNames = z.enum([findTool, readTool, listPdfTool, readPdfTool, selectionTool]);
const requestScope = z.object({ sessionId: z.string(), threadId: z.string(), itemId: z.string(), callId: z.string(),
  'x-codex-turn-metadata': z.object({ thread_id: z.string(), turn_id: z.string(), model: z.string() }) });
const completion = z.object({ threadId: z.string(), turnId: z.string(), item: z.object({ type: z.literal('mcpToolCall'),
  id: z.string(), server: z.literal(cardServer), tool: toolNames, arguments: z.unknown(), status: z.enum(['completed', 'failed']),
  result: z.object({ content: z.unknown(), structuredContent: z.null(), _meta: z.null() }).nullable(), error: z.unknown() }) });
export async function openCardTools(currentContext: () => CardTurnContext,
  scope: () => { thread: string; turn: string; model: string } | undefined, receipts: CardToolReceipt[], beforeRelease: () => void): Promise<CardToolAccess> {
  const schemas = { [findTool]:findArgs, [readTool]:readArgs, [selectionTool]:selectionArgs,[listPdfTool]:listPdfArgs, [readPdfTool]:readPdfArgs };
  const token = randomBytes(32).toString('base64url');
  let closed = false, reads = new AbortController();
  const pendingPdfs = new Set<Promise<unknown>>();
  function cancelReads() {
    reads.abort();
    reads = new AbortController();
  }
  async function call(tool: z.infer<typeof toolNames>, args: unknown, raw: unknown) {
    const metadata = requestScope.safeParse(raw);
    const owner = scope();
    const valid = metadata.success && owner && owner.thread === metadata.data.threadId && owner.thread === metadata.data.sessionId &&
      metadata.data['x-codex-turn-metadata'].thread_id === owner.thread && metadata.data['x-codex-turn-metadata'].turn_id === owner.turn &&
      metadata.data['x-codex-turn-metadata'].model === owner.model;
    if (!valid || closed) return { content: [{ type: 'text' as const, text: '此回合没有项目读取权限。' }], isError: true };

    let result: CardToolReceipt['result'];
    let citations: string[] = [];
    try {
      const reading = currentContext().call(tool, args, () => {
        if (closed || scope()?.turn !== owner.turn) throw new Error();
        beforeRelease();
      },reads.signal);
      if (tool === readPdfTool) pendingPdfs.add(reading);
      const value = await reading.finally(() => pendingPdfs.delete(reading));
      result = { content: [{ type: 'text', text: JSON.stringify(value) }] };
      citations = (Array.isArray(value) ? value : [value]).flatMap(row => 'citation' in row ? [row.citation] : []);
    } catch {
      result = { content: [{ type: 'text', text: '无法读取本轮获准范围内的项目材料。' }], isError: true };
    }
    receipts.push({ tool, args, itemId: metadata.data.itemId, callId: metadata.data.callId, confirmed: false, citations, result });
    return result;
  }
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp' || req.headers.origin || closed || req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(403).end(); return;
    }
    const mcp = new McpServer({ name: cardServer, version: '1' });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    res.once('close', () => { void mcp.close(); });
    mcp.registerTool(findTool, { description: '按关键词查当前研究项目的卡片，返回匹配的标题与稳定引用。',
      inputSchema: { query: z.string() }, annotations: { readOnlyHint: true, openWorldHint: false } }, (args, extra) => call(findTool, args, extra._meta));
    mcp.registerTool(readTool, { description: '读取当前项目指定卡片的标题或已保存正文。实际引用时在回答中保留返回的 citation。',
      inputSchema: { reference: z.string(), part: z.enum(['title', 'body']) }, annotations: { readOnlyHint: true, openWorldHint: false } }, (args, extra) => call(readTool, args, extra._meta));
    mcp.registerTool(selectionTool,{description:'按需读取本轮选中的组合、分区的成员卡引用，或普通连线的标签和两端卡片。',inputSchema:selectionArgs.shape,
      annotations:{readOnlyHint:true,openWorldHint:false}}, (args,extra)=>call(selectionTool,args,extra._meta));
    mcp.registerTool(listPdfTool, { description:'仅在需要原件时，列出本轮可读的 PDF 文件名与不可变身份。', inputSchema:listPdfArgs.shape,
      annotations:{readOnlyHint:true,openWorldHint:false} }, (args,extra) => call(listPdfTool,args,extra._meta));
    mcp.registerTool(readPdfTool, { description:'读取获准 PDF 指定页的一段文本，页码从 1 开始。引用时保留 citation。',
      inputSchema:readPdfArgs.shape, annotations:{readOnlyHint:true,openWorldHint:false} }, (args,extra) => call(readPdfTool,args,extra._meta));
    // SDK exposes optional callback setters as T | undefined on its own HTTP transport.
    try { await mcp.connect(transport as Transport); await transport.handleRequest(req, res); }
    catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('本机只读工具监听失败。');
  const args = ['-c', `mcp_servers.${cardServer}={url="http://127.0.0.1:${address.port}/mcp",bearer_token_env_var="${cardTokenEnv}"}`];
  return { args, token,
    approve(request) {
      if (request.method !== 'mcpServer/elicitation/request') return false;
      const form = z.object({ threadId: z.string(), turnId: z.string(), serverName: z.literal(cardServer), mode: z.literal('form'),
        _meta: z.object({ codex_approval_kind: z.literal('mcp_tool_call'), tool_name: toolNames, tool_params: z.unknown() }),
        requestedSchema: z.strictObject({ type: z.literal('object'), properties: z.strictObject({}) }) }).safeParse(request.params);
      const owner = scope();
      const ok = form.success && owner && form.data.threadId === owner.thread && form.data.turnId === owner.turn &&
        schemas[form.data._meta.tool_name].safeParse(form.data._meta.tool_params).success;
      request.respond({ result: { action: ok ? 'accept' : 'decline' } });
      return true;
    },
    observe(method, params) {
      if (method !== 'item/completed') return;
      const event = completion.safeParse(params);
      const owner = scope();
      if (!owner || !event.success || event.data.threadId !== owner.thread || event.data.turnId !== owner.turn) return;
      const { item } = event.data;
      const receipt = receipts.find(row => row.callId === item.id && row.tool === item.tool && isDeepStrictEqual(row.args, item.arguments));
      if (receipt && item.status === (receipt.result.isError ? 'failed' : 'completed') && item.error == null &&
          isDeepStrictEqual(item.result?.content,receipt.result.content))
        receipt.confirmed = true;
    },
    cancelReads,
    async close() {
      closed = true;
      cancelReads();
      const ending = new Promise<void>(resolve => server.close(() => resolve()));
      server.closeAllConnections();
      await Promise.allSettled([ending,...pendingPdfs]);
    }
  };
}
