#!/usr/bin/env python3
"""重建千对象性能样本。先用独立 HOME、数据目录和端口启动开放工作台。

python3 fixture-replay.py --data-dir "$RUN_DIR/data" --port "$PORT"
python3 fixture-replay.py --data-dir "$RUN_DIR/data" --port "$PORT" --verify-only

首次造数要求实例中没有项目。请在首次生成或恢复初始布局后执行只读复核。
指纹覆盖卡片文字、坐标、原图字节、笔迹路径和连线，忽略每次重建生成的内部 UUID。
复核另外校验初始外观、标签、附件、归属和画布叠放。
"""
import argparse
import base64
import hashlib
import http.client
import json
import math
from pathlib import Path
import struct
import tempfile
from urllib.parse import parse_qs, urlsplit
import zlib

PROJECT = "canvas-perf-mixed-1000"
PROJECT_ROUTE = "/api/mapping/projects/" + PROJECT
COUNTS = {"cards": 220, "images": 80, "strokes": 300, "connectors": 400}


def chart_png(index):
    width, height = [(256, 144), (320, 180), (480, 270), (640, 360)][index % 4]
    color = [(33, 103, 142), (75, 128, 83), (130, 89, 144), (193, 128, 71)][index % 4]
    fill = tuple((value + 245 * 4) // 5 for value in color)
    curve = [round((0.28 + 0.23 * math.sin(x / width * 6.5 + index)
                    + 0.14 * math.cos(x / width * 10.3 + index * 0.2)) * height) for x in range(width)]
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            if abs(y - curve[x]) <= max(1, width // 240):
                pixel = color
            elif x % (width // 8) == 0 or y % (height // 5) == 0:
                pixel = (210, 220, 224)
            elif curve[x] <= y < height - 10:
                pixel = fill
            else:
                pixel = (244, 247, 243)
            rows.extend(pixel)

    def chunk(kind, data):
        return struct.pack("!I", len(data)) + kind + data + struct.pack("!I", zlib.crc32(kind + data))

    header = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 8)) + chunk(b"IEND", b"")


def cell(i):
    return 400 + (i % 20 - 10) * 322, 240 + (i // 20 - 5) * 186


def seed(api, run_directory):
    def run(operation, key, payload):
        api("POST", "/api/mapping/execute", {
            "commandId": f"perf-{operation}-{key}", "projectId": PROJECT,
            "type": operation, "expected": None, "payload": payload,
        })

    project_directory = tempfile.mkdtemp(prefix=PROJECT + "-files-", dir=run_directory)
    run("project.create", "project", {"name": "千对象混合画布", "workspaceDirectory": {
        "mode": "existing", "path": str(project_directory)}})
    for i in range(12):
        run("asset.save", i, {"id": f"perf-as-{i:02}", "name": f"研究图表-{i:02}.png", "mime": "image/png",
                              "base64": base64.b64encode(chart_png(i)).decode("ascii")})

    titles = ["问题", "材料", "观察", "反例", "依据", "条件", "结论", "推导"]
    for i in range(220):
        x, y = cell(i)
        run("thought.create", i, {"id": f"perf-card-{i:03}", "x": x, "y": y,
            "title": "拖动基准卡" if i == 110 else f"研究{titles[i % len(titles)]} · {i:03}",
            "text": f"这是第 {i:03} 条合成研究记录。" + "核对材料时间与数据口径。" * (1 + i % 3)})
    cards = {c["id"]: c["item"]["id"] for c in api("GET", PROJECT_ROUTE)["cards"]}

    for i in range(80):
        x, y = cell((i * 73 + 11) % 220)
        run("image.create", i, {"id": f"perf-image-{i:03}",
            "content": {"assetId": f"perf-as-{i % 12:02}", "crop": {"x": 0, "y": 0, "width": 1, "height": 1}},
            "pose": {"x": x + 192, "y": y + 103, "width": 116, "height": 65.25, "rotation": 0}})
    for i in range(300):
        x, y = cell((i * 73 + 11) % 220)
        points = 16 * (1 + i % 4)
        path = [{"x": round(3 + j / (points - 1) * 82, 2),
                 "y": round(11 + (3 + 3 * ((i // 10) % 2)) * math.sin(i + 0.24 * j), 2)} for j in range(points)]
        highlighter = i % 4 == 0
        run("stroke.create", i, {"id": f"perf-stroke-{i:03}",
            "content": {"penKind": "highlighter" if highlighter else "pen", "path": path,
                        "color": "#F4C259" if highlighter else "#42647F",
                        "width": 6 if highlighter else 2.5, "opacity": 0.5 if highlighter else 1},
            "pose": {"x": x + (88 if i >= 220 else 6), "y": y + (150 if i >= 220 else 160), "width": 88, "height": 22}})
    edges = [(i, i + 1, "right", "left") for i in range(220) if i % 20 < 19]
    edges.extend((i, i + 20, "bottom", "top") for i in range(191))
    for i, (a, b, start, end) in enumerate(edges):
        run("connector.create", i, {"id": f"perf-line-{i:03}",
            "start": {"kind": "bound", "itemId": cards[f"perf-card-{a:03}"], "side": start},
            "end": {"kind": "bound", "itemId": cards[f"perf-card-{b:03}"], "side": end},
            "path": ["straight", "straight", "elbow", "curve"][i % 4]})


def verify(api):
    state = api("GET", PROJECT_ROUTE)
    counts = {name: len(state[name]) for name in COUNTS}
    if (counts != COUNTS or any(state.get(k) for k in ("shapes", "texts", "groups", "frames", "videos"))
            or len({o["id"] for name in COUNTS for o in state[name]}) != 1000):
        raise SystemExit(f"对象数量与样本不同：{counts}")

    if any(state.get(key) for key in ("tags", "attachments", "containment")):
        raise SystemExit("样本应为空标签、附件与容器归属")
    if any(card.get(key) for card in state["cards"] for key in
           ("appearance", "cardTags", "attachments", "externalCandidate")):
        raise SystemExit("卡片外观或附属内容与固定样本不同")
    if any(line.get("label") for line in state["connectors"]):
        raise SystemExit("固定样本的普通连线应无标签")
    layered_kinds = {"cards": "card", "images": "image", "strokes": "stroke"}
    layers = sorted((item["item"]["createdOrder"], item["id"]) for kind in layered_kinds for item in state[kind])
    expected_layers = [f"perf-{name}-{i:03}" for kind, name in layered_kinds.items() for i in range(COUNTS[kind])]
    if len({order for order, _ in layers}) != len(layers) or [item_id for _, item_id in layers] != expected_layers:
        raise SystemExit("固定样本的画布叠放顺序已变化")

    card_ids = {c["item"]["id"]: c["id"] for c in state["cards"]}
    target = next(c for c in state["cards"] if c["id"] == "perf-card-110")
    scene = {"cards": [], "images": [], "strokes": [], "connectors": [], "assets": {}}
    for c in state["cards"]:
        scene["cards"].append([c["id"], c["title"], [b["text"] for b in c["body"]["blocks"]], c["item"]["pose"]])
    for kind in ("images", "strokes"):
        for obj in state[kind]:
            scene[kind].append([obj["id"], obj["content"], obj["item"]["pose"]])
    for line in state["connectors"]:
        endpoints = [[card_ids[line[side]["itemId"]], line[side]["side"]] for side in ("start", "end")]
        scene["connectors"].append([line["id"], endpoints, line["path"], line["style"]])
    for asset_id in sorted({img["content"]["assetId"] for img in state["images"]}):
        raw = base64.b64decode(api("GET", PROJECT_ROUTE + "/assets/" + asset_id)["base64"], validate=True)
        scene["assets"][asset_id] = hashlib.sha256(raw).hexdigest()
    for kind in COUNTS:
        scene[kind].sort(key=lambda item: item[0])
    fingerprint = hashlib.sha256(json.dumps(scene, separators=(",", ":"), sort_keys=True).encode()).hexdigest()
    if fingerprint != EXPECTED_SCENE_SHA256:
        raise SystemExit(f"样本几何、内容、绑定或图片与首轮不同：{fingerprint}")
    return {"projectId": PROJECT, "projectRevision": state["project"]["revision"], "counts": counts,
            "sceneSha256": fingerprint, "originalImages": len(scene["assets"]), "targetCard": target["id"],
            "targetItemId": target["item"]["id"], "targetConnectorId": "perf-line-105"}


EXPECTED_SCENE_SHA256 = "69191bb3076a3113fe64650b66c9b1f5fa70720ffe1bc7a428359a15cbea31c0"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", required=True, type=Path, help="独立临时实例的真实数据目录")
    parser.add_argument("--port", required=True, type=int, help="独立工作台监听的本机端口")
    parser.add_argument("--verify-only", action="store_true", help="仅读取并校验已生成项目")
    args = parser.parse_args()
    data = args.data_dir.resolve(strict=True)
    temp = Path(tempfile.gettempdir()).resolve()
    if temp not in data.parents or not 1024 <= args.port <= 65535:
        parser.error("请使用临时目录内的独立运行目录和该实例的端口")
    origin = f"http://127.0.0.1:{args.port}"
    access = json.loads((data / "local-access.json").read_text())
    launch = urlsplit(access["url"])
    if access["origin"] != origin or (launch.scheme + "://" + launch.netloc) != origin:
        parser.error("凭证归属的本机实例与指定端口不符")
    token = parse_qs(launch.fragment)["token"][0]
    connection = http.client.HTTPConnection("127.0.0.1", args.port, timeout=90)
    headers = {"Authorization": "Bearer " + token, "Origin": origin, "Content-Type": "application/json"}

    def api(method, path, value=None):
        body = json.dumps(value, ensure_ascii=False).encode() if value is not None else None
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        result = json.loads(response.read())
        if response.status >= 400:
            raise SystemExit(f"{method} {path} 失败：HTTP {response.status} {result.get('code', '')}")
        return result

    try:
        if not args.verify_only:
            if api("GET", "/api/mapping/projects"):
                parser.error("造数要求空的隔离实例。已有样本可使用 --verify-only")
            seed(api, data.parent)
        print(json.dumps(verify(api), ensure_ascii=False, indent=2))
    finally:
        connection.close()


if __name__ == "__main__":
    main()
