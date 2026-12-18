import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import {
  existsSync,
  lstatSync,
  readFileSync,
  openSync,
  closeSync,
  fstatSync,
  ftruncateSync,
  writeFileSync,
  constants,
} from 'node:fs';
import { homedir } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainError, requireThat } from './domain/errors.js';
import type { CommitOptions } from './mapping/mapping.js';
import type { VerificationSource } from './mapping/verification.js';
import type { ImagePermission } from './agent-chat/image-context.js';
import type { SelectionPermission } from './agent-chat/selection-context.js';
import type { PdfPermission } from './agent-chat/pdf-context.js';
import type { CardPermission } from './agent-chat/card-context.js';
import type { ChatModel } from './agent-chat/codex.js';
import type { ProjectDirectory } from './mapping/project-directory.js';
import type { OpenAIChatProvider } from './agent-chat/openai-chat.js';

import type { HandoffPermission } from './agent-chat/handoff.js';

export async function startWorkspace(host: {
  nativeProjectPlan?: true;
  allowSyntheticHandoff?: HandoffPermission;
  allowSyntheticImage?: ImagePermission;
  allowSyntheticCard?: CardPermission;
  allowSyntheticPdf?: PdfPermission;
  allowSyntheticSelection?: SelectionPermission;
  allowSyntheticHistory?: (sample: { threadId: string; cwd: string; model: ChatModel; sha256: string }) => boolean;
  allowSyntheticTools?: (cwd: string, model: ChatModel) => boolean;
  allowSyntheticDirectory?: (directory: ProjectDirectory) => boolean;
  openAIChat?: OpenAIChatProvider;
  verificationSource?: VerificationSource;
  bilibiliTransport?: CommitOptions['bilibiliTransport'];
  metadataTransport?: CommitOptions['metadataTransport'];
} = {}) {
  const openAIChatKey = process.env.FORKWISE_OPENAI_CHAT_API_KEY;
  const organizeApiKey = process.env.OPENAI_API_KEY;
  delete process.env.FORKWISE_OPENAI_CHAT_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const directory = process.env.FORKWISE_DATA_DIR;
  if (!directory)
    throw new Error('请显式设置 FORKWISE_DATA_DIR 为新的开放工作台目录；不读取旧 .data');
  const port = Number(process.env.FORKWISE_PORT ?? 8790);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('FORKWISE_PORT 必须为 1024–65535');
  const webRoot = resolve(fileURLToPath(new URL('../workspace/', import.meta.url)));
  if (!existsSync(resolve(webRoot, 'index.html')) || !existsSync(resolve(webRoot, 'build-info.json')))
    throw new Error('开放工作台尚未构建，请先运行 npm run build:workspace；旧入口未改变');
  const { version } = JSON.parse(readFileSync(resolve(webRoot, 'build-info.json'), 'utf8')) as { version: string };
  const origin = `http://127.0.0.1:${port}`;
  // 环境校验先于工作台模块加载：缺目录时立即失败，不因新增映射模块拖慢启动。
  const { openMapping, openDatabase } = await import('./mapping/storage.js');
  const { createWorkspaceApp } = await import('./mapping/http.js');
  const { AgentChat, openAgentChatDirectory } = await import('./agent-chat/chat.js');
  const { openAIChatProvider } = await import('./agent-chat/openai-chat.js');
  const { SEC_UNCONFIGURED } = await import('./mapping/verification.js');
  const qualification = process.env.FORKWISE_OPENAI_ORGANIZE_QUALIFICATION;
  let organizeConfig: Pick<CommitOptions, 'organizeModel' | 'organizeBlockedReason'>;
  try {
    requireThat(qualification, 'ORGANIZE_MODEL_UNCONFIGURED', '尚未登记目标 OpenAI API 项目的核验记录。');
    let raw: unknown;
    try {
      raw = JSON.parse(qualification);
    } catch {
      throw new DomainError('INVALID_QUALIFICATION', 'OpenAI API 项目资格记录的 JSON 格式无效。');
    }
    const { z } = await import('zod');
    const reference = z.string().trim().min(1);
    const verified = z.object({ passed: z.literal(true), reference }).strict();
    const record = z.object({
      projectId: z.string().min(1),
      model: z.object({ id: z.string().min(1), responsesStructuredOutput: verified }).strict(),
      retentionPolicy: z.object({
        reference,
        disclosure: z.string().trim().min(1).max(500),
      }).strict(),
      noTraining: verified,
      dataSharingOff: verified,
      // Older records may include an effective date. Only the reference is required.
      agreement: z.object({ reference, effectiveDate: z.unknown().optional() }).strict(),
    }).strict().safeParse(raw);
    if (!record.success) {
      const fields: Record<string, string> = {
        projectId: 'OpenAI API 项目标识',
        model: '模型 ID 或 Responses API 结构化输出核验依据',
        retentionPolicy: '留存政策核验依据或发送前告知',
        noTraining: '不用于训练的核验依据',
        dataSharingOff: '关闭数据共享的核验依据',
        agreement: '适用协议引用',
      };
      const field = String(record.error.issues[0]?.path[0] ?? '');
      const reason = Object.hasOwn(fields, field)
        ? `OpenAI API 项目资格记录中的${fields[field]}缺失或无效。`
        : 'OpenAI API 项目资格记录的字段格式无效。';
      throw new DomainError('INVALID_QUALIFICATION', reason);
    }
    const { projectId, model: { id: model }, retentionPolicy } = record.data;
    const { OPENAI_ORGANIZE_MODEL, openAIOrganizeModel } = await import('./mapping/organize-openai.js');
    requireThat(model === OPENAI_ORGANIZE_MODEL, 'INVALID_MODEL', '请配置目标项目已核验的 gpt-6-luna。');
    requireThat(organizeApiKey, 'ORGANIZE_MODEL_UNCONFIGURED', '缺少 OpenAI API 凭据。');
    organizeConfig = { organizeModel: openAIOrganizeModel({
      apiKey: organizeApiKey, projectId, retentionDisclosure: retentionPolicy.disclosure,
    }) };
  } catch (cause) {
    if (!(cause instanceof DomainError)) throw cause;
    organizeConfig = { organizeBlockedReason: cause.message };
  }
  let verificationSource = host.verificationSource;
  if (!verificationSource && process.env.SEC_USER_AGENT) {
    const { SecClient, SourceError } = await import('@forkwise/public-data-core');
    try {
      verificationSource = { client: new SecClient({
        userAgent: process.env.SEC_USER_AGENT,
        cacheDirectory: null,
      }) };
    } catch (cause) {
      if (!(cause instanceof SourceError)) throw cause;
      verificationSource = { blockedReason: cause.message };
    }
  }
  const options: CommitOptions = {
    ...organizeConfig,
    ...(host.metadataTransport ? { metadataTransport: host.metadataTransport } : {}),
    ...(host.bilibiliTransport ? { bilibiliTransport: host.bilibiliTransport } : {}),
    verificationSource: verificationSource ?? { blockedReason: SEC_UNCONFIGURED },
    defaultProjectParent: resolve(homedir(), 'Documents', '见岔'),
    workspaceBackup: {
      version,
      recipient: process.env.FORKWISE_BACKUP_RECIPIENT,
      identityFile: process.env.FORKWISE_BACKUP_IDENTITY,
    },
  };
  const data = directory;
  let mapping = openMapping(data, options);
  const control = mapping.activation!;
  const openAIChat = host.openAIChat ?? openAIChatProvider(process.env.FORKWISE_OPENAI_CHAT_QUALIFICATION, openAIChatKey);
  let resumeKey: string | undefined;
  let credentials: string | undefined;
  let switching = false;
  let closing = false;

  function runtime(mapping: ReturnType<typeof openMapping>) {
    const chatDirectory = openAgentChatDirectory(data, control.chatGeneration);
    const chat = new AgentChat(chatDirectory, version, { ...host, ...(openAIChat ? { openAIChat } : {}), projectDirectory: id => mapping.projectDirectory(id),
      protectedProjectRoots: () => mapping.boundDirectoryPaths(), verificationSource: verificationSource ?? { blockedReason: SEC_UNCONFIGURED } });
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
    };
    const lifetime = new AbortController();
    const app = createWorkspaceApp(mapping, origin, (path) => {
      const file = resolve(webRoot, '.' + path);
      if (
        !file.startsWith(webRoot + sep) ||
        !existsSync(file) ||
        !lstatSync(file).isFile() ||
        !types[extname(file)]
      )
        return new Response('资源不存在', { status: 404 });
      const content = readFileSync(file);
      const marker = (control.active
        ? `<meta name="workspace-generation" content="${control.active.generation}" data-time="${control.active.createdAt}" data-protection="${control.active.protection ?? ''}">`
        : '') + (control.recovered ? '<meta name="workspace-recovered" content="true">' : '');
      return new Response(path === '/index.html' && marker ? content.toString().replace('</head>', marker + '</head>') : content,
        { headers: { 'Content-Type': types[extname(file)]! } });
    }, chat, lifetime.signal, {
      restart(source, digest, createdAt, protection) {
        switching = true;
        resumeKey = randomUUID();
        credentials = undefined;
        setImmediate(() => void restart(source, digest, createdAt, protection).catch(() => {
          console.error('无法重新打开工作台。请使用原目录重启，检查切换记录和启动凭证。');
          process.exitCode = 1;
          switching = false;
          close();
        }));
        return resumeKey;
      },
      resume(key) {
        if (!credentials || key !== resumeKey) return;
        resumeKey = undefined;
        return credentials;
      },
    });
    return { app, chat, lifetime };
  }

  let current = runtime(mapping);
  const server = serve({ fetch: request => current.app.fetch(request), hostname: '127.0.0.1', port });
  server.on('listening', () => {
    const accessPath = resolve(data, 'local-access.json');
    let fd: number | undefined;
    try {
      fd = openSync(accessPath, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
      const info = fstatSync(fd);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o077) !== 0
      )
        throw new Error('启动凭证文件权限不安全');
      const token = mapping.access.issue('human', ['*']);
      const workspaceApproval = mapping.access.workspaceProof(mapping.access.authenticate(token));
      const fragment = new URLSearchParams({ token, workspaceApproval });
      ftruncateSync(fd, 0);
      writeFileSync(fd, JSON.stringify({ url: `${origin}/#${fragment}`, origin }));
      if (switching) {
        if (control.pending) {
          control.complete();
          mapping.backup?.start();
        }
        control.release();
        switching = false;
        credentials = fragment.toString();
      }
      console.log(
        `见岔开放工作台 ${version}：${origin}（仅本机）。请用本机账户打开 ${accessPath} 中的 url；凭证不会输出到日志。`,
      );
    } catch {
      console.error('无法写入仅本人可读的启动凭证，已停止新入口；原入口未改变');
      process.exitCode = 1;
      switching = false;
      close();
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  });
  server.on('error', () => {
    switching = false;
    close();
    console.error('开放工作台启动失败；请检查端口占用，旧入口未改变');
    process.exitCode = 1;
  });

  async function stop() {
    current.lifetime.abort();
    const stopped = new Promise<void>(resolve => server.close(() => resolve()));
    if ('closeIdleConnections' in server) server.closeIdleConnections();
    // Include incomplete preconnections in the stop barrier.
    if ('closeAllConnections' in server) server.closeAllConnections();
    await Promise.all([stopped, current.chat.close(), mapping.backup?.close()]);
    await mapping.close(switching);
  }

  async function restart(source: string, digest: string, createdAt: string, protection?: string) {
    await stop();
    try {
      control.install(source, digest, createdAt, protection);
      mapping = openDatabase(data, options, control);
    } catch {
      control.restore();
      mapping = openDatabase(data, options, control);
      console.error('备份未能启用，已重新打开原工作台。');
    }
    current = runtime(mapping);
    if (closing) {
      switching = false;
      await stop();
      return;
    }
    server.listen(port, '127.0.0.1');
  }

  function close() {
    if (closing) return;
    closing = true;
    if (!switching) void stop();
  }
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
}
