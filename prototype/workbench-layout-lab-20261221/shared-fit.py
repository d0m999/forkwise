"""只在本批隔离样本中按真实空位协调创作、选卡、对话和缩放工具。"""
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
tests, base = work / 'A/frontend/tests', work / 'progressive'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if 'const priority = [0, 4, 5,' not in joint or "'idle-card'" not in overlay:
    raise ValueError('需要上一轮渐进收纳 V3 基准')

# 固定主栏断点和快捷栏左缘后，复用上下文的两行文字排法。
# 单独保留额外 PDF 操作和其他语言的横滚路径。
joint = change(joint, '          let plan: Record<string, number> | undefined;', '''          let plan: {
            dockLeft: number; chatWidth: number; chatLeft: number; chatRow: number;
            cardLeft: number; cardSlot: number; cardWidth: number; [field: string]: number;
          } | undefined;''')
joint = change(joint, '          for (const [name, size] of Object.entries(plan ?? {})) {', """          const contextBar = canvas.querySelector<HTMLElement>('.chat-context-tools:lang(zh)');
          const pair = contextBar?.childElementCount === 2;
          // 常规整排有时把两组都放到快捷栏右侧。左侧能放下完整的对话
          // 两项时先回填左侧，让右侧连成一块，卡旁栏不因恢复间距而少一项。
          if (plan && pair && !workspace.hasAttribute('data-frequent-split') &&
              (plan.chatRail || plan.chatLeft >= plan.dockLeft + quickWidth) && plan.dockLeft >= 2 * 56 + 2) {
            const chatWidth = Math.min(plan.chatWidth, Math.floor((plan.dockLeft - 2) / 2));
            const chatRow = 2 * chatWidth;
            Object.assign(plan, { chatWidth, chatRow, chatRail: 0,
              chatLeft: Math.max(0, plan.dockLeft - chatRow - 8) });
          }
          // 卡旁栏位于画布的 WorkspacePortal。鼠标下允许两行完整文字，
          // 触控仍保留原来的 44px 整槽。只有能多放下一项时才收紧留白。
          const actions = workspace.querySelector<HTMLElement>('[data-workspace-tools=canvas] .card-actions.card-floating:lang(zh)');
          if (plan && actions && plan.cardHint && plan.chatLeft + plan.chatRow <= plan.dockLeft) {
            const start = plan.dockLeft + quickWidth;
            const available = room - start - 9 - 2;
            const count = Math.min(6, Math.floor(available / (coarse ? slot : 48)));
            if (count > Math.round((plan.cardWidth - 9) / plan.cardSlot)) {
              const cardSlot = Math.min(plan.cardSlot, Math.floor(available / count));
              const cardWidth = cardSlot * count + 9;
              Object.assign(plan, { cardSlot, cardWidth, cardLeft: Math.min(room - cardWidth, start + 8),
                cardHint: count < 6 ? 9 : 0 });
            }
          }
          for (const [name, size] of Object.entries(plan ?? {})) {""")
joint = change(joint, "target === workspace || target.matches('.nav-heading')) toolsDirty = true;",
               "target === workspace || target.matches('.nav-heading,[data-workspace-tools=canvas]')) toolsDirty = true;")
joint = change(joint, '      document.head.append(limits);', '''      limits.textContent += `
        #root .workspace[data-lab-coordinated][data-joint-short][data-frequent][data-frequent-split][data-shared-column]:has(.canvas:not([inert])) {
          .canvas-zoom-tools {
            flex-direction: column;
            inset: auto auto 4px 2px !important;
            height: calc(3 * var(--pack-slot) + 2px) !important;
            max-height: none !important;
            width: calc(var(--pack-slot) + 2px);
            > button:last-child {
              position: relative;
              inset: auto;
              box-shadow: none;
            }
          }
          .chat-context-tools {
            flex-direction: column;
            justify-content: space-around;
            left: calc(var(--pack-slot) + 6px) !important;
            bottom: 4px !important;
            height: calc(2 * var(--pack-height) + 4px) !important;
            width: var(--pack-chatWidth) !important;
            border-right: 0;
            background-image: none;
          }
        }
      `;
      document.head.append(limits);''')
joint = change(joint, '    window.placePriorityMenu();', """    // 视野和导航先按原两行布局完成。只有左下上方实测无障碍，才让缩放
    // 三项向上排成一列，腾出它旁边的两格。用户平移后也重新核对借用区。
    const context = canvas.querySelector<HTMLElement>('.chat-context-tools:lang(zh)');
    const column = workspace.hasAttribute('data-shared-column');
    let share = false;
    if (context?.childElementCount === 2 && workspace.hasAttribute('data-frequent-split') &&
        !workspace.hasAttribute('data-frequent-open') &&
        !workspace.querySelector('.canvas-preset-menu[aria-hidden=false],.canvas-snapshot-menu,.card-popup') &&
        context.checkVisibility({ visibilityProperty: true })) {
      const slot = parseFloat(workspace.style.getPropertyValue('--pack-slot'));
      const bounds = canvas.getBoundingClientRect();
      const top = bounds.bottom - 3 * slot - 6;
      const right = bounds.left + slot + 4;
      const obstacles = workspace.querySelectorAll(
        '.project-nav,.topbar,.thought-card,.connector-entry,.card-resize,.creation-tools,.connector-style-panel,' +
        '.canvas-placement-feedback,.canvas-tool-feedback:not(:has(> span:only-child:not([role=alert])))',
      );
      share = top >= bounds.top && ![...obstacles].some(el => {
        if (!el.checkVisibility({ visibilityProperty: true })) return false;
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.left < right && r.right > bounds.left && r.top < bounds.bottom && r.bottom > top;
      });
    }
    if (share !== column) {
      workspace.toggleAttribute('data-shared-column', share);
      window.layoutStats.writes++;
      if (!share && context?.lastElementChild === document.activeElement) context.scrollLeft = context.scrollWidth;
    }
    window.placePriorityMenu();""")
# 只借用已经空出的左下角，不以缩放列顶端为全画布分界重新压缩导航。
space = change(space, "      const firstTool = Math.min(...rows.filter(el => el.matches('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.chat-context-tools,.card-actions'))",
               """      const firstTool = Math.min(...rows.filter(el =>
        el.matches('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.chat-context-tools,.card-actions') &&
        !(workspace.hasAttribute('data-shared-column') && el.matches('.canvas-zoom-tools')))""")
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
