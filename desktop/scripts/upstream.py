"""在构建前仅提取 ADR 0044 选用的前端源码，压缩包来自锁定提交。"""
from hashlib import sha256
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
import json
import os
import stat
import tarfile

root = Path(".upstream")
root.mkdir(exist_ok=True)
sources = {
    "affine": (
        "https://codeload.github.com/toeverything/AFFiNE/tar.gz/376e3df4bae67b1ae9de8f2f70d3ea5fb620d00f",
        "f4f1045c74d9f5d287b9af89e905429aaa126e3d9d5e2c6c4c4b31f65b1e7da4",
        "82680dff03ec9b0a10f29dcff8ac82b49506d264db1c5e67c6b0eb7ef56e7606",
        ("blocksuite/", "packages/frontend/core/src/blocksuite/", "packages/frontend/core/src/modules/workspace/impls/"),
    ),
    "orca": (
        "https://api.github.com/repos/stablyai/orca/tarball/60819e81bd88699a1ab74fd0d9581a15ef5ae5dd",
        "8a71ba6b86b2808b6ae33e525f0bc84f2370c1e86f80728df9848ea09cd93dfe",
        "b60049987674a76a5919b3fce656ff54682f121e03252e8043b09c1de34f5aaa",
        ("src/renderer/src/", "src/shared/"),
    ),
}

for name, (url, digest, tree, allowed) in sources.items():
    dest = root / name
    if not dest.exists():
        with TemporaryDirectory(dir=root) as stage:
            archive = Path(os.environ.get("EDITOR_ARCHIVES", stage)) / (name + ".tgz")
            if "EDITOR_ARCHIVES" not in os.environ:
                run(["curl", "-qfsSL", "--retry", "2", "--max-time", "600", url, "-o", archive], check=True)
            if sha256(archive.read_bytes()).hexdigest() != digest:
                raise RuntimeError(f"{name} 源码包与锁定值不符")
            with tarfile.open(archive, "r|gz") as data:
                for entry in data:
                    rel = entry.name.partition("/")[2]
                    if entry.isdir() or (not rel.startswith(allowed) and rel not in ("package.json", "LICENSE", "tsconfig.json", "tsconfig.web.json")):
                        continue
                    if not entry.isfile() or ".." in Path(rel).parts or Path(rel).is_absolute():
                        raise ValueError(rel)
                    output = Path(stage) / name / rel
                    output.parent.mkdir(parents=True, exist_ok=True)
                    output.write_bytes(data.extractfile(entry).read())
            (Path(stage) / name).rename(dest)
    checksum = sha256()
    for source in sorted(dest.rglob("*")):
        mode = source.lstat().st_mode
        if stat.S_ISDIR(mode):
            continue
        if not stat.S_ISREG(mode):
            raise RuntimeError(f"上游源码目录包含异常条目 {source}")
        checksum.update(str(source.relative_to(dest)).encode() + b"\0" + sha256(source.read_bytes()).digest())
    if checksum.hexdigest() != tree:
        raise RuntimeError(f"{name} 源码目录与锁定版本不符")

# 利用上游 workspace 的 exports 解析内部引用，不安装 AFFiNE 服务端。
for group in ("affine", "framework"):
    for manifest in (root / "affine/blocksuite" / group).rglob("package.json"):
        pkg = json.loads(manifest.read_text())["name"]
        target = Path("node_modules") / pkg
        target.parent.mkdir(exist_ok=True, parents=True)
        if not target.is_symlink() and not target.exists():
            target.symlink_to(os.path.relpath(manifest.parent, target.parent))
        if target.resolve() != manifest.parent.resolve():
            raise RuntimeError(f"{pkg} 未指向本次构建的源码")
(root / "sources.json").write_text(json.dumps({name: {"source": url, "sha256": digest, "treeSha256": tree} for name, (url, digest, tree, _) in sources.items()}))
