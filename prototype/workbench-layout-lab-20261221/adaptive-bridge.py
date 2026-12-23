"""在已核验归属的副本中增加只读观察入口，记录应用是否收到空白点击。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
from runpy import run_path

base = run_path(str(Path(__file__).with_name('viewport-bridge.py')))
path = base['path']
source = path.read_text()
anchor = 'onPaneClick={(event) => {'
assert source.count(anchor) == 1
path.write_text(source.replace(anchor, anchor + """
              window.dispatchEvent(new CustomEvent('lab-pane-received', {
                detail: [event.clientX, event.clientY, event.type],
              }));"""))
