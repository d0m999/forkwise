import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serviceNotices } from "./service-notices.mjs";
import { editorNotices } from "./editor-notices.mjs";
import { build } from "esbuild";
import checksums from "electron/checksums.json" with { type: "json" };
import manifest from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

if (process.platform !== "darwin" || process.arch !== "arm64" ||
    process.versions.node !== manifest.engines.node || process.versions.modules !== "137") {
  throw new Error("请使用 macOS arm64 和 Node 24.4.1 构建");
}
const uiNode = process.env.UI_NODE || "/usr/local/bin/node";
if (execFileSync(uiNode, ["-v"], { encoding: "utf8" }).trim() !== "v22.15.1") {
  throw new Error("UI_NODE 需要指向 Node 22.15.1");
}

mkdirSync("dist", { recursive: true });
const temp = mkdtempSync("dist/.build-");
try {
  const version = manifest.devDependencies.electron;
  const name = `electron-v${version}-darwin-arm64.zip`;
  const zip = process.env.ELECTRON_ARCHIVE || join(temp, name);
  if (!process.env.ELECTRON_ARCHIVE) {
    execFileSync("curl", ["-fsSL", "--max-time", "300", "-o", zip,
      `https://github.com/electron/electron/releases/download/v${version}/${name}`]);
  }
  if (createHash("sha256").update(readFileSync(zip)).digest("hex") !== checksums[name]) {
    throw new Error("Electron 安装包校验失败");
  }
  execFileSync("ditto", ["-xk", zip, temp]);
  const bundle = join(temp, "Electron.app");
  const contents = join(bundle, "Contents");
  const target = join(contents, "Resources/app");
  const licenses = join(target, "licenses");
  mkdirSync(licenses, { recursive: true });
  renameSync(join(contents, "MacOS/Electron"), join(contents, "MacOS/Forkwise"));
  for (const [key, value] of Object.entries({
    CFBundleExecutable: "Forkwise", CFBundleName: "Forkwise",
    CFBundleIdentifier: "local.forkwise.desktop", CFBundleDisplayName: "见岔",
  })) {
    execFileSync("plutil", ["-replace", key, "-string", value, join(contents, "Info.plist")]);
  }
  writeFileSync(join(target, "package.json"), JSON.stringify({
    name: manifest.name, version: manifest.version, main: "main.cjs",
  }));
  await build({
    entryPoints: ["src/main.ts", "src/preload.ts", "src/service.ts", "src/workspace.ts"],
    nodePaths: [join(process.cwd(), "node_modules")], platform: "node", format: "cjs", bundle: true, external: ["electron"],
    // 仅加载随包 macOS arm64 绑定，不在系统目录中搜索字体或替代模块。
    define: { "process.env.DISABLE_SYSTEM_FONTS_LOAD": "true" },
    plugins: [{ name: "canvas-darwin-arm64", setup(context) {
      // 复用 Mapping 的本机词库加载器。CJS 合包后保留原相对目录层级的 URL 语义。
      context.onLoad({ filter: /\/mapping\/search-language\.ts$/ }, ({ path }) => ({
        loader: "ts", contents: readFileSync(path, "utf8").replaceAll("import.meta.url",
          'require("node:url").pathToFileURL(__dirname + "/mapping/src/search-language.js").href'),
      }));
      context.onResolve({ filter: /^\.\/workspace$/ }, ({ importer }) => {
        if (importer.endsWith("/src/service.ts")) return { path: "./workspace.cjs", external: true };
      });
      context.onResolve({ filter: /^\.\/js-binding$/ }, ({ importer }) => {
        if (importer.includes("/@napi-rs/canvas/")) return { path: "./skia.darwin-arm64.node", external: true };
      });
    } }],
    outdir: target, outExtension: { ".js": ".cjs" },
  });
  execFileSync(uiNode, ["scripts/build-ui.mjs", join(target, "renderer.js")], { stdio: "inherit" });
  copyFileSync("src/w3.sql", join(target, "w3.sql"));
  copyFileSync("src/index.html", join(target, "index.html"));
  copyFileSync(process.execPath, join(target, "node"));
  copyFileSync("node_modules/better-sqlite3/prebuilds/darwin-arm64.node", join(target, "better_sqlite3.node"));

  copyFileSync("../LICENSE", join(licenses, "LICENSE"));
  copyFileSync("../NOTICE", join(licenses, "NOTICE"));
  copyFileSync(join(process.execPath, "../../LICENSE"), join(licenses, "node.txt"));
  copyFileSync(join(temp, "LICENSES.chromium.html"), join(licenses, "LICENSES.chromium.html"));
  const sources = [
    { name: "node", version: process.versions.node, source: "https://nodejs.org/dist/" + process.version + "/", license: "node.txt" },
    { name: "Electron macOS arm64", version, license: ["electron.txt", "LICENSES.chromium.html"],
      source: `https://github.com/electron/electron/releases/download/v${version}/${name}`, sha256: checksums[name] },
  ];
  for (const pkg of ["electron", "react", "react-dom", "scheduler", "better-sqlite3", "node-addon-api", "esbuild", "typescript"]) {
    const ext = pkg === "typescript" ? ".txt" : ["node-addon-api", "esbuild"].includes(pkg) ? ".md" : "";
    copyFileSync(`node_modules/${pkg}/LICENSE${ext}`, join(licenses, pkg + ".txt"));
    const { version, resolved, integrity } = lock.packages["node_modules/" + pkg];
    sources.push({ name: pkg, version, source: resolved, integrity, license: pkg + ".txt" });
  }
  const search = "search-vendor";
  mkdirSync(join(target, search, "jieba"), { recursive: true });
  for (const name of ["NOTICE-search.txt", "LICENSE-opencc-js.txt", "LICENSE-opencc-data-Apache-2.0.txt",
    "THIRD_PARTY_LICENSES-opencc-js.md", "opencc-t2cn.js", "jieba/LICENSE.txt", "jieba/jieba_rs_wasm.js", "jieba/jieba_rs_wasm_bg.wasm"]) {
    const source = join("../prototype/open-canvas-r2-20261011/vendor", name);
    copyFileSync(source, join(target, search, name));
    sources.push({ name, source, sha256: createHash("sha256").update(readFileSync(source)).digest("hex"),
      license: ["../search-vendor/NOTICE-search.txt"] });
  }
  sources.push(...serviceNotices(target, temp), ...editorNotices(licenses));
  writeFileSync(join(licenses, "sources.json"), JSON.stringify(sources, null, 2));
  rmSync("dist/Forkwise.app", { recursive: true, force: true });
  renameSync(bundle, "dist/Forkwise.app");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
