"""仅在实验副本连接当前 React Flow 实例，不修改页面渲染或读写业务数据。"""
import lab_guard
import json, os, stat, sys
from pathlib import Path
base = Path(sys.argv[1])
root = Path(__file__).resolve().parents[2]
assert base.parent == Path('/private/tmp') and base.name.startswith('fw-layout-')
assert stat.S_ISDIR(base.lstat().st_mode)
assert json.loads((base / 'owner.json').read_text()) == dict(root=str(root),uid=os.getuid(),id=base.name)
path = base / 'A/frontend/src/main.tsx'
assert stat.S_ISREG(path.lstat().st_mode) and path.lstat().st_nlink == 1
src = path.read_text()
anchor = '  const flow = useReactFlow();'
assert src.count(anchor) == 1 and '__viewportLab' not in src
path.write_text(src.replace(anchor, anchor + """
  useLayoutEffect(() => {
    Object.assign(window, { __viewportLab: { getViewport: flow.getViewport, setViewport: flow.setViewport } });
    return () => { Reflect.deleteProperty(window, '__viewportLab'); };
  }, [flow]);"""))
