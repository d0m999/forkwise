"""只在 V3 副本中统一当前对象与浮层避让。可传第二参数从原始 V3 tests 目录重建。"""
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
tests = work / 'A/frontend/tests'
for folder in (work, work / 'A', tests.parent, tests):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
base = Path(sys.argv[2]) if len(sys.argv) > 2 else tests
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if 'await page.evaluate(installSeriesTools);' not in joint:
    raise ValueError('请先安装 V3')

# 自动撑高仅属于原空卡实验。当前对象由选区或编辑会话独立确定。
joint = change(joint, "let pending: HTMLElement | undefined;", """let pending: HTMLElement | undefined;
      const activeLog: unknown[] = [];
      Object.defineProperty(window, 'activeLog', { get: () => structuredClone(activeLog) });""")
joint = change(joint, "const title = short && canvas.querySelector<HTMLElement>('[data-lab-auto-title] ",
               "const title = short && card?.querySelector<HTMLElement>('")
joint = change(joint, '.selected .thought-card[data-lab-auto-title]', '.thought-card[data-lab-current]')
joint = change(joint, 'const selected = !!card?.closest(\'.react-flow__node.selected\');', """const selected = !!card;
        const id = card?.closest<HTMLElement>('.react-flow__node')?.dataset.id;""")
joint = change(joint, 'visible, selected, width: canvas.clientWidth', '''visible, selected, id, cardWidth: card?.offsetWidth, cardHeight: card?.offsetHeight,
          width: canvas.clientWidth''')
joint = change(joint, "card!.closest('.react-flow__node')?.getAttribute('data-id'), state.editing,",
               'id, state.cardWidth, state.cardHeight, state.editing,')
joint = change(joint, 'const result = await fit(undefined, preferred);', """const result = await fit(title, preferred);
        if (card !== title.closest('.thought-card')) return;""")
joint = change(joint, "if (trip && accepted) trip.expected", """if (card !== title.closest('.thought-card')) return;
          if (trip && accepted) trip.expected""")
start = joint.index('      const bind = () => {')
end = joint.index('      start(workspace', start)
joint = joint[:start] + """      const bind = () => {
        const editor = canvas.querySelector<HTMLTextAreaElement>('.thought-card > .card-heading > textarea.card-title');
        const selection = canvas.querySelectorAll(
          '.react-flow__node.selected,.canvas-frame[data-selected=true],.canvas-group-outline[data-selected=true],' +
          '[data-connector-id][aria-pressed=true]',
        );
        const single = selection.length === 1 && selection[0]!.matches('.react-flow__node')
          ? selection[0]!.querySelector<HTMLElement>('.thought-card') : null;
        // 保留 V3 新建交接。仅在首张空卡挂载、纯放置提示尚在且编辑器未接管的
        // 间隙预留标题，普通无选、取消选择和切换写字板都不走此路径。
        if (coordinate && !singleHeight && !editor && !selection.length &&
            canvas.querySelector('.canvas-tool-feedback > span:only-child:not([role=alert])') &&
            canvas.querySelectorAll('.thought-card').length === 1) {
          const target = canvas.querySelector<HTMLElement>('.thought-card .title-button[data-untitled]');
          if (target && target !== pending && target.textContent === target.dataset.untitled) {
            pending = target;
            window.layoutStats.viewport++;
            void fit(target).then(result => log.push({ trigger: 'new-placeholder', ...result }));
          }
        }
        if (editor) pending = undefined;
        const next = editor?.closest<HTMLElement>('.thought-card') ?? single ?? undefined;
        if (next !== card) {
          if (card) {
            delete card.dataset.labCurrent;
            window.layoutStats.writes++;
          }
          card = next;
          if (card) {
            card.dataset.labCurrent = '';
            window.layoutStats.writes++;
          }
          trip = undefined;
          lastSubject = previous = previousLocate = '';
          wasHome = false;
          activeLog.push({ id: card?.closest<HTMLElement>('.react-flow__node')?.dataset.id ?? null,
            source: editor ? 'editor' : single ? 'selection' : 'none', count: selection.length });
        }
        if (!singleHeight && card && editor && !editor.value &&
            !card.querySelector('.preview-region,.card-visible-tags,.card-attachments,.card-ai-origin')) {
          card.dataset.labAutoTitle = '';
          window.layoutStats.writes++;
          singleHeight = editor.offsetHeight;
          const decision = installTools('coordinated');
          log.push({ trigger: 'empty-editor', decision });
          if (decision !== 'installed') throw new Error('空卡无法接入工具协调实验');
        }
      };
""" + joint[end:]
joint = change(joint, '      measured = next;\n      bind();', '      measured = next;')
joint = change(joint, '      const next = new Set(workspace.querySelectorAll(', '''      bind();
      const next = new Set(workspace.querySelectorAll(''')
joint = change(joint, "'.canvas,.card-heading,.topbar,", "'.canvas,[data-lab-current],[data-lab-current] > .card-heading,.topbar,")
joint = change(joint, "target.matches('.card-heading')", "target.matches('.card-heading,[data-lab-current]')")
joint = change(joint, "if (type === 'childList') {", """if (attributeName === 'data-selected' ||
          (attributeName === 'aria-pressed' && target.matches('[data-connector-id]'))) {
        treeDirty = toolsDirty = spaceDirty = true;
        schedule('selection');
      } else if (type === 'childList') {""")
joint = change(joint, "attributeFilter: ['class',", "attributeFilter: ['data-selected', 'class',")
joint = change(joint, "          spaceDirty = barDirty = true;\n          schedule('selection');",
               "          treeDirty = toolsDirty = spaceDirty = barDirty = true;\n          schedule('selection');")

# 空间、视口、入口均绑定同一张卡。卡面高度包含正文和附件，不按内容类型排除。
space = change(space, "!!canvas?.querySelector('textarea.card-title,.thought-card[data-lab-auto-title]')",
               "!!canvas?.querySelector('.thought-card[data-lab-current]')")
space = space.replace('.react-flow__node.selected .thought-card[data-lab-auto-title]', '.thought-card[data-lab-current]')
space = change(space, "const reserve = article && !article.querySelector('.preview-region,.card-visible-tags,.card-attachments,.card-ai-origin');",
               "const reserve = !!article;")
space = change(space, """    const entries = wideCard ? all('.connector-entry[data-direct-entry=true]') : [];""",
               """    const item = (article || wideCard || null)?.closest<HTMLElement>('.react-flow__node')?.dataset.id;
    const entries = item ? all('.connector-entry[data-direct-entry=true]').filter(e => e.dataset.connectorItem === item) : [];""")
space = change(space, "const entry = canvas!.querySelector<HTMLElement>('.connector-entry[data-direct-entry=true]');",
               "const entry = entries[0];")
space = change(space, "JSON.stringify([raw, boxes, stopForCard,", "JSON.stringify([raw, item, boxes, stopForCard,")
space = change(space, '    const overflow = nav.scrollHeight - nav.clientHeight;', """    // 并排的固定开关与项目列表共用首行。下一行放不下一个完整按钮时，
    // 将外滚窗口对齐首行，保留原项目列表和页脚滚动、焦点以及触控尺寸。
    if (reserve && nav.scrollHeight > nav.clientHeight && getComputedStyle(nav).display === 'grid') {
      const footer = nav.querySelector<HTMLElement>('.project-nav-footer');
      const second = footer?.querySelector('button');
      if (footer && second) {
        const panel = nav.getBoundingClientRect();
        const first = list.getBoundingClientRect();
        const end = first.bottom + nav.scrollTop - panel.top + nav.clientTop;
        const next = footer.getBoundingClientRect().top + nav.scrollTop - panel.top;
        if (first.height >= minRow && end < panel.height && next + second.getBoundingClientRect().height > panel.height) {
          window.layoutStats.writes++;
          nav.style.setProperty('--lab-nav-height', Math.ceil(end) + 'px');
        }
      }
    }
    const overflow = nav.scrollHeight - nav.clientHeight;""")
viewport = change(viewport, "if (placeholder) bottom =", "if (placeholder?.matches('[data-untitled]') && !placeholder.closest('[data-lab-current]')) bottom =")
viewport = change(viewport, "'.topbar', '.project-nav', '.chat-divider',", "'.topbar', '.project-nav', '.chat-divider', '.board-resizer',")
viewport = change(viewport, """  const divider = obstacles.find(o => o.selector === '.chat-divider');
  const maxX = Math.min(canvas.right, divider?.left ?? canvas.right) - controls.right;""",
                  """  const rails = obstacles.filter(o => o.selector === '.chat-divider' || o.selector === '.board-resizer');
  const maxX = Math.min(canvas.right, ...rails.map(o => o.left)) - controls.right;""")
overlay = change(overlay, "'.connector-endpoint', '[role=menu]'", "'.connector-endpoint', '.card-popup', '[role=menu]'")

# 保留 V3 紧凑工具行的样式，统一接管两个菜单的实际位置。
joint = change(joint, '    await page.evaluate(installPriorityWide);\n', '')
joint = change(joint, '&:has(.canvas-snapshot-menu[data-priority-place=bottom])',
               '&:has(:is(.canvas-snapshot-menu,.card-popup)[data-priority-place=bottom])')
start = joint.index('  window.placePriorityMenu = () => {')
end = joint.index('function installSeriesTools()', start)
joint = joint[:start] + regular(lab / 'active-fit-menu.ts').read_text() + '''
  activeMenuPlacement(workspace, canvas);
}

''' + joint[end:]
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
