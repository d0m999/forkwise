import { execFile } from 'node:child_process';
import { constants, accessSync, mkdirSync, realpathSync, rmdirSync, statSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import type { ProjectDirectory, WorkspaceDirectorySelection } from './contracts.js';
import { DomainError, requireThat } from '../domain/errors.js';

export type { ProjectDirectory } from './contracts.js';

export function inspectProjectDirectory(path: string): ProjectDirectory {
  try {
    const canonical = realpathSync.native(path);
    const info = statSync(canonical, { bigint: true });
    if (!info.isDirectory()) throw new Error();
    accessSync(canonical, constants.R_OK | constants.X_OK);
    return { path: canonical, identity: `${info.dev}/${info.ino}` };
  } catch {
    throw new DomainError('PROJECT_DIRECTORY_UNAVAILABLE', '工作目录不存在或无法访问，请重新选择文件夹。', 409);
  }
}

export function bindProjectDirectory(db: Database.Database, parent: string | undefined, projectId: string,
  { name, workspaceDirectory }: { name: string; workspaceDirectory?: WorkspaceDirectorySelection | undefined },
  onCreated?: (rollback: () => void) => void) {
  if (!parent && !workspaceDirectory) return; // Legacy mapping-only host.
  requireThat(parent && workspaceDirectory, 'PROJECT_DIRECTORY_REQUIRED', '创建项目时请选择工作目录。', 400);
  let path: string;
  if (workspaceDirectory.mode === 'existing') {
    path = workspaceDirectory.path;
  } else {
    requireThat(name !== '.' && name !== '..' && basename(name) === name && !name.includes('\0'),
      'INVALID_PROJECT_DIRECTORY', '项目名不能用作文件夹名，请更改名称或选择已有文件夹。', 400);
    try {
      mkdirSync(parent, { recursive: true, mode: 0o700 });
      path = join(realpathSync.native(parent), name);
      if (db.prepare('SELECT 1 FROM mapping_project_directories WHERE path=?').get(path)) throw directoryConflict();
      if (mkdirSync(path, { recursive: true, mode: 0o700 }) && onCreated) {
        const created = inspectProjectDirectory(path);
        onCreated(() => {
          // Only remove our own empty directory if the database transaction failed.
          try {
            if (inspectProjectDirectory(path).identity === created.identity) rmdirSync(path);
          } catch { /* Preserve a directory that changed or acquired files. */ }
        });
      }
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('PROJECT_DIRECTORY_UNAVAILABLE', '无法创建默认工作目录，请检查权限或另选文件夹。', 409);
    }
  }
  setProjectDirectory(db, projectId, path);
}

function directoryConflict() {
  return new DomainError('PROJECT_DIRECTORY_CONFLICT', '该工作目录已绑定其他项目，请选择另一文件夹。', 409);
}

export function setProjectDirectory(db: Database.Database, projectId: string, path: string) {
  requireThat(isAbsolute(path), 'INVALID_PROJECT_DIRECTORY', '请选择本机的绝对目录。', 400);
  const actual = inspectProjectDirectory(path);
  if (db.prepare('SELECT 1 FROM mapping_project_directories WHERE project_id<>? AND (path=? OR identity=?)').get(projectId, actual.path, actual.identity))
    throw directoryConflict();
  db.prepare(`INSERT INTO mapping_project_directories(project_id,path,identity) VALUES(?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET path=excluded.path, identity=excluded.identity`)
    .run(projectId, actual.path, actual.identity);
}

export async function chooseProjectDirectory(signal?: AbortSignal, language?: 'zh-CN' | 'en'): Promise<string | null> {
  requireThat(process.platform === 'darwin', 'DIRECTORY_PICKER_UNAVAILABLE', '请选择 Mac 正式工作台打开本机文件夹选择器。', 503);
  // JSON encodes newlines in legal macOS paths. No request data enters the script.
  const script = `ObjC.import('AppKit')
    const app = $.NSApplication.sharedApplication;
    app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
    app.activateIgnoringOtherApps(true);
    const panel = $.NSOpenPanel.openPanel;
    panel.canChooseDirectories = true;
    panel.canChooseFiles = false;
    panel.canCreateDirectories = true;
    panel.allowsMultipleSelection = false;
    panel.prompt = '${language === 'en' ? 'Choose folder' : '选用文件夹'}';
    JSON.stringify(panel.runModal === $.NSModalResponseOK ? ObjC.unwrap(panel.URL.path) : null)`;
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { signal });
    return JSON.parse(stdout) as string | null;
  } catch {
    throw new DomainError('DIRECTORY_PICKER_UNAVAILABLE', '无法打开 Mac 文件夹选择器，请重试。', 503);
  }
}
