"""仅在本批隔离副本上，为 V4 增加逐槽直达和操作提示统一避让。"""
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
tests, base = work / 'A/frontend/tests', work / 'frequent'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if "reason: 'selection-handoff'" not in joint:
    raise ValueError('需要上一轮 V4 选区交接基准')

# 宽度从画布中心向两侧试放。紧凑模式仍使用同一组按钮和整槽热区。
start = joint.index('          // 只在原 11 项不能整排显示时启用。')
end = joint.index('          for (const [name, size] of Object.entries(plan ?? {}))', start)
joint = joint[:start] + """          // 首先保留标准整排。否则左侧至少放下对话首项和缩放，右侧给
          // 保存状态留下 92 + 4 像素。最后一个收纳项直接替换“更多”。
          const dense = !!plan?.dockHint;
          const focused = document.activeElement;
          const items = [...dock.querySelectorAll<HTMLButtonElement>('button.canvas-tool-button')];
          const side = Math.max(coarse ? 47 + 63 : chatWidth + 9, width - room + 96);
          const slots = dense ? Math.max(4, Math.min(total, Math.floor((width - 2 * side - 2) / slot))) : total;
          const direct = slots === total ? total : slots - 1;
          const priority = [0, 4, 5, 1, 2, 3, 6, 7, 8, 9, 10].slice(0, direct);
          workspace.toggleAttribute('data-frequent', dense);
          let index = 0;
          for (const [i, item] of items.entries()) {
            const high = priority.includes(i);
            item.toggleAttribute('data-frequent-high', high);
            item.toggleAttribute('data-frequent-low', !high);
            if (!high) {
              item.id ||= 'frequent-tool-' + i;
              if (item.style.getPropertyValue('--frequent-index') !== String(index))
                item.style.setProperty('--frequent-index', String(index));
              index++;
            } else if (item.style.getPropertyValue('--frequent-index')) item.style.removeProperty('--frequent-index');
          }
          if (index) {
            if (more.parentElement !== dock) dock.append(more);
            const remaining = lows();
            more.setAttribute('aria-controls', remaining.map(b => b.id).join(' '));
            const chosen = remaining.find(b => b.matches('[aria-pressed=true]:not([data-snap-tool])'));
            const label = chosen?.getAttribute('aria-label') || '更多工具';
            if (more.textContent !== label) more.textContent = label;
            more.toggleAttribute('data-active-tool', !!chosen);
            if (!workspace.hasAttribute('data-frequent-open') && focused?.matches('[data-frequent-low]'))
              more.focus({ preventScroll: true });
          } else {
            closeTools(false);
            more.removeAttribute('aria-controls');
            more.removeAttribute('data-active-tool');
            if (focused === more) items.at(-1)?.focus({ preventScroll: true });
          }
          if (dense) {
            const dockWidth = slots * slot + 2;
            const dockLeft = (width - dockWidth) / 2;
            const right = dockLeft + quickWidth;
            const split = coarse && dockLeft < zoomWidth + 6;
            workspace.toggleAttribute('data-frequent-split', split);
            const context = split ? 56 : chatWidth;
            const roomLeft = dockLeft - (split ? 47 : 0);
            const chatRail = roomLeft > 2 * context ? 0 : split ? 7 : 9;
            const chatRow = chatRail ? context + chatRail : 2 * context;
            const count = Math.min(6, Math.max(1, Math.floor((room - right - 10) / cardSlot)));
            const cardWidth = count * cardSlot + 9;
            plan = { room, slot, chatWidth: context, chatRow, chatRail, cardSlot, cardWidth, quickWidth,
              dockLeft, dockWidth, dockInset: 1, chatLeft: dockLeft - chatRow - Math.min(8, roomLeft - chatRow),
              cardLeft: Math.min(room - cardWidth, right + 8), dockHint: 0, cardHint: count < 6 ? 9 : 0,
              remaining: index * slot };
          } else workspace.removeAttribute('data-frequent-split');
""" + joint[end:]
joint = change(joint, 'button[data-frequent-high][data-mode-tool][aria-pressed=true]',
               '.canvas-tool-dock > button:first-child[data-mode-tool][aria-pressed=true]')
joint = change(joint, '            > [data-frequent-more] {', '''            > [data-frequent-more][aria-controls] {''')
joint = change(joint, '          &[data-frequent-split] .canvas-zoom-tools {', '''          @media (pointer: fine) {
            .canvas-zoom-tools { gap: 0; padding: 0; }
          }
          &[data-frequent-split] .canvas-zoom-tools {''')
joint = joint.replace('8 * var(--pack-slot)', 'var(--pack-remaining)')
# 预设暂借同一排，保留底栏直达项和触发预设的按钮。
start = joint.index('          /* 空选时原紧凑快捷按钮失去选区样式。')
end = joint.index('          @media (pointer: fine) {\n            .canvas-zoom-tools', start)
joint = joint[:start] + """          @media (pointer: fine) {
            &:not(:has(.thought-card[data-lab-current],.card-actions,.chat-context-tools))
              .canvas-quick-tools .canvas-tool-button { min-width: 24px; width: 24px; }
          }
""" + joint[end:]
joint = change(joint, '            .canvas-tool-feedback:has(> span:only-child:not([role=alert])),\n', '')
start = joint.index('            &:has(.canvas-tool-presets > [aria-expanded=true]) {')
end = joint.index('      `;\n      document.head.append(limits);', start)
joint = joint[:start] + """          }
        }
        #root .workspace[data-lab-coordinated][data-joint-short]:has(.canvas-tool-presets > [aria-expanded=true]) {
          .canvas-quick-tools, .card-actions.card-floating, .chat-context-tools,
          &[data-frequent-split] .canvas-zoom-tools > button:last-child,
          .canvas-tool-dock [data-frequent-low]:not([aria-expanded=true]) { visibility: hidden !important; }
          .canvas-tool-dock::before { content: none !important; }
          .canvas-tool-dock [data-frequent-low][aria-expanded=true] { left: 4px !important; }
          .canvas-preset-menu[aria-hidden=false] {
            position: fixed;
            inset: auto auto calc(var(--pack-bottom) + 2px) calc(var(--pack-slot) + 8px) !important;
            transform: none !important;
            width: min(360px, var(--pack-room) - var(--pack-slot) - 12px);
            max-width: none;
            .canvas-preset-items {
              grid-auto-flow: column;
              grid-auto-columns: 1fr;
              padding: 1px;
              button {
                padding: 1px;
                height: var(--pack-slot);
                text-align: center;
                line-height: 1.1;
                white-space: normal;
              }
            }
          }
        }
""" + joint[end:]
# 排版说明只在已有卡片时启用。含交互、错误和取消入口的反馈仍走原路径。
plain = '.canvas:has(.thought-card) .canvas-tool-feedback:has(> span:only-child:not([role=alert]))'
fixed = '.canvas-tool-feedback:not(' + plain + ')'
space = change(space, "    '.canvas-tool-feedback', '.canvas-placement-feedback',",
               "    '" + fixed + "', '.canvas-placement-feedback',")
viewport = change(viewport, "'.canvas-tool-feedback', '.canvas-placement-feedback',",
                  "'" + fixed + "', '.canvas-placement-feedback',")
overlay = change(overlay, '  const style = document.createElement(\'style\');',
                 f"  const plain = '{plain}';\n  const style = document.createElement('style');")
overlay = change(overlay, '    #root .workspace .history-notice[data-lab-placement=compact]', '''    #root .workspace .canvas:has(.thought-card) .canvas-tool-hint[data-lab-placement=fit] {
      padding: 2px 4px !important;
      font-size: 12px !important;
      line-height: 1.2 !important;
      overflow-wrap: anywhere;
    }
    #root .workspace ${plain} {
      visibility: visible !important;
      pointer-events: none !important;
      height: auto !important;
      max-height: none !important;
      padding: 2px 4px !important;
      text-align: center;
      font-size: 12px !important;
      line-height: 1.2 !important;
      > span { white-space: normal; overflow-wrap: anywhere; }
    }
    #root .workspace ${plain}[data-lab-placement=fit] {
      position: fixed !important;
      inset: var(--lab-y, 0px) auto auto var(--lab-x, 0px) !important;
      transform: none !important;
      width: max-content !important;
      max-width: var(--lab-width) !important;
      white-space: normal !important;
    }
    #root .workspace .history-notice[data-lab-placement=compact]''')
overlay = change(overlay, ".workspace[data-lab-coordinated] .card-tooltip';",
                 ".workspace[data-lab-coordinated] .card-tooltip,' + plain;")
overlay = change(overlay, "    '.card-resize', '.connector-entry',", """    '.thought-card[data-lab-current]', '.react-flow__node.selected .thought-card',
    '[data-frequent-open] [data-frequent-low]', '[data-frequent-split] .canvas-zoom-tools > button:last-child',
    '.card-resize', '.connector-entry',""")
overlay = change(overlay, '      if ((el.matches(regions) || !el.parentElement?.closest(regions)) && visible(el))',
                 '''      if (el.matches(plain)) continue;
      // 预设打开时按钮已可命中，底板的 120ms 淡入可能仍在首帧。
      // 立即保留整个已打开菜单，不能只按该帧的 opacity 判断。
      if (el.matches('.canvas-preset-menu[aria-hidden=false]') ||
          ((el.matches(regions) || !el.parentElement?.closest(regions)) && visible(el)))''')
overlay = change(overlay, "    active.sort((a, b) => Number(b.matches('.history-notice')) - Number(a.matches('.history-notice')));",
                 """    const priority = (el: Element) => el.matches('.history-notice') ? 2 : el.matches(plain) ? 1 : 0;
    active.sort((a, b) => priority(b) - priority(a));""")
overlay = change(overlay, '      workspace.querySelector(\'.canvas-history-tools\') ?? canvas : el.parentElement!).getBoundingClientRect());',
                 """      workspace.querySelector('.canvas-history-tools') ?? canvas : el.matches(plain) ?
      canvas.querySelector('.canvas-tool-dock [aria-pressed=true]:not([data-snap-tool],[data-frequent-low]),[data-frequent-more][data-active-tool]')
        ?? canvas : el.parentElement!).getBoundingClientRect());""")
# 空选时没有 data-lab-current，只有逐行避让文字会压住卡片下缘。
# 对话空槽是首选位置，仍须通过当前卡面、工具和其他浮层的实际矩形校验。
overlay = change(overlay, '    const text = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);',
                 """    let vacancy: DOMRect | undefined;
    if (active.some(el => el.matches(plain)) && !canvas.querySelector(
      '.thought-card[data-lab-current],.react-flow__node.selected,.canvas-frame[data-selected=true],' +
      '.canvas-group-outline[data-selected=true],[data-connector-id][aria-pressed=true],' +
      '.card-actions,.chat-context-tools,.canvas-preset-menu[aria-hidden=false]',
    )) {
      for (const card of canvas.querySelectorAll('.thought-card'))
        if (visible(card)) reserve(card.getBoundingClientRect(), 'idle-card');
      const quick = canvas.querySelector('.canvas-quick-tools');
      if (workspace.hasAttribute('data-frequent') && quick && visible(quick)) {
        const style = getComputedStyle(workspace);
        const row = quick.getBoundingClientRect();
        vacancy = new DOMRect(left + parseFloat(style.getPropertyValue('--pack-chatLeft')), row.top,
          parseFloat(style.getPropertyValue('--pack-chatRow')), row.height);
      }
    }
    const text = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);""")
overlay = change(overlay, 'right, bottom, obstacles, anchors, innerWidth, innerHeight,',
                 'right, bottom, obstacles, anchors, vacancy, innerWidth, innerHeight,')
overlay = change(overlay, "      for (const mode of notice ? ['fit', 'compact'] : ['fit']) {",
                 """      const slot = el.matches(plain) ? vacancy : undefined;
      if (slot) widths.unshift(slot.width);
      for (const mode of notice ? ['fit', 'compact'] : ['fit']) {""")
overlay = change(overlay, '        for (const limit of widths) {', '        for (const [attempt, limit] of widths.entries()) {')
overlay = change(overlay, '          for (const r of spaces) {', '''          if (slot && attempt === 0) {
            const x = slot.left + (slot.width - width) / 2, y = slot.top + (slot.height - height) / 2;
            if (width <= slot.width && height <= slot.height && spaces.some(r =>
                x >= r.left && y >= r.top && x + width <= r.right && y + height <= r.bottom)) {
              best = { x, y, score: 0 };
              break;
            }
            continue;
          }
          for (const r of spaces) {''')
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
