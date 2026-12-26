import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import lock from "../package-lock.json" with { type: "json" };
import embedded from "./licenses/editor.json" with { type: "json" };

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// npm 外层许可没有覆盖内嵌数据。将实际写入 renderer.js 的字节与审核过的来源配对。
function embeddedNotices(licenses, used) {
  const { afm, wasm, oniguruma, theme } = embedded;
  const renderer = readFileSync(join(licenses, "../renderer.js"), "utf8");
  if (!renderer.startsWith(embedded.banner)) throw new Error("缺少 Adobe Core 14 度量转换说明");
  for (const { embeddedBy, packageVersion } of [afm, wasm]) {
    if (lock.packages["node_modules/" + embeddedBy].version !== packageVersion) {
      throw new Error("需要核对新版本的内嵌许可 " + embeddedBy);
    }
  }
  const check = (path, encoded, digest) => {
    if (!used.has(path) || !encoded || sha256(Buffer.from(encoded, "base64")) !== digest || !renderer.includes(encoded)) {
      throw new Error("打包内容与内嵌许可不符 " + path);
    }
  };
  const inlined = `node_modules/${wasm.embeddedBy}/dist/wasm-inlined.mjs`;
  check(inlined, readFileSync(inlined, "utf8").match(/atob\("([A-Za-z0-9+/=]+)"\)/)?.[1], wasm.sha256);
  for (const [name, digest] of Object.entries(afm.compressedSha256)) {
    const path = `node_modules/${afm.embeddedBy}/es/${name}`;
    check(path, JSON.parse(readFileSync(path)), digest);
  }
  if (lock.packages["node_modules/@toeverything/theme"].version !== theme.version ||
      sha256(readFileSync(join(licenses, "theme/style.css"))) !== theme.styleSha256) {
    throw new Error("需要核对新版本的主题源码");
  }
  for (const [path, digest] of Object.entries(embedded.files)) {
    const bytes = readFileSync(join("scripts/licenses", path));
    if (sha256(bytes) !== digest) throw new Error("内嵌许可或源码与锁定值不符 " + path);
    mkdirSync(join(licenses, dirname(path)), { recursive: true });
    writeFileSync(join(licenses, path), bytes);
  }
  return [afm, wasm, oniguruma];
}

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
    inventory.push({ name: dir, version, source: resolved, integrity, license: "editor-notices.txt", files,
      ...(dir === "node_modules/@toeverything/theme" ? { sourceCode: embedded.theme } : {}) });
  }
  inventory.push(...embeddedNotices(licenses, used));
  copyFileSync("node_modules/@toeverything/theme/LICENSE", join(licenses, "theme/LICENSE"));
  writeFileSync(join(licenses, "editor-notices.txt"), notices.join("\n"));
  console.log("编辑器打包依赖", packages.size, "输入", used.size);
  return inventory;
}
