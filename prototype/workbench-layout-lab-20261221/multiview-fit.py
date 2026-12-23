"""以同批只读 C 为输入，只改一次性副本中的布局函数。"""
import json
import os
from pathlib import Path
from runpy import run_path
import stat
import sys

lab = Path(__file__).resolve().parent
bridge = run_path(str(lab / 'geometry-bridge.py'))
regular, change = bridge['regular'], bridge['change']
work = Path(sys.argv[1])
if work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
    raise ValueError(work)
tests, base = work / 'A/frontend/tests', work / 'control'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if 'activeMenuPlacement(workspace, canvas)' not in joint:
    raise ValueError('缺少 C 基准')

# 空选时不接管视野。已经进入紧凑布局的画布仍将工具靠底停放，
# 否则取消选择会把快捷栏抬到刚才点选的标题上，阻断再次点选。
joint = change(joint, '      let singleHeight = 0;', '''      let singleHeight = 0;
      let emptySelection = true;''')
joint = change(joint, '        const single = selection.length === 1', '''        emptySelection = selection.length === 0;
        const single = selection.length === 1''')
joint = change(joint, '        const active = !!title && !!singleHeight &&', '''        const idle = short && emptySelection && !card && !!canvas.querySelector('.thought-card') &&
          !canvas.querySelector('.canvas-tool-feedback > *');
        const active = (!!title || idle) && !!singleHeight &&''')
joint = change(joint, 'const yielding = active && title.offsetHeight', 'const yielding = active && !!title && title.offsetHeight')
# 高窄窗与矮窄窗同样没有并排放下导航和卡面的宽度，不以高度上限撤销留位。
joint = change(joint, 'height >= 480 && height <= 800 &&', 'height >= 480 &&')

# 视野以本次对象的首个落点为基准；后续窗口变化只改变预计落点。
joint = change(joint, """      let lastSubject = '';
      let wasHome = false;
      let trip: { origin: View; expected: View } | undefined;""", """      const multiLog: unknown[] = [];
      Object.defineProperty(window, 'multiLog', { get: () => structuredClone(multiLog) });
      let settledZoom = camera.getViewport().zoom;
      let trip: { subject: string; origin: View; expected: View } | undefined;""")
joint = change(joint, """          lastSubject = previous = previousLocate = '';
          wasHome = false;""", """          previous = previousLocate = '';""")
start = joint.index('        // 只在首次离开原尺寸')
end = joint.index('        const position = locate', start)
joint = joint[:start] + """        // 同一标题在按钮和编辑器间交接时保持内容基准；编辑状态仍是布局输入。
        const subject = JSON.stringify([id, state.cardWidth, state.cardHeight,
          title instanceof HTMLTextAreaElement ? title.value : title?.textContent]);
        if (trigger.includes('zoom-end')) settledZoom = camera.getViewport().zoom;
        const key = JSON.stringify([state, subject, settledZoom, !!board, !!panel, workspace.hasAttribute('data-agent-chat-open'),
          !!workspace.querySelector('.nav-heading [aria-pressed=true]'), canvasRight()]);
""" + joint[end:]
joint = change(joint, """        if (!visible || !selected || !title || !coordinate) {
          const reason = !visible ? 'hidden' : !title ? 'empty' : !selected ? 'deselected' : 'control';""",
               """        if (!visible || !selected || !title || !coordinate || (board && !locate)) {
          trip = undefined;
          const reason = !visible ? 'hidden' : !selected ? 'deselected' : !title ? 'empty' : board ? 'board' : 'control';
          multiLog.push({ ...state, decision: 'skipped', reason, trigger });""")
start = joint.index('        // 宽窗的浮栏')
end = joint.index('        const box = card!', start)
joint = joint[:start] + joint[end:]
start = joint.index('        const nav = panel?.getBoundingClientRect();')
end = joint.index('      const keepBarInside', start)
joint = joint[:start] + """        // 同尺寸的轮滚和拖动不触发回正。下次布局决策前，若当前视野与上次
        // 自己写入的落点不同，直接采用用户新位置；不能拿前一尺寸的投影作基准。
        const current = camera.getViewport();
        const moved = trip && (current.x !== trip.expected.x || current.y !== trip.expected.y ||
          current.zoom !== trip.expected.zoom);
        const source = locate ? 'locate' : !trip || trip.subject !== subject ? 'subject' : moved ? 'intent' : 'resize';
        if (!trip || source !== 'resize') trip = { subject, origin: current, expected: current };
        const session = trip;
        const nav = panel?.getBoundingClientRect();
        if (locate && nav && nav.right + box.width <= right) {
          // 仅显式「在画布中定位」继承 C 的可用区居中和发起时的缩放比例。
          const dx = (nav.right + right - box.width) / 2 - box.left;
          const dy = canvas.getBoundingClientRect().top + (canvas.clientHeight - box.height) / 2 - box.top;
          const zoom = locateZoom ?? current.zoom;
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && zoom === current.zoom) return;
          const flow = camera as typeof camera & { setViewport(v: View): Promise<boolean> };
          window.layoutStats.pans++;
          window.layoutStats.writes++;
          const accepted = await flow.setViewport({ zoom, x: current.x + dx, y: current.y + dy });
          if (trip !== session || card !== title.closest('.thought-card')) return;
          session.origin = session.expected = camera.getViewport();
          const report = { trigger, ...state, source, decision: accepted ? 'pan' : 'rejected', tier: 'locate',
            dx, dy, right, before: current, after: session.expected, origin: session.origin,
            nav: nav.toJSON(), card: box.toJSON() };
          multiLog.push(report);
          log.push(report);
          return;
        }
        const preferred = session.origin;
        const result = await fit(title, preferred);
        if (trip !== session || card !== title.closest('.thought-card') || previous !== key) return;
        session.expected = result.after;
        if ((source === 'subject' || trigger.includes('zoom-end')) && result.decision === 'pan') session.origin = result.after;
        const entryCount = result.geometry?.entries.length ?? 0;
        const report = { trigger, ...state, source, preferred, origin: session.origin, entryCount,
          decision: result.decision, reason: result.reason, before: result.before, after: result.after };
        multiLog.push(result.decision === 'no-fit' || result.decision === 'partial'
          ? { ...report, geometry: result.geometry } : report);
        log.push({ ...report, ...result });
        // 转场时工具行和分隔条可能仍在上一轮位置。即使能放下，临时换行也可能
        // 改变最近落点。只补一次测量，观测对象、用户视野或窗口已变则取消。
        if ((source === 'resize' || result.decision === 'no-fit') && !trigger.includes('settled')) requestAnimationFrame(() => {
          const now = camera.getViewport();
          if (trip !== session || previous !== key || now.x !== result.after.x ||
              now.y !== result.after.y || now.zoom !== result.after.zoom) return;
          previous = '';
          window.retryViewport();
        });
      };
""" + joint[end:]
joint = change(joint, '    stableSpace: () => void;', '''    stableSpace: () => void;
    retryViewport: () => void;''')
joint = change(joint, '  // pointerdown / wheel 后', '''  window.retryViewport = () => {
    toolsDirty = spaceDirty = true;
    schedule('settled');
  };
  // React Flow 的缩放包含连续动画帧，只在比例停稳后求解；纯平移不进此分支。
  const readZoom = () => (window as typeof window & { __viewportLab: { getViewport(): { zoom: number } } }).__viewportLab.getViewport().zoom;
  let zoom = readZoom(), zoomFrame = 0;
  const finishZoom = () => {
    const current = readZoom();
    if (zoom !== current || pointers.size) {
      zoom = current;
      zoomFrame = requestAnimationFrame(finishZoom);
      return;
    }
    zoomFrame = 0;
    toolsDirty = spaceDirty = true;
    schedule('zoom-end');
  };
  // pointerdown / wheel 后''')
joint = change(joint, "      } else if (target.matches(anchor)) {", """      } else if (target.matches(anchor)) {
        if (target.matches('.react-flow__viewport') && readZoom() !== zoom && !zoomFrame)
          zoomFrame = requestAnimationFrame(finishZoom);""")

# 先按固定工具分配空间。宽窗浮栏随卡移动，不能把它在旧视野的位置当成固定障碍。
start = space.index('    // 仅覆盖从窄屏')
end = space.index('    const entries = item', start)
space = space[:start] + """    const currentCard = canvas?.querySelector<HTMLElement>('.thought-card[data-lab-current]');
    const item = currentCard?.closest<HTMLElement>('.react-flow__node')?.dataset.id;
""" + space[end:]
start = space.index('    // 只在原有定位')
end = space.index('      .map(el => measured.get', start)
space = space[:start] + """    const occupied = rows.filter(el =>
      !(short && el.matches('.card-actions,.chat-context-tools')) &&
      !(currentCard && !board && el.matches('.card-actions.card-floating:not([data-dock-selection])')))
""" + space[end:]
space = change(space, '    const bottom = Math.min(stopForCard,', '    let bottom = Math.min(stopForCard,')
space = change(space, '    for (const el of limits) {', """    // 整卡无解时仍需保留可滚动的导航首行，不能靠把导航缩成零高度求解。
    if (reserve) bottom = Math.min(bounds.bottom, Math.max(bottom, y + minRow + 4));
    for (const el of limits) {""")
space = change(space, "if (canvas && plan.area && !short && overflow > 0", "if (canvas && !currentCard && plan.area && !short && overflow > 0")

# 空卡占位继续沿用 C 的交接。已接管的卡在所有窗口都要保留完整入口空间。
viewport = change(viewport, '  const margin = reservation?.article === article ? reservation.margin : 0;', """  const item = article.closest<HTMLElement>('.react-flow__node')?.dataset.id;
  const entries = [...workspace.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry=true]')]
    .filter(el => el.dataset.connectorItem === item);
  const entry = entries[0];
  const radius = entry ? rect(entry).width / 2 :
    parseFloat(getComputedStyle(article).getPropertyValue('--connector-endpoint-size')) * before.zoom / 2;
  const offset = entry ? parseFloat(getComputedStyle(entry).getPropertyValue('--connector-entry-offset')) : 10;
  const margin = reservation?.article === article ? reservation.margin :
    article.hasAttribute('data-lab-current') ? Math.ceil(radius + offset * before.zoom) : 0;""")
viewport = change(viewport, "'.react-flow__attribution',", """'.react-flow__attribution', '.agent-chat', '.body-editor', '.connector-style-panel',
    '.canvas-history-tools', '.recovery-panel',""")
viewport = change(viewport, '    .filter(node => node.checkVisibility', """    .filter(node => !(selector === '.card-actions' && !workspace.hasAttribute('data-joint-short') &&
      node.matches('.card-floating:not([data-dock-selection])')))
    .filter(node => node.checkVisibility""")
viewport = change(viewport, 'const geometry = { canvas, card, controls, title, lines, obstacles, editing };',
                  """// 宽窗卡旁栏默认在卡上方。若选在导航正下沿，卡面虽可见，整栏仍会被导航盖住。
  // 有侧向空间时为这条跟随移动的栏保留高度，不把上一次位置作为障碍。
  const panel = obstacles.find(o => o.selector === '.project-nav');
  const bar = workspace.querySelector('.card-actions.card-floating');
  const divider = obstacles.find(o => o.selector === '.chat-divider' || o.selector === '.board-resizer');
  if (margin && panel && bar && !workspace.hasAttribute('data-joint-short') &&
      panel.right + controls.width <= (divider?.left ?? canvas.right)) {
    const height = rect(bar).height;
    obstacles.push({ ...panel, selector: 'floating-toolbar-clearance', top: panel.bottom,
      bottom: panel.bottom + height, height });
  }
  const geometry = { canvas, card, controls, title, lines, obstacles, editing,
    entries: entries.map(el => ({ side: el.dataset.connectorSide, ...rect(el) })) };""")
viewport = change(viewport, 'const restore = margin && preferred?.zoom === before.zoom',
                  'const restore = preferred?.zoom === before.zoom')
viewport = change(viewport, 'const distance = restore && dx === restore.dx && dy === restore.dy ? -1 : dx * dx + dy * dy;',
               """const distance = (dx - (restore?.dx ?? 0)) ** 2 + (dy - (restore?.dy ?? 0)) ** 2;""")
viewport = change(viewport, 'if (best && distance >= best.distance) continue;',
               """if (best && (distance > best.distance || (distance === best.distance &&
          (dy > best.dy || (dy === best.dy && dx >= best.dx))))) continue;""")
viewport = change(viewport, "  return { ...still, geometry, reason: 'no-free-rectangle' };", """
  // 物理尺寸不足时不缩放、不覆盖基准。按横向可用宽度居中，寻找可见卡面
  // 最大且包含标题中心的连续纵向区间。明确记录缺口，不将部分可见当成完整命中。
  const right = Math.min(canvas.right, ...rails.map(o => o.left));
  const room = right - canvas.left;
  if (margin && room > 0 && (controls.width > room || controls.height > canvas.height)) {
    const dx = canvas.left + (room - card.width) / 2 - card.left;
    const band = obstacles.filter(o => o.left < right && o.right > canvas.left).sort((a, b) => a.top - b.top);
    const anchor = title.top + title.height / 2;
    let start = canvas.top;
    let partial: { dy: number; visible: number; distance: number } | undefined;
    for (const obstacle of [...band, { top: canvas.bottom, bottom: canvas.bottom }]) {
      const end = Math.min(obstacle.top, canvas.bottom);
      if (end > start) {
        const inset = Math.min(margin, Math.max(0, (end - start - card.height) / 2));
        const dy = Math.max(start - anchor + 1, Math.min(end - anchor - 1, start + inset - card.top));
        const visible = Math.min(end, card.bottom + dy) - Math.max(start, card.top + dy);
        const distance = Math.abs(before.y + dy - (preferred?.y ?? before.y));
        if (anchor + dy < end && (!partial || visible > partial.visible ||
            (visible === partial.visible && distance < partial.distance))) partial = { dy, visible, distance };
      }
      start = Math.max(start, obstacle.bottom);
    }
    if (partial) {
      const { dy } = partial;
      if (Math.abs(dx) >= .01 || Math.abs(dy) >= .01) {
        window.layoutStats.pans++;
        window.layoutStats.writes++;
        if (!await flow.setViewport({ ...before, x: before.x + dx, y: before.y + dy }))
          return { ...still, geometry, reason: 'viewport-rejected' };
      }
      return { decision: 'partial', reason: 'insufficient-space', tier: 'title-center',
        dx, dy, before, after: flow.getViewport(), geometry } as const;
    }
  }
  return { ...still, geometry, reason: 'no-free-rectangle' };""")
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
