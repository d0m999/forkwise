import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import Database from 'better-sqlite3';
import { AgentChat, nativeProjectCheckpointRecovery } from '../src/agent-chat/chat.js';
import { WORKSPACE_APPLICATION_ID, WORKSPACE_DATABASE_FILENAME, WORKSPACE_DATABASE_VERSION } from '../src/mapping/workspace-storage-contract.js';
import type { ProjectDirectory } from '../src/mapping/project-directory.js';

const [workspace, proofFile, mode, ...extra] = process.argv.slice(2);
if (!workspace || !proofFile || !isAbsolute(workspace) || !isAbsolute(proofFile) ||
    (mode !== undefined && mode !== '--apply') || extra.length)
  throw new Error('用法：tsx scripts/recover-native-project-checkpoint.ts <绝对工作台数据目录> <绝对核验 JSON> [--apply]');

const chatDirectory = join(workspace, 'agent-chat');
const databasePath = join(workspace, WORKSPACE_DATABASE_FILENAME);
for (const path of [workspace, chatDirectory, databasePath, proofFile]) {
  const info = lstatSync(path);
  const directory = path === workspace || path === chatDirectory;
  if (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 ||
      !(directory ? info.isDirectory() : info.isFile() && info.nlink === 1))
    throw new Error('需要当前本机账户的私有工作台目录及核验文件。');
}
const proof = nativeProjectCheckpointRecovery.parse(JSON.parse(readFileSync(proofFile, 'utf8')));
const db = new Database(databasePath, { readonly: true, fileMustExist: true });
let chat: AgentChat | undefined;
try {
  if (db.pragma('application_id', { simple: true }) !== WORKSPACE_APPLICATION_ID ||
      db.pragma('user_version', { simple: true }) !== WORKSPACE_DATABASE_VERSION)
    throw new Error('工作台数据库格式不匹配。');
  const directory = db.prepare('SELECT path, identity FROM mapping_project_directories WHERE project_id = ?');
  const projectRoots = db.prepare('SELECT path FROM mapping_project_directories');
  chat = new AgentChat(chatDirectory, 'checkpoint-recovery', {
    nativeProjectPlan: true,
    projectDirectory: id => (directory.get(id) as ProjectDirectory | undefined) ?? null,
    protectedProjectRoots: () => (projectRoots.all() as { path: string }[]).map(row => row.path),
  });
  console.log(JSON.stringify(await chat.recoverNativeProjectCheckpoint(proof, mode === '--apply')));
} finally {
  await chat?.close();
  db.close();
}
