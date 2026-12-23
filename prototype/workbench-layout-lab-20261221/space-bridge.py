"""仅在 motion 已核验的副本中连接现有停靠实验，让写字板分隔条接收 Escape。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
from runpy import run_path
import stat

main = run_path(str(Path(__file__).with_name('motion-bridge.py')))['path']
# 沿用原算法、真实命中判定和停靠后验算，额外提供退出该样本时的清理入口。
dock = Path(__file__).with_name('viewport-dock.ts').read_text()
success = "return { decision: 'docked', reason: null, geometry };"
assert dock.count(success) == 1
dock = dock.replace('export function installSelectionDock()', 'function installSelectionDock()')
dock = dock.replace(success, """return { decision: 'docked', reason: null, geometry, release() {
    bar.removeAttribute('data-lab-selection-dock');
    style.remove();
  } };""")
source = main.read_text()
anchor = 'setViewport: flow.setViewport,'
assert source.count(anchor) == 1 and 'installSelectionDock' not in source
main.write_text(source.replace(anchor, anchor + ' requestDock: installSelectionDock,') + '\n' + dock)

board = main.with_name('writing-board.tsx')
entry = board.lstat()
assert stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1
source = board.read_text()
anchor = '        dragging.current = { pointer: e.pointerId, x: e.clientX, width, workspaceWidth };'
assert source.count(anchor) == 1
board.write_text(source.replace(anchor, '        e.currentTarget.focus({ preventScroll: true });\n' + anchor))
