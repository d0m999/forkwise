"""仅在分发实验副本中，用实际画布视野变化替换触摸位移阈值。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
from runpy import run_path

path = run_path(str(Path(__file__).with_name('dispatch-bridge.py')))['path']
source = path.read_text()
drift = '''
          const tap = paneTap.current;
          // 沿用 React Flow 12.12 的 paneClickDistance 默认值，移出后再回原点仍算拖动。
          if (tap && tap.down.pointerId === event.pointerId &&
            Math.hypot(event.clientX - tap.down.clientX, event.clientY - tap.down.clientY) > 1) tap.cancelled = true;'''

# 复用 canvasStore 已有的 transform 分量比较。中途移动后又回原位，仍保留第一次变化。
changed = '    if (next.transform.some((value, index) => value !== previous.transform[index])) {'
assert source.count(drift) == source.count(changed) == 1
source = source.replace(drift, '').replace(changed, changed + '''
      if (paneTap.current) paneTap.current.cancelled = true;''')
path.write_text(source)
