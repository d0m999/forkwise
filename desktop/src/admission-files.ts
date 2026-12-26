import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export function identity(path: string) {
  const info = lstatSync(path, { bigint: true });
  return [info.dev, info.ino, info.birthtimeNs].join("/");
}

// 只清理本实例创建的检查文件。持有租约后还可回收异常中断留下的上次检查。
export function clearAdmission(dir: string, attempt?: string) {
  const directory = lstatSync(dir, { throwIfNoEntry: false });
  if (!directory) return;
  if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077)) {
    throw new Error("检查目录不安全");
  }
  const files = readdirSync(dir).filter(name => !attempt || name.startsWith(attempt + "."));
  for (const name of files) {
    const info = lstatSync(join(dir, name));
    if (!/^[a-f0-9]{32}\.sqlite(?:-wal|-shm)?$/.test(name) ||
        !info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.()) throw new Error("未知检查文件");
  }
  for (const name of files) unlinkSync(join(dir, name));
}
