"""仅在已核验的联合实验副本内接入计数或统一调度，不改探针和应用。"""
import json
import os
from pathlib import Path
import re
import stat
import sys


def regular(path):
    entry = path.lstat()
    if not stat.S_ISREG(entry.st_mode) or entry.st_nlink != 1 or entry.st_uid != os.getuid():
        raise ValueError(path)
    return path


def replace(source, anchor, new):
    if source.count(anchor) != 1:
        raise ValueError(anchor)
    return source.replace(anchor, new)


# 一处计数入口，窗口重载后自然丢弃。两组同口径，含无效赋值和重复赋值。
stats = """{
    space: 0, viewport: 0, overlay: 0, tools: 0, writes: 0, pans: 0,
    spaceReads: 0, overlayReads: 0,
  }"""


def instrument(files, unified):
    joint = files['joint-fit']
    fields = '; '.join(f'{key}: number' for key in re.findall(r'(\w+): 0', stats))
    joint = f'declare global {{ interface Window {{ layoutStats: {{ {fields} }} }} }}\n' + joint
    anchor = 'export async function installJoint(page: Page, coordinate: boolean) {'
    files['joint-fit'] = replace(joint, anchor, anchor + """
  await page.evaluate(() => { window.layoutStats = """ + stats + """; });""")
    for module, anchor, name in [
        ('space-fit', 'const update = () => {', 'spaceReads'),
        ('space-fit', 'if (current === nav && previous === key) return;', 'space'),
        ('overlay-fit', 'const update = () => {', 'overlayReads'),
        ('overlay-fit', 'previous = key;' if unified else 'if (!active.length) return;', 'overlay'),
        ('joint-fit', 'const updateMode = () => {', 'tools'),
        ('joint-fit', 'if (!bar) return;', 'tools'),
        ('joint-fit', 'const box = card!.getBoundingClientRect();', 'viewport'),
    ] + ([] if unified else [('adaptive-tools', 'const update = () => {', 'tools')]):
        files[module] = replace(files[module], anchor, anchor + f' window.layoutStats.{name}++;')
    for module in ('viewport-fit', 'joint-fit'):
        anchor = 'const accepted = await flow.setViewport('
        files[module] = replace(files[module], anchor, 'window.layoutStats.pans++; window.layoutStats.writes++; ' + anchor)
    for module, source in files.items():
        files[module] = '\n'.join(count_write(line, unified) for line in source.split('\n'))


def count_write(line, unified):
    # 只覆盖本实验的布局写入。桥接内的点击判定、样式表安装及 React 写入不在统计内。
    match = re.fullmatch(r'(\s*(?:(?:else )?if \(.*\) |else )?)(.+);', line)
    if not match:
        return line
    prefix, op = match.groups()
    condition = None
    if m := re.fullmatch(r"(\w+)\.style\.setProperty\(('.*?'), (.*)\)", op):
        el, key, value = m.groups()
        condition = f'{el}.style.getPropertyValue({key}) !== {value}'
    elif m := re.fullmatch(r"(\w+\.(?:dataset\.\w+|style\.\w+|scrollTop|disabled)) = (.+)", op):
        key, value = m.groups()
        condition = f'{key} !== {value}'
    elif m := re.fullmatch(r'delete (\w+\.dataset\.\w+)', op):
        condition = f'{m[1]} !== undefined'
    elif m := re.fullmatch(r"workspace\.(remove|toggle|set)Attribute\(('.*?')(?:, (.*))?\)", op):
        action, attr, value = m.groups()
        condition = f'workspace.hasAttribute({attr})'
        if action == 'toggle':
            condition += f' !== ({value})'
        elif action == 'set':
            condition = '!' + condition
    elif m := re.fullmatch(r"(.+?)(\?)?\.style\.removeProperty\(('.*?')\)", op):
        el, optional, key = m.groups()
        if optional:
            prefix += f'{{ const target = {el}; if (target) '
            op = f'target.style.removeProperty({key})'
            el = 'target'
        condition = f'{el}.style.getPropertyValue({key})'
    if condition is None:
        return line
    guard = f'if ({condition}) ' if unified and not op.startswith('style.disabled') else ''
    result = prefix + '{ ' + guard + '{ window.layoutStats.writes++; ' + op + '; } }'
    return result + (' }' if '?.style.removeProperty(' in line else '')


def section(source, start, stop, replacement):
    if source.count(start) != 1 or source.count(stop) != 1:
        raise ValueError((start, stop))
    return source[:source.index(start)] + replacement + source[source.index(stop):]


def unify(files, lab):
    # 保留三个原计算器和样式，只把独立观察入口交给同一个协调器。
    space = section(files['space-fit'], '  const sizes = new ResizeObserver', "  return 'installed';",
                    "  window.stableSpace = update;\n  window.stableWatched = watched;\n")
    overlay = section(files['overlay-fit'], '  // React 提交后', "  return 'installed';",
                      "  window.stableOverlay = update;\n")
    # 先批量收集障碍。只有可见内容、锚点、障碍或换行条件变化才切分矩形和试宽。
    overlay = replace(overlay, '  const update = () => {', """  let previous = '';
  let layers: HTMLElement[] = [];
  const update = () => {""")
    overlay = replace(overlay, '      const next = spaces.flatMap', """    };
    const subtract = (box: Box) => {
      const next = spaces.flatMap""")
    overlay = section(overlay, '    for (const el of active) {', '      let best: { x:', """    const anchors = active.map(el => (el.matches('.history-notice') ?
      workspace.querySelector('.canvas-history-tools') ?? canvas : el.parentElement!).getBoundingClientRect());
    const key = JSON.stringify([left, top, right, bottom, obstacles, anchors, innerWidth, innerHeight,
      document.documentElement.lang, workspace.hasAttribute('data-lab-yield'),
      active.map(el => [el.className, el.textContent, getComputedStyle(el).font])]);
    if (previous === key && active.every((el, i) => el === layers[i])) return;
    previous = key;
    layers = active;
    for (const box of obstacles) subtract(box);
    for (const [index, el] of active.entries()) {
      const notice = el.matches('.history-notice');
      const anchor = anchors[index]!;
""")
    overlay = replace(overlay, '      reserve(el.getBoundingClientRect(), el.className);',
                      """      const rect = el.getBoundingClientRect();
      reserve(rect, el.className);
      subtract(rect);""")
    files['adaptive-tools'] = section(files['adaptive-tools'], '  // 量标题自身', "  return 'installed';", '')
    # 原计算器靠暂时解除导航限制量固有尺寸。在宿主、样式和内容未变时复用，
    # 浮栏移动不需要再开关样式表。各障碍只读一次，求解与输入比较共用。
    space = replace(space, "  let previous = '';", """  let previous = '';
  let natural: { key: string; nav: HTMLElement; original: DOMRect; rowHeight: number; minRow: number } | undefined;""")
    space = replace(space, "const boxes = [...headers, ...limits, ...rows].map(el => el.getBoundingClientRect());",
                    """const measured = new Map([...headers, ...limits, ...rows].map(el => [el, el.getBoundingClientRect()]));
    const boxes = [...measured.values()];""")
    space = replace(space, 'const key = JSON.stringify([hostName, bounds, root, boxes, short, workspace.dataset.labYield,',
                    """const raw = JSON.stringify([hostName, bounds, root, short, nav.style.width, nav.textContent,
      workspace.dataset.labYield, workspace.dataset.labCoordinated, workspace.style.getPropertyValue('--canvas-dock-height'),
      !!canvas?.querySelector('.connector-style-panel'), document.documentElement.lang, matchMedia('(pointer: coarse)').matches]);
    const key = JSON.stringify([raw, boxes, workspace.dataset.labYield,""")
    space = section(space, '    style.disabled = true;', '    const left = original.left;', """    if (natural?.nav !== nav || natural.key !== raw) {
      style.disabled = true;
      const original = nav.getBoundingClientRect();
      const rowHeight = list.querySelector('button')?.getBoundingClientRect().height ?? 0;
      natural = { key: raw, nav, original, rowHeight, minRow: rowHeight + 2 * list.clientTop };
      style.disabled = false;
    }
    const { original, rowHeight, minRow } = natural;
""")
    space = section(space, '    for (const el of headers)', '    const starts = [y,',
                    space[space.index('    for (const el of headers)'):space.index('    const starts = [y,')].replace(
                        'el.getBoundingClientRect()', 'measured.get(el)!'))
    space = replace(space, "    nav.dataset.labSpace = 'fit';", "    if (!nav.dataset.labSpace) nav.dataset.labSpace = 'fit';")
    space = replace(space, "nav.dataset.labSpace = 'list-scroll';", """nav.dataset.labSpace = 'list-scroll';
      else nav.dataset.labSpace = 'fit';""")
    files['overlay-fit'] = overlay

    # 工作台先提交未选中的空标题占位，再异步挂载 textarea。在同一张空卡上
    # 提前求出合法平移量，不抢选区或焦点，真正的工具绑定仍须等编辑器接入。
    view = replace(files['viewport-fit'], 'function fitTitle()', 'function fitTitle(placeholder?: HTMLElement)')
    view = replace(view, '  const lines = { ...title,', """  // 预留下一次 textarea 按 scrollHeight 取整后的行高。
  if (placeholder) bottom = top + Math.ceil((bottom - top) / before.zoom) * before.zoom;
  const lines = { ...title,""")
    files['viewport-fit'] = replace(view, 'const element = targets?.length === 1 ? targets[0] : null;',
                                    'const element = placeholder ?? (targets?.length === 1 ? targets[0] : null);')
    joint = files['joint-fit']
    # 回到画布时 DOM 还标记着上一轮的 board/chat 宿主。两条限高要和
    # 导航约束一起暂停，否则测出的是旧宿主上限与新工具高度的组合。
    start = '        /* 单聊天为消息'
    stop = '        #root .workspace:has(> .project-nav[data-lab-host=board])'
    host_limits = joint[joint.index(start):joint.index(stop)]
    joint = section(joint, start, stop, '')
    files['space-fit'] = replace(space, '  `;\n  document.head.append(style);',
                                 host_limits + '  `;\n  document.head.append(style);')
    joint = replace(joint, '    fit: typeof fitTitle;', '    fit: typeof fitTitle; start: typeof coordinateLayout;')
    joint = replace(joint, '({installTools:', '({start: (${coordinateLayout}), installTools:')
    joint = replace(joint, 'methods: { installTools, fit }', 'methods: { installTools, fit, start }')
    joint = replace(joint, '      limits.textContent = `', """      limits.textContent = `
        /* 空卡先挂载为占位按钮。把仍在场的纯放置说明排到快捷栏右边，
           不占标题的文字行。错误、重试和取消控件保持原有分支。 */
        #root .workspace[data-joint-short] .canvas:has(.thought-card):not(:has([data-lab-auto-title]))
          .canvas-tool-feedback:has(> span:only-child:not([role=alert])) {
          inset: auto 0 calc(100% + var(--quick-gap)) auto;
          transform: none;
          max-width: calc(100% - var(--canvas-quick-right) + var(--workspace-gutter) - 5px);
          height: var(--quick-height);
          padding-block: 0;
        }""")
    # 工作台的 observeCreationDockHeight 到首次 RO 交付才会写入这些输入。
    # 恢复画布当轮先按同样的算法发布，防止之后才改动工具和更高层导航。
    joint = section(joint, '        const short = canvas.clientWidth', '      updateMode();\n      window.addEventListener', """        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const onCanvas = !canvas.closest('[inert],[hidden]') && canvas.checkVisibility({ visibilityProperty: true });
        const short = onCanvas && width === 400 && height === 481;
        const title = short && canvas.querySelector<HTMLElement>('[data-lab-auto-title] .card-heading > :is(textarea.card-title,.title-button)');
        const active = !!title && !!singleHeight && !!workspace.querySelector('.nav-heading [aria-pressed=true]');
        const yielding = active && title.offsetHeight > singleHeight;
        workspace.toggleAttribute('data-joint-short', short);
        workspace.toggleAttribute('data-lab-coordinated', active);
        workspace.toggleAttribute('data-lab-yield', yielding);
        if (!onCanvas) return;
        const dock = canvas.querySelector<HTMLElement>('.canvas-tool-dock');
        if (!dock) return;
        const zoom = canvas.querySelector('.canvas-zoom-tools');
        const quick = canvas.querySelector('.canvas-quick-tools');
        const feedback = canvas.querySelector<HTMLElement>('.canvas-tool-feedback');
        const zoomRow = width < dock.offsetWidth + 2 * ((zoom?.clientWidth ?? 128) + 40);
        workspace.toggleAttribute('data-short-canvas', height <= 340);
        workspace.toggleAttribute('data-zoom-row', zoomRow);
        const quickRight = quick && quick.getBoundingClientRect().right - canvas.getBoundingClientRect().left;
        const dockHeight = dock.offsetHeight;
        const feedbackHeight = feedback?.offsetHeight;
        if (quickRight !== null) workspace.style.setProperty('--canvas-quick-right', quickRight + 'px');
        if (feedbackHeight !== undefined) workspace.style.setProperty('--canvas-feedback-height', feedbackHeight + 'px');
        workspace.style.setProperty('--canvas-dock-height', dockHeight + 'px');
      };
""")
    joint = section(joint, '      updateMode();\n      window.addEventListener', '      const canvasRight =', """
      let card: HTMLElement | undefined;
      let previous = '';
      let previousLocate = '';
      let pending: HTMLElement | undefined;
""")
    joint = section(joint, '      const update = async () => {', '        const visible =',
                    '      const update = async (trigger: string, locateZoom: number | undefined) => {\n')
    joint = section(joint, '        const key = JSON.stringify(state);', '        if (!visible || !selected || !board)',
                    """        const panel = workspace.querySelector<HTMLElement>('.project-nav');
        const board = workspace.querySelector('.board-resizer')?.checkVisibility({ visibilityProperty: true });
        const locate = locateZoom !== undefined && board && selected && visible;
        const key = JSON.stringify(state);
        const position = locate ? JSON.stringify([panel?.getBoundingClientRect().right, card!.getBoundingClientRect()]) : '';
        if (key === previous && (!locate || position === previousLocate)) return;
        previous = key;
        previousLocate = position;
""")
    joint = replace(joint, '          if (!editor || editor.value) return;', """          if (!editor || editor.value) {
            const target = canvas.querySelector<HTMLElement>('.thought-card .title-button[data-untitled]');
            if (coordinate && target && target !== pending && target.textContent === target.dataset.untitled &&
                canvas.querySelectorAll('.thought-card').length === 1 && !canvas.querySelector('.react-flow__node.selected')) {
              pending = target;
              window.layoutStats.viewport++;
              void fit(target).then(result => log.push({ trigger: 'new-placeholder', ...result }));
            }
            return;
          }""")
    joint = replace(joint, "        const locate = board && trigger.includes('selection');", '')
    joint = replace(joint, "          panel.style.removeProperty('width');", '')
    joint = replace(joint, '          const accepted = await flow.setViewport({ ...before, x: before.x + dx, y: before.y + dy });',
                    """          const zoom = locateZoom ?? before.zoom;
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && zoom === before.zoom) return;
          const accepted = await flow.setViewport({ zoom, x: before.x + dx, y: before.y + dy });""")
    joint = section(joint, '      const schedule = (trigger: string)', '      const keepBarInside =', '')
    joint = section(joint, '      const sizes = new ResizeObserver', '        if (!card) {', """      const bind = () => {
        if (card && !card.isConnected) {
          card = undefined;
          singleHeight = 0;
          previous = '';
        }
""")
    joint = section(joint, "          sizes.observe(card,", '    }, { methods, coordinate });', """        }
      };
      start(workspace, canvas, bind, updateMode, keepBarInside, update);
""")
    files['joint-fit'] = joint + '\n' + regular(lab/'stable-coordinator.ts').read_text()


def main():
    lab = Path(__file__).resolve().parent
    work = Path(sys.argv[1])
    mode = sys.argv[2]
    if mode not in ('baseline', 'unified') or work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
        raise ValueError((work, mode))
    tests = work / 'A/frontend/tests'
    for folder in [work, work/'A', work/'A/frontend', tests]:
        entry = folder.lstat()
        if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
            raise ValueError(folder)
    if json.loads(regular(work/'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
        raise ValueError('实验目录归属不符')
    files = {}
    for name in ('joint-fit', 'joint-probe', 'space-fit', 'viewport-fit', 'adaptive-tools', 'overlay-fit'):
        source = regular(lab/(name+'.ts')).read_text()
        if regular(tests/(name+'.ts')).read_text() != source:
            raise ValueError('需先拷入未修改的联合实验文件 ' + name)
        if name != 'joint-probe':
            files[name] = source
    if mode == 'unified':
        unify(files, lab)
    instrument(files, mode == 'unified')
    for name, source in files.items():
        regular(tests/(name+'.ts')).write_text(source)


if __name__ == '__main__':
    main()
