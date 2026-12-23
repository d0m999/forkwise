"""仅在本批共享布局副本上维护工具焦点和真实手势的连续性。"""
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
tests, base = work / 'A/frontend/tests', work / 'shared'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if 'data-shared-column' not in joint:
    raise ValueError('需要上轮共享布局基准')

# 左侧连接入口限制了提示宽度。只收紧紧凑提示的行距，保留字号和缩放列，
# 让原有浮层求解器实测导航与卡片之间的横向空位是否足够。
joint = change(joint, '      document.head.append(limits);', """      limits.textContent += `
        #root .workspace[data-shared-column] .history-notice[data-lab-placement=compact] {
          line-height: 1.35;
        }
      `;
      document.head.append(limits);""")

# 中键平移由 React Flow 的 mousedown 接管，不能拦截 pointerdown 或停止冒泡。
joint = change(joint, '  const stopLocate = () => { locateZoom = undefined; };', """  const toolButtons = '.canvas-tool-dock .canvas-tool-button,.canvas-tool-dock > [data-frequent-more],' +
    '.canvas-quick-tools .canvas-tool-button,.canvas-zoom-tools > button,.chat-context-tools > button,' +
    '[data-workspace-tools=canvas] .card-actions button';
  canvas.addEventListener('mousedown', event => {
    if (event.button !== 1 || !(event.target instanceof Element) || !event.target.matches('.react-flow__pane')) return;
    const focused = document.activeElement;
    if (focused && workspace.contains(focused) && focused.matches(toolButtons)) event.preventDefault();
  }, true);
  // 触控释放仍可能由隐式捕获交给按下项，随后浏览器才按新布局命中 click。
  // 只保留当前主触控的按钮身份，不替用户转发点击，键盘和鼠标沿用原路径。
  let press: { id: number; button: HTMLButtonElement; released: boolean } | undefined;
  const rejected: unknown[] = [];
  Object.defineProperty(window, 'continuityLog', { get: () => structuredClone(rejected) });
  window.addEventListener('pointerdown', e => {
    if (!e.isPrimary || !e.isTrusted) return;
    press = undefined;
    if (e.pointerType !== 'touch' || !(e.target instanceof Element)) return;
    const button = e.target.closest<HTMLButtonElement>(toolButtons);
    if (button && workspace.contains(button)) press = { id: e.pointerId, button, released: false };
  }, true);
  window.addEventListener('pointercancel', e => {
    if (press?.id === e.pointerId) press = undefined;
  }, true);
  window.addEventListener('blur', () => { press = undefined; });
  window.addEventListener('pointerup', e => {
    if (press?.id !== e.pointerId) return;
    const ended = press;
    ended.released = true;
    // 部分触控手势没有 click，不能持续持有卸载的按钮。
    window.setTimeout(() => { if (press === ended) press = undefined; }, 1000);
  }, true);
  window.addEventListener('click', e => {
    if (!press?.released || !(e instanceof PointerEvent) || !e.isTrusted ||
        e.pointerType !== 'touch' || e.pointerId !== press.id) return;
    const { button } = press;
    press = undefined;
    const target = e.target instanceof Element ? e.target.closest('button') : null;
    if (target === button) return;
    e.preventDefault();
    e.stopPropagation();
    rejected.push({ id: e.pointerId, kind: e.pointerType, trusted: e.isTrusted, x: e.clientX, y: e.clientY,
      start: button.getAttribute('aria-label') ?? button.textContent,
      target: target?.getAttribute('aria-label') ?? target?.textContent ?? null, defaultPrevented: e.defaultPrevented });
  }, true);
  const stopLocate = () => { locateZoom = undefined; };""")

# 卡旁按钮通常在获得焦点时由组件滚入视野；已有焦点在重排时不会再次触发 focus。
joint = change(joint, '          for (const [name, size] of Object.entries(plan ?? {})) {',
               """          const reflow = plan && (workspace.style.getPropertyValue('--pack-cardWidth') !== plan.cardWidth + 'px' ||
            workspace.style.getPropertyValue('--pack-cardSlot') !== plan.cardSlot + 'px');
          for (const [name, size] of Object.entries(plan ?? {})) {""")
joint = change(joint, '        }\n        const zoomRow = width < dock.offsetWidth', """          // 只在可见槽数或槽宽改变时调整一次，保留当前按钮和用户平时的主动横滚。
          if (reflow && plan && actions && focused instanceof HTMLButtonElement && actions.contains(focused)) {
            const step = plan.cardSlot;
            const left = actions.getBoundingClientRect().left + actions.clientLeft;
            const target = actions.scrollLeft + focused.getBoundingClientRect().left - left;
            const index = Math.round(target / step);
            const slots = Math.round(actions.clientWidth / step);
            const first = Math.round(actions.scrollLeft / step);
            const offset = Math.max(index - slots + 1, Math.min(index, first)) * step;
            if (actions.scrollLeft !== offset) {
              window.layoutStats.writes++;
              actions.scrollLeft = offset;
            }
          }
        }
        const zoomRow = width < dock.offsetWidth""")
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
