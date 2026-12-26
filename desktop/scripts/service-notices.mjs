import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import lock from "../package-lock.json" with { type: "json" };
import components from "./licenses/age.json" with { type: "json" };

const executables = {
  age: "07af3c9eb6db71ff3a59ab89a08fa7af08bd80bbf4d8295b1c5fe0a61de2dc81",
  "age-keygen": "950cb06b5860ead929d6723d71e9aa126ff6a70f49ed3c7084a1e416dd78f152",
};

export function serviceNotices(target, temp) {
  const licenses = join(target, "licenses");
  const sources = [...components];
  for (const name of ["hono", "@hono/node-server", "@napi-rs/canvas", "@napi-rs/canvas-darwin-arm64"]) {
    const { version, resolved, integrity } = lock.packages["node_modules/" + name];
    // 平台二进制沿用同版本 canvas 的 MIT 许可。
    const owner = name === "@napi-rs/canvas-darwin-arm64" ? "@napi-rs/canvas" : name;
    const license = owner.replace("/", "-") + ".txt";
    if (name === owner) copyFileSync("node_modules/" + owner + "/LICENSE", join(licenses, license));
    sources.push({ name, version, source: resolved, integrity, license });
  }
  copyFileSync("node_modules/@napi-rs/canvas-darwin-arm64/skia.darwin-arm64.node", join(target, "skia.darwin-arm64.node"));
  const source = "https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-arm64.tar.gz";
  const archive = process.env.AGE_ARCHIVE || join(temp, "age.tar.gz");
  if (!process.env.AGE_ARCHIVE) execFileSync("curl", ["-qfsSL", "--max-time", "300", "-o", archive, source]);
  const archiveHash = createHash("sha256").update(readFileSync(archive)).digest("hex");
  if (archiveHash !== "4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876") {
    throw new Error("age 归档校验失败");
  }
  const notices = [...new Set(components.map(item => item.license))];
  for (const file of notices) copyFileSync(join("scripts/licenses", file), join(licenses, file));
  mkdirSync(join(target, "bin"));
  for (const [name, sha256] of Object.entries(executables)) {
    const bytes = execFileSync("tar", ["-xOzf", archive, "age/" + name], { maxBuffer: 8 * 1024 * 1024 });
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(name + " 校验失败");
    writeFileSync(join(target, "bin", name), bytes, { mode: 0o700 });
    sources.push({ name, version: "1.4.0", source, sha256, license: notices });
  }
  return sources;
}
