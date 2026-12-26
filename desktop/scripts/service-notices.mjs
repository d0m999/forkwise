import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import lock from "../package-lock.json" with { type: "json" };
import components from "./licenses/age.json" with { type: "json" };

const executables = {
  age: "07af3c9eb6db71ff3a59ab89a08fa7af08bd80bbf4d8295b1c5fe0a61de2dc81",
  "age-keygen": "950cb06b5860ead929d6723d71e9aa126ff6a70f49ed3c7084a1e416dd78f152",
};

const digest = data => createHash("sha256").update(data).digest("hex");

function canvasNotices(target, license) {
  const dir = "scripts/licenses/canvas";
  const manifest = readFileSync(join(dir, "canvas.json"));
  // 此清单绑定上游锁文件、归属、许可原文和对应源码。换版本时须一起核对。
  if (digest(manifest) !== "b8ce54cff182b08410814ef5eb1296b03eebd48639bd91fbb116e4e216cd9dc7") {
    throw new Error("原生画布许可清单与审核版本不符");
  }
  const { texts, ...index } = JSON.parse(manifest);
  const { name, version, source, sha256 } = index;
  const platform = join("node_modules", name);
  const installed = JSON.parse(readFileSync(join(platform, "package.json")));
  const owner = JSON.parse(readFileSync("node_modules/@napi-rs/canvas/package.json"));
  const pinned = lock.packages[platform];
  const binary = "skia.darwin-arm64.node";
  if (installed.name !== name || installed.version !== version || installed.main !== binary ||
      owner.name !== "@napi-rs/canvas" || owner.version !== version || owner.optionalDependencies[name] !== version ||
      lock.packages["node_modules/@napi-rs/canvas"].version !== version ||
      pinned.version !== version || pinned.resolved !== source) {
    throw new Error("原生画布包版本或来源与许可清单不符");
  }
  copyFileSync(join(platform, binary), join(target, binary));
  if (digest(readFileSync(join(target, binary))) !== sha256) throw new Error("原生画布二进制与许可清单不符");

  const output = join(target, "licenses/canvas");
  const notices = [index.description, index.mpl, ...index.credits];
  index.texts = {};
  for (const [hash, { components, text }] of Object.entries(texts)) {
    if (digest(text) !== hash) throw new Error("原生画布许可原文不符 " + hash);
    notices.push(`--- ${components.join("\n")} ---\nSHA-256 ${hash}\n\n${text}`);
    index.texts[hash] = { components, bytes: Buffer.byteLength(text) };
  }
  for (const [file, hash] of Object.entries(index.files)) {
    const bytes = readFileSync(join(dir, file));
    if (digest(bytes) !== hash) throw new Error("原生画布对应源码不符 " + file);
    mkdirSync(join(output, dirname(file)), { recursive: true });
    writeFileSync(join(output, file), bytes);
  }
  for (const { localSource, notices } of Object.values(index.rust)) {
    if (localSource) writeFileSync(join(output, localSource, "LICENSE"), texts[notices.LICENSE].text);
  }
  writeFileSync(join(output, "NOTICES.txt"), notices.join("\n\n"));
  writeFileSync(join(output, "sources.json"), JSON.stringify(index, null, 2));
  return { name, version, source, integrity: pinned.integrity, sha256, license: [license, "canvas/NOTICES.txt"],
    sourceCode: { location: "canvas/mpl/", instructions: "canvas/sources.json" } };
}

export function serviceNotices(target, temp) {
  const licenses = join(target, "licenses");
  const sources = [...components];
  for (const name of ["hono", "@hono/node-server", "@napi-rs/canvas"]) {
    const { version, resolved, integrity } = lock.packages["node_modules/" + name];
    const license = name.replace("/", "-") + ".txt";
    copyFileSync("node_modules/" + name + "/LICENSE", join(licenses, license));
    sources.push({ name, version, source: resolved, integrity, license });
    if (name === "@napi-rs/canvas") sources.push(canvasNotices(target, license));
  }
  const source = "https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-arm64.tar.gz";
  const archive = process.env.AGE_ARCHIVE || join(temp, "age.tar.gz");
  if (!process.env.AGE_ARCHIVE) execFileSync("curl", ["-qfsSL", "--max-time", "300", "-o", archive, source]);
  const archiveHash = digest(readFileSync(archive));
  if (archiveHash !== "4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876") {
    throw new Error("age 归档校验失败");
  }
  const notices = [...new Set(components.map(item => item.license))];
  for (const file of notices) copyFileSync(join("scripts/licenses", file), join(licenses, file));
  mkdirSync(join(target, "bin"));
  for (const [name, sha256] of Object.entries(executables)) {
    const bytes = execFileSync("tar", ["-xOzf", archive, "age/" + name], { maxBuffer: 8 * 1024 * 1024 });
    if (digest(bytes) !== sha256) throw new Error(name + " 校验失败");
    writeFileSync(join(target, "bin", name), bytes, { mode: 0o700 });
    sources.push({ name, version: "1.4.0", source, sha256, license: notices });
  }
  return sources;
}
