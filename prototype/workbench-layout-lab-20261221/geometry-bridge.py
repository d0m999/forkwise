"""在一次性工作台副本上接通卡片布局提交与原有四边索引。"""
import json
import os
from pathlib import Path
from runpy import run_path
import stat
import sys


def regular(path):
    entry = path.lstat()
    if not stat.S_ISREG(entry.st_mode) or entry.st_nlink != 1 or entry.st_uid != os.getuid():
        raise ValueError(path)
    return path


def check_workspace(work, *folders, group='A'):
    if work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
        raise ValueError(work)
    for folder in (work, work / group, work / group / 'frontend', *folders):
        entry = folder.lstat()
        if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
            raise ValueError(folder)
    owner = json.loads(regular(work / 'owner.json').read_text())
    if owner != dict(root=str(Path(__file__).resolve().parents[2]), uid=os.getuid(), id=work.name):
        raise ValueError('实验目录归属不符')


def template_parts(source, start, end):
    if source.count(start) != 1 or source.count(end) != 1 or source.index(start) >= source.index(end):
        raise ValueError(f'用例模板已变化，无法唯一定位片段：{start} → {end}')
    return source[:source.index(start)], source[source.index(end):]


def frequent_template(work):
    tests = work / 'A/frontend/tests'
    check_workspace(work, tests)
    source = regular(tests / 'frequent-cost.spec.ts').read_text()
    start, end = '      for(const s of sizes){', "      save('writes',writes);"
    return tests, *template_parts(source, start, end)


def change(source, old, new):
    if source.count(old) != 1:
        raise ValueError(old)
    return source.replace(old, new)


def patch_main(source):
    source = change(source, '  onMeasure: (card: Card, height: number) => void;', """  onMeasure: (card: Card, height: number) => void;
  onSurfaceLayout?: (surface: HTMLElement) => void;""")
    source = change(source, '    onMeasure: bind("onMeasure"),', """    onMeasure: bind("onMeasure"),
    onSurfaceLayout: bind("onSurfaceLayout"),""")
    source = change(source, '      onMeasure: (_card, measured, height) => cardLayout.measure(measured, height),',
                    """      onMeasure: (_card, measured, height) => cardLayout.measure(measured, height),
      onSurfaceLayout: (card, surface) => connectorTargets.cardLayout(card.item.id, surface),""")
    source = change(source, '  const text = bodyPreviewText(data.previewBody);', """  // React Flow 的节点可能在工作台提交后才挂上新标题。子编辑器的布局效果
  // 已同步写完输入框高度，此时以卡面的实际边界为准，不等待下一批尺寸通知。
  useLayoutEffect(() => {
    if (anchor.current) data.onSurfaceLayout?.(anchor.current);
  }, [data.card, data.title, data.editing, data.previewBody, lines]);
  const text = bodyPreviewText(data.previewBody);""")
    source = change(source, 'flow.screenToFlowPosition(client, { snapToGrid: false }), ui, mobileNavigation);',
                    'flow.screenToFlowPosition(client, { snapToGrid: false }), ui, mobileNavigation, flow.flowToScreenPosition);')
    return change(source, '    origin: connectorTargets.origin,\n    execute:', """    origin: connectorTargets.origin,
    resolve: connectorTargets.resolve,
    execute:""")


def patch_targets(source):
    source = change(source, 'mobileNavigation: boolean) {',
                    'mobileNavigation: boolean, screen: (point: ConnectorPoint) => ConnectorPoint) {')
    source = change(source, '  const updateGeometry = useRef', """  const refreshCard = useRef<((itemId: string, surface: HTMLElement) => void) | null>(null);
  const updateGeometry = useRef""")
    source = change(source, '      return measureSurface(target, current.current.world);', """      if (purpose === 'hit' && surface.matches('article.thought-card')) {
        // 用本次已提交的索引投回当前视口，保留原命中资格、边缘可见性及吸附距离。
        const sides = (['top', 'right', 'bottom', 'left'] as const).flatMap(side => {
          const value = findBound({ kind: 'bound', itemId: target.itemId, side });
          return value ? [{ ...value, client: screen(value.point), surface }] : [];
        });
        if (sides.length !== 4) return [];
        const x = sides[3]!.client.x, y = sides[0]!.client.y;
        const box = new DOMRect(x, y, sides[1]!.client.x - x, sides[2]!.client.y - y);
        return sides.map(value => ({ ...value, box }));
      }
      return measureSurface(target, current.current.world);""")
    source = change(source, '    updateGeometry.current = next => {', """    refreshCard.current = (itemId, surface) => {
      const entry = movable?.get(itemId);
      if (!entry || entry.target.surface !== surface || surface.closest('[inert]') ||
          !surface.checkVisibility({ visibilityProperty: true })) return measureAll();
      const next = measureSurface(entry.target, current.current.world);
      if (next.length !== 4) return measureAll();
      if (next.every(({ point }, index) => {
        const saved = points[entry.offset + index]!.point;
        return saved.x === point.x && saved.y === point.y;
      })) return;
      const updated = points.slice();
      updated.splice(entry.offset, next.length, ...next.map(drawingTarget));
      points = updated;
      setTargets(updated);
    };
    updateGeometry.current = next => {""")
    source = change(source, '      updateGeometry.current = null;', """      refreshCard.current = null;
      updateGeometry.current = null;""")
    return change(source, '    controlsLayer,', """    controlsLayer,
    cardLayout(itemId: string, surface: HTMLElement) { refreshCard.current?.(itemId, surface); },""")


def patch_create(source):
    source = change(source, '  point: (client: ConnectorPoint) => ConnectorPoint;', """  point: (client: ConnectorPoint) => ConnectorPoint;
  resolve: (endpoint: ConnectorEndpoint) => ConnectorPoint | null;""")
    # 提交仍按原有身份、固定边和自由端坐标。拖动中绑定端随卡片几何刷新。
    source = change(source, '      return { ...captured.value, end, endEndpoint: bound?.endpoint',
                    """      const start = latest.current.resolve(captured.value.startEndpoint) ?? captured.value.start;
      return { ...captured.value, start, end, endEndpoint: bound?.endpoint""")
    return change(source, '  return { mode, draft, working,', """  const projected = draft && draft.projectId === adapters.current()?.project.id ? {
    ...draft,
    start: adapters.resolve(draft.startEndpoint) ?? draft.start,
    end: adapters.resolve(draft.endEndpoint) ?? draft.end,
  } : draft;
  return { mode, draft: projected, working,""")


def main():
    lab = Path(__file__).resolve().parent
    work = Path(sys.argv[1])
    src = work/'A/frontend/src'
    check_workspace(work, src)
    files = {'main.tsx': patch_main, 'connector-targets.ts': patch_targets, 'connector-create.ts': patch_create}
    for name in files:
        regular(src/name)
    run_path(str(lab/'space-bridge.py'))
    updates = {src/name: patch(regular(src/name).read_text()) for name, patch in files.items()}
    for path, changed in updates.items():
        path.write_text(changed)


if __name__ == '__main__':
    main()
