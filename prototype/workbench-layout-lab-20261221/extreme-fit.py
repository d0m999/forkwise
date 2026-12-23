"""从同批暂停/恢复基准生成一次性实验。仅改变紧凑工具与导航的空间分配。"""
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
tests, base = work / 'A/frontend/tests', work / 'base'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint = regular(base / 'suspend-fit.ts').read_text()
space, viewport, overlay = [regular(base / path.name).read_text() for path in files[1:]]
if 'let suspended = false;' not in joint:
    raise ValueError('缺少暂停/恢复基准')

joint = change(joint, 'width >= 400 && width <= 880 && height >= 480 &&',
               'width >= 400 && (width <= 880 || height <= 540) &&')
joint = change(joint, '      const updateMode = () =>', '''      let lastSize = '';
      const updateMode = () =>''')
joint = change(joint, '        const zoomRow = width <', '''        // 宽度仅量至分隔条拖动热区的左边。五组按钮不换序，右下角另留署名、保存和锁标。
        const size = [width, height, canvasRight()].join('/');
        if (size !== lastSize) {
          lastSize = size;
          const actions = workspace.querySelector<HTMLElement>('.card-actions.card-floating');
          if (actions?.scrollLeft && !actions.matches(':focus-within,:has([aria-expanded=true])')) {
            window.layoutStats.writes++;
            actions.scrollLeft = 0;
          }
        }
        if (active) {
          const room = Math.floor(canvasRight() - canvas.getBoundingClientRect().left);
          const coarse = matchMedia('(pointer: coarse)').matches;
          const slot = dock.querySelector('button.canvas-tool-button')!.getBoundingClientRect().width;
          const quickWidth = coarse ? 5 * slot + 1 : 143;
          // 沿用原按钮的文字与热区。按整槽分配，最窄时只显示一枚完整对话按钮。
          const chatWidth = coarse ? 90 : 110;
          const cardSlot = coarse ? slot : 82;
          const zoomWidth = zoom?.getBoundingClientRect().width ?? 3 * slot + 10;
          const step = slot + 2;
          const total = dock.querySelectorAll('button.canvas-tool-button').length;
          // D516 以整张画布的中线定位，分隔条只限制可占用的右边界。
          // 在快捷栏两侧试放整组按钮，不移动 DOM。先最大化直接可用数，再偏好原顺序。
          let best = 0;
          let plan: Record<string, number> | undefined;
          for (let tools = total; tools > 0; tools--) {
            const dockInset = coarse && tools === 1 ? 11 : 1;
            const dockWidth = tools * step + 9 + dockInset;
            const dockLeft = (width - dockWidth) / 2;
            const end = dockLeft + quickWidth;
            if (dockLeft < zoomWidth + 7 || dockLeft + dockWidth > room - 119 || end > room) continue;
            for (let chat = 2; chat > 0; chat--) for (let actions = 6; actions > 0; actions--) {
              const visible = tools + chat + actions;
              if (visible <= best) break;
              const chatRail = chat === 1 ? 9 : 0;
              const chatRow = chat * chatWidth + chatRail;
              const cardWidth = actions * cardSlot + 9;
              const left = dockLeft, right = room - end;
              let chatLeft: number, cardLeft: number;
              if (left >= chatRow + 1 && right >= cardWidth + 1) {
                chatLeft = Math.max(0, left - chatRow - 8);
                cardLeft = Math.min(room - cardWidth, end + 8);
              } else if (left >= cardWidth + 1 && right >= chatRow + 1) {
                cardLeft = Math.max(0, left - cardWidth - 8);
                chatLeft = Math.min(room - chatRow, end + 8);
              } else if (left >= chatRow + cardWidth + 2) {
                const gap = Math.min(8, (left - chatRow - cardWidth) / 2);
                cardLeft = left - gap - cardWidth;
                chatLeft = cardLeft - gap - chatRow;
              } else if (right >= chatRow + cardWidth + 2) {
                const gap = Math.min(8, (right - chatRow - cardWidth) / 2);
                cardLeft = end + gap;
                chatLeft = cardLeft + cardWidth + gap;
              } else continue;
              best = visible;
              plan = { room, slot, chatWidth, chatRow, chatRail, cardSlot, cardWidth, quickWidth,
                dockLeft, dockWidth, dockInset, chatLeft, cardLeft, dockHint: tools < total ? 9 : 0,
                cardHint: actions < 6 ? 9 : 0 };
            }
          }
          for (const [name, size] of Object.entries(plan ?? {})) {
            const key = '--pack-' + name;
            if (workspace.style.getPropertyValue(key) !== size + 'px') {
              window.layoutStats.writes++;
              workspace.style.setProperty(key, size + 'px');
            }
          }
        }
        const zoomRow = width <''')
joint = change(joint, '      document.head.append(limits);', '''      limits.textContent += `
        #root .workspace[data-joint-short][data-lab-coordinated]:has(.canvas:not([inert])) {
          --pack-height: calc(var(--pack-slot) + 6px);
          --pack-bottom: calc(var(--pack-height) + 8px);
          .canvas-dock-stack {
            inset: auto auto 4px 0 !important;
            width: var(--pack-room) !important;
            max-width: none !important;
            height: var(--pack-height);
            transform: none !important;
            margin: 0;
            pointer-events: none;
            > * { pointer-events: auto; }
          }
          .canvas-tool-dock {
            --compact-slot: var(--pack-slot);
            margin: 0 0 0 var(--pack-dockLeft) !important;
            width: var(--pack-dockWidth) !important;
            max-width: none !important;
            height: var(--pack-height) !important;
            flex-wrap: nowrap;
            justify-content: start;
            gap: 2px;
            border-inline: 1px solid var(--workspace-line);
            border-right: 11px solid transparent;
            border-left-width: var(--pack-dockInset);
            background-size: var(--pack-dockHint) 10px;
            padding: 2px 0;
          }
          .canvas-zoom-tools {
            inset: auto auto 4px 4px !important;
            height: var(--pack-height) !important;
            padding: 2px;
            gap: 2px;
            flex-wrap: nowrap;
            width: max-content;
            transform: none;
            margin: 0;
          }
          .canvas-quick-tools {
            inset: auto auto calc(100% + 4px) var(--pack-dockLeft) !important;
            width: var(--pack-quickWidth);
            max-width: none !important;
            height: var(--pack-height);
            flex-wrap: nowrap;
            @media (pointer: coarse) {
              gap: 0;
              border-inline: 0;
              padding-inline: 0;
              .canvas-history-tools { gap: 0; }
              .canvas-tool-divider { margin-inline: 0; }
            }
          }
          .chat-context-tools, .card-actions.card-floating {
            visibility: visible !important;
            display: flex;
            flex-wrap: nowrap;
            align-items: center;
            top: auto !important;
            right: auto !important;
            bottom: var(--pack-bottom) !important;
            height: var(--pack-height) !important;
            max-width: none !important;
            box-sizing: border-box;
            padding: 0 !important;
            margin: 0;
            gap: 0;
            overflow-x: auto;
            scrollbar-width: none;
            button {
              padding: 1px;
              white-space: normal;
              text-wrap: balance;
              height: max(38px, var(--pack-slot));
              line-height: 1;
              outline-offset: -2px;
              @media (pointer: fine) { font-size: 14px; }
            }
          }
          .chat-context-tools {
            --compact-scroll: 1;
            --compact-slot: var(--pack-chatWidth);
            left: var(--pack-chatLeft) !important;
            border-left: 0;
            border-right: var(--pack-chatRail) solid transparent;
            width: var(--pack-chatRow) !important;
            background-clip: border-box;
            background-size: var(--pack-chatRail) 10px;
            > button { flex: none; width: var(--pack-chatWidth) !important; }
          }
          .card-actions.card-floating {
            --compact-slot: var(--pack-cardSlot);
            left: var(--pack-cardLeft) !important;
            width: var(--pack-cardWidth) !important;
            border-left: 0;
            border-right: 9px solid transparent;
            background-size: var(--pack-cardHint) 10px;
            > * { flex: 0 0 var(--pack-cardSlot); min-width: 0; }
            button { width: var(--pack-cardSlot) !important; }
          }
          .save-state {
            inset: auto calc(100% - var(--pack-room) + 4px) 0 auto !important;
            margin-inline: 0;
            max-width: 116px !important;
            padding: 2px 4px;
          }
          .react-flow__attribution {
            inset: auto calc(100% - var(--pack-room) + 4px) 29px auto !important;
          }
          .canvas-tool-lock { inset: auto auto 29px calc(var(--pack-room) - 110px) !important; }
        }
      `;
      document.head.append(limits);''')
joint = change(joint, "    ['all', '.card-actions.card-floating, .canvas-tool-dock'],",
               "    ['all', '.card-actions.card-floating, .canvas-tool-dock, .chat-context-tools'],")
joint = change(joint, "  workspace.addEventListener('scrollend', event => {",
               """  const aligned = new WeakMap<HTMLElement, number>();
  workspace.addEventListener('scrollend', event => {""")
joint = change(joint, "!row.matches('.canvas-tool-dock,.card-actions.card-floating,.canvas-quick-tools')",
               "!row.matches('.canvas-tool-dock,.card-actions.card-floating,.canvas-quick-tools,.chat-context-tools')")
joint = change(joint, '    const left = Math.min(row.scrollWidth - row.clientWidth, Math.round(row.scrollLeft / step) * step);',
               """    // 文字按钮可宽于一次水平滚轮步长。按上次停稳的位置决定前进或回退，
    // 防止反复吸回同一按钮。普通图标和原触控工具仍按最近整槽停放。
    const previous = aligned.get(row) ?? 0;
    const round = step <= 46 ? Math.round : row.scrollLeft > previous ? Math.ceil : Math.floor;
    const left = Math.min(row.scrollWidth - row.clientWidth, round(row.scrollLeft / step) * step);
    aligned.set(row, left);""")
# 宽窗原浮栏相对卡面定位。若原位置落在导航下，沿同一条边滑到最近空位。
joint = change(joint, """        const dx = workspace.hasAttribute('data-joint-short') ? 0 :
          Math.min(0, Math.floor(canvasRight() - bar.offsetLeft - bar.offsetWidth));""",
               """        let dx = 0;
        if (!workspace.hasAttribute('data-joint-short')) {
          const right = canvasRight();
          const left = bar.offsetLeft;
          const top = bar.offsetTop;
          const width = bar.offsetWidth;
          const obstacles = [...workspace.querySelectorAll(
            '.project-nav,.chat-context-tools,.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,' +
            '.thought-card[data-lab-current],.connector-entry[data-direct-entry=true]',
          )].filter(el => el.checkVisibility({ visibilityProperty: true })).map(el => el.getBoundingClientRect())
            .filter(b => b.top < top + bar.offsetHeight && b.bottom > top);
          const candidates = [left, right - width, ...obstacles.flatMap(b => [b.left - width, b.right])];
          const x = candidates.filter(x => x >= 0 && x + width <= right &&
            obstacles.every(b => b.left >= x + width || b.right <= x))
            .sort((a, b) => Math.abs(a - left) - Math.abs(b - left))[0];
          dx = (x ?? Math.min(left, right - width)) - left;
        }""")
# 空间分配已确定卡旁栏停靠位置，不再试装旧的单行定位规则。
space = change(space, "    const bar = short ? all('.card-actions.card-floating')[0] : undefined;",
               """    const bar = short && !workspace.hasAttribute('data-lab-coordinated')
      ? all('.card-actions.card-floating')[0] : undefined;""")
space = change(space, '    #root .project-nav[data-lab-space] .project-nav-workspace {',
               """    /* 固定按钮与项目列表共处一行时，网格剩余空间可能只够半行文字。
       列表滚动窗口向下取整，最小高度仍由实测的一整行和上下边框决定。 */
    @media (pointer: fine) and (max-height: 480px), (pointer: coarse) and (max-height: 540px) {
      #root .workspace[data-lab-coordinated] .project-nav[data-lab-space] .project-nav-list {
        max-height: calc(round(down, 100% - 2px, var(--lab-nav-row) - 2px) + 2px);
        align-self: center;
      }
    }
    #root .project-nav[data-lab-space] .project-nav-workspace {""")
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
