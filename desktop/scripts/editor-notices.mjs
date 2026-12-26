import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import lock from "../package-lock.json" with { type: "json" };

export function editorNotices(licenses) {
  const upstream = JSON.parse(readFileSync(".upstream/sources.json"));
  const graph = JSON.parse(readFileSync(".upstream/graph.json"));
  const used = new Set(Object.values(graph.outputs).flatMap(output =>
    Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput).map(([path]) => path)));
  const packages = new Set();
  const inventory = [];
  for (const [name, source] of Object.entries(upstream)) {
    copyFileSync(`.upstream/${name}/LICENSE`, join(licenses, name + ".txt"));
    inventory.push({ name, ...source, license: name + ".txt" });
  }
  for (const file of used) {
    if (!file.startsWith("node_modules/")) continue;
    let dir = dirname(file);
    while (!lock.packages[dir] && dir !== ".") dir = dirname(dir);
    if (dir === ".") throw new Error("未锁定的 UI 依赖 " + file);
    packages.add(dir);
    if (dir !== "node_modules/@toeverything/theme") continue;
    const relative = posix.relative(dir, file);
    const dest = join(licenses, "theme");
    mkdirSync(dest, { recursive: true });
    if (file.endsWith(".css")) {
      copyFileSync(file, join(dest, "style.css"));
      continue;
    }
    const map = JSON.parse(readFileSync(file + ".map"));
    for (const [i, source] of map.sources.entries()) {
      const path = posix.join(dirname(relative), source);
      if (!path.startsWith("src/") || !map.sourcesContent[i]) throw new Error("主题源码不完整 " + path);
      mkdirSync(join(dest, dirname(path)), { recursive: true });
      writeFileSync(join(dest, path), map.sourcesContent[i]);
    }
  }
  const notices = [];
  for (const dir of [...packages].sort()) {
    const { version, resolved, integrity } = lock.packages[dir];
    const files = readdirSync(dir).filter(name => /^(licen[cs]e|notice|copying)/i.test(name))
      .map(name => join(dir, name)).filter(path => lstatSync(path).isFile());
    if (dir === "node_modules/remark-math") files.push("scripts/remark-math.LICENSE");
    if (!files.length) throw new Error("缺少许可文件 " + dir);
    notices.push(`\n--- ${dir} ${version} ---\n`, ...files.map(path => readFileSync(path, "utf8")));
    inventory.push({ name: dir, version, source: resolved, integrity, license: "editor-notices.txt", files });
  }
  copyFileSync("node_modules/@toeverything/theme/LICENSE", join(licenses, "theme/LICENSE"));
  writeFileSync(join(licenses, "editor-notices.txt"), notices.join("\n"));
  console.log("编辑器打包依赖", packages.size, "输入", used.size);
  return inventory;
}
