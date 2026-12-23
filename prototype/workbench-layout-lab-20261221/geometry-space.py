"""可选 C 组，在 geometry-check 生成的临时实现上为连线入口分配空间。"""
import json
import os
from pathlib import Path
import re
from runpy import run_path
import stat
import sys

lab = Path(__file__).resolve().parent
bridge = run_path(str(lab/'geometry-bridge.py'))
regular, change = bridge['regular'], bridge['change']
work = Path(sys.argv[1])
if work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
    raise ValueError(work)
frontend = work/'A/frontend'
tests = frontend/'tests'
for folder in (work, work/'A', frontend, tests, frontend/'src'):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work/'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')

space_file = regular(tests/'space-fit.ts')
view_file = regular(tests/'viewport-fit.ts')
space = space_file.read_text()
view = view_file.read_text()
if 'window.stableSpace = update;' not in space or 'function fitTitle(placeholder?' not in view:
    raise ValueError('请先在实验根生成统一调度副本')

# 编辑时直连按钮按原产品规则未挂载。使用同版 CSS 中定义的实际外移量预留位置。
offset, = re.findall(r'--connector-entry-offset:\s*([\d.]+)px;', regular(frontend/'src/style.css').read_text())
space = """declare global {
  interface Window { cardActionsBox?: { article: Element; margin: number } }
}
""" + space
space = change(space, 'window.__viewportLab as { requestDock?:',
               'window.__viewportLab as { getViewport(): { zoom: number }; requestDock?:')
space = change(space, '    const nav = workspace.querySelector', """    delete window.cardActionsBox;
    const nav = workspace.querySelector""")
space = change(space, '    const rows = all(canvas ? tools', """    const article = short && canvas?.querySelector<HTMLElement>(
      '.react-flow__node.selected .thought-card[data-lab-auto-title]',
    );
    const reserve = article && !article.querySelector('.preview-region,.card-visible-tags,.card-attachments,.card-ai-origin');
    // 先用当前导航做真实命中判断，再量工具行。缩短导航后可能只剩浮栏边框相交。
    if (reserve && bar && !docked && lab.requestDock) {
      const result = lab.requestDock();
      if (result.release) docked = { bar, release: result.release };
    }
    const rows = all(canvas ? tools""")
space = change(space, '    const boxes = [...measured.values()];', """    const boxes = [...measured.values()];
    let stopForCard = Infinity;
    if (reserve) {
      const zoom = lab.getViewport().zoom;
      const entry = canvas!.querySelector<HTMLElement>('.connector-entry[data-direct-entry=true]');
      const radius = entry ? entry.getBoundingClientRect().width / 2 :
        parseFloat(getComputedStyle(article).getPropertyValue('--connector-endpoint-size')) * zoom / 2;
      const offset = entry ? parseFloat(getComputedStyle(entry).getPropertyValue('--connector-entry-offset')) : OFFSET_PX;
      const margin = Math.ceil(radius + offset * zoom);
      window.cardActionsBox = { article, margin };
      const firstTool = Math.min(...rows.filter(el => el.matches('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools'))
        .map(el => measured.get(el)!.top));
      // 预留卡片和上下两个完整入口，包括像素取整余量。沿用导航原有的最小行高与两级滚动。
      stopForCard = Math.floor(firstTool - article.getBoundingClientRect().height - 2 * margin - 4);
    }""".replace('OFFSET_PX', offset))
space = change(space, 'const key = JSON.stringify([raw, boxes,', 'const key = JSON.stringify([raw, boxes, stopForCard,')
space = change(space, 'const bottom = Math.min(innerHeight, bounds.bottom,',
               'const bottom = Math.min(stopForCard, innerHeight, bounds.bottom,')

view = change(view, '  const title = rect(element);', """  const reservation = window.cardActionsBox;
  const margin = reservation?.article === article ? reservation.margin : 0;
  const controls = {
    left: card.left - margin, right: card.right + margin, top: card.top - margin, bottom: card.bottom + margin,
    width: card.width + 2 * margin, height: card.height + 2 * margin,
  };
  const title = rect(element);""")
view = change(view, "'.canvas-tool-lock', '.canvas-tool-hint',", """'.canvas-tool-lock', ...(margin ? [] : ['.canvas-tool-hint']),""")
view = change(view, 'const geometry = { canvas, card, title, lines, obstacles, editing };',
              'const geometry = { canvas, card, controls, title, lines, obstacles, editing };')
view = change(view, 'const minX = canvas.left - card.left;', 'const minX = canvas.left - controls.left;')
view = change(view, 'divider?.left ?? canvas.right) - card.right;', 'divider?.left ?? canvas.right) - controls.right;')
view = change(view, "  for (const [tier, box] of [['card', card], ['title', title], ['lines', lines]] as const) {",
              """  // 有预留时只允许完整交互外框，不把只露文字视为成功。
  const candidates = margin ? [['controls', controls]] as const :
    [['card', card], ['title', title], ['lines', lines]] as const;
  for (const [tier, box] of candidates) {""")
space_file.write_text(space)
view_file.write_text(view)
