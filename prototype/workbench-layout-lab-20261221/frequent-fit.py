"""在上轮实验副本内复用原按钮，实验常驻三项与单次展开。"""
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
tests, base = work / 'A/frontend/tests', work / 'previous'
for folder in (work, work / 'A', tests.parent, tests, base):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')
files = [regular(tests / (name + '-fit.ts')) for name in ('joint', 'space', 'viewport', 'overlay')]
joint, space, viewport, overlay = [regular(base / path.name).read_text() for path in files]
if 'dockHint: tools < total' not in joint:
    raise ValueError('需要上轮整槽分配基准')

joint = change(joint, '      document.head.append(limits);', '''      limits.textContent += `
        [data-frequent-more] { display: none; }
        #root .workspace[data-lab-coordinated][data-joint-short][data-frequent]:has(.canvas:not([inert])) {
          .canvas-tool-dock {
            overflow: visible;
            gap: 0;
            border-inline: 1px solid var(--workspace-line);
            padding: 0;
            background-image: none;
            > .canvas-tool-divider { display: none; }
            > [data-frequent-more] {
              display: inline-flex;
              align-items: center;
              justify-content: center;
              height: var(--pack-slot);
              width: var(--pack-slot);
              padding: 2px;
              font-size: 12px;
              line-height: 1.2;
              text-wrap: balance;
              border-radius: 6px;
              outline-offset: -2px;
              &:is(:hover,[aria-expanded=true]) { background: var(--canvas-grid-surface); }
              &[data-active-tool] { background: var(--canvas-tool-selected); box-shadow: inset 0 -2px currentColor; }
            }
            > .canvas-tool-presets { display: contents; }
            [data-frequent-low] { display: none; }
          }
          .canvas-tool-lock { left: calc(var(--pack-room) - 91px) !important; }
          .save-state { max-width: 92px !important; }
          /* 空选时原紧凑快捷按钮失去选区样式。保持选卡时的五个槽位，
             纯放置说明只借用空出的对话区，不触碰错误、取消或连线面板。 */
          &:not(:has(.thought-card[data-lab-current],.card-actions,.chat-context-tools)) {
            @media (pointer: fine) {
              .canvas-quick-tools .canvas-tool-button { min-width: 24px; width: 24px; }
            }
            .canvas-tool-feedback:has(> span:only-child:not([role=alert])) {
              inset: auto auto calc(100% + 4px) var(--pack-chatLeft) !important;
              transform: none !important;
              width: var(--pack-chatRow);
              max-width: var(--pack-chatRow) !important;
              height: var(--pack-height);
              max-height: var(--pack-height);
              padding: 1px;
              line-height: 1.15;
              white-space: normal;
              text-align: center;
              text-wrap: balance;
            }
          }
          &[data-frequent-split] .canvas-zoom-tools {
            gap: 0;
            padding: 0;
            > button:last-child {
              position: fixed;
              left: 2px;
              bottom: calc(var(--pack-bottom) + 3px);
              background: var(--canvas-tool-surface);
              box-shadow: 0 0 0 1px var(--workspace-line);
            }
          }
          &[data-frequent-open] {
            .canvas-quick-tools, .card-actions.card-floating, .chat-context-tools,
            .canvas-tool-feedback:has(> span:only-child:not([role=alert])),
            &[data-frequent-split] .canvas-zoom-tools > button:last-child { visibility: hidden !important; }
            .canvas-tool-dock::before {
              content: "";
              position: fixed;
              left: calc((var(--pack-room) - 8 * var(--pack-slot)) / 2 - 3px);
              bottom: var(--pack-bottom);
              width: calc(8 * var(--pack-slot) + 6px);
              height: var(--pack-height);
              background: var(--canvas-tool-surface);
              box-shadow: 0 0 0 1px var(--workspace-line);
              border-radius: 10px;
            }
            .canvas-tool-dock [data-frequent-low] {
              position: fixed;
              display: inline-flex;
              width: var(--pack-slot);
              bottom: calc(var(--pack-bottom) + 3px);
              left: calc((var(--pack-room) - 8 * var(--pack-slot)) / 2 + var(--frequent-index) * var(--pack-slot));
            }
            &:has(.canvas-tool-presets > [aria-expanded=true]) {
              .canvas-zoom-tools, .canvas-tool-dock > :is([data-frequent-more],[data-frequent-high]) { visibility: hidden; }
              .canvas-preset-menu[aria-hidden=false] {
                position: fixed;
                inset: auto auto 4px 3px !important;
                transform: none !important;
                width: min(360px, var(--pack-room) - 110px);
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
          }
        }
      `;
      document.head.append(limits);''')
joint = change(joint, "      let lastSize = '';", """      // 原始 11 个按钮留在 React 宿主内。仅新增一个无业务动作的展开按钮。
      const more = document.createElement('button');
      more.type = 'button';
      more.dataset.frequentMore = '';
      more.setAttribute('aria-label', '更多工具');
      more.setAttribute('aria-expanded', 'false');
      const lows = () => [...canvas.querySelectorAll<HTMLButtonElement>('button[data-frequent-low]')];
      const closeTools = (focus: boolean) => {
        if (!workspace.hasAttribute('data-frequent-open')) return;
        workspace.removeAttribute('data-frequent-open');
        more.setAttribute('aria-expanded', 'false');
        window.layoutStats.writes += 2;
        if (focus) more.focus({ preventScroll: true });
      };
      more.addEventListener('click', () => {
        if (workspace.hasAttribute('data-frequent-open')) return closeTools(true);
        workspace.setAttribute('data-frequent-open', '');
        more.setAttribute('aria-expanded', 'true');
        window.layoutStats.writes += 2;
        lows().find(b => !b.disabled)?.focus({ preventScroll: true });
      });
      document.addEventListener('pointerdown', e => {
        if (e.target instanceof Element && !e.target.closest('.canvas-tool-dock')) closeTools(false);
      }, true);
      document.addEventListener('keydown', e => {
        if (!workspace.hasAttribute('data-frequent-open') || e.isComposing || e.defaultPrevented ||
            canvas.querySelector('.canvas-tool-presets > [aria-expanded=true]')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeTools(true);
        } else if (e.key === 'Tab') {
          const items = lows().filter(b => !b.disabled);
          const at = items.findIndex(b => b === document.activeElement);
          e.preventDefault();
          items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus({ preventScroll: true });
        }
      }, true);
      canvas.addEventListener('click', e => {
        if (!(e.target instanceof Element) || !workspace.hasAttribute('data-frequent-open')) return;
        const button = e.target.closest('button');
        if (!button || button === more || button.matches('[aria-haspopup=menu],[aria-disabled=true]')) return;
        if (button.closest('.canvas-tool-dock')) queueMicrotask(() => {
          const dialog = canvas.querySelector('dialog[open]');
          closeTools(!dialog);
          dialog?.addEventListener('close', () => more.focus({ preventScroll: true }), { once: true });
        });
      }, true);
      let lastSize = '';""")
# 空选时的纯放置说明不包含交互控件，仍可在工具之间切换。保留错误和取消入口的原分支。
joint = change(joint, "!canvas.querySelector('.canvas-tool-feedback > *');",
               "!canvas.querySelector('.canvas-tool-feedback > :not(span:only-child:not([role=alert]))');")
joint = change(joint, '        if (!onCanvas) return;', '''        if (!active) {
          closeTools(false);
          workspace.removeAttribute('data-frequent');
          workspace.removeAttribute('data-frequent-split');
        }
        if (!onCanvas) return;''')
joint = change(joint, '          lastSize = size;', '''          lastSize = size;
          closeTools(false);''')
joint = change(joint, '          const zoomWidth = zoom?.getBoundingClientRect().width ?? 3 * slot + 10;',
               '          const zoomWidth = 3 * slot + 10;')
joint = change(joint, '          for (const [name, size] of Object.entries(plan ?? {})) {', '''          // 只在原 11 项不能整排显示时启用。保留快捷栏与创作栏同左，缩放仍在左下角。
          const fold = !!plan?.dockHint;
          const focused = document.activeElement;
          workspace.toggleAttribute('data-frequent', fold);
          if (fold) {
            const items = [...dock.querySelectorAll<HTMLButtonElement>('button.canvas-tool-button')];
            let index = 0;
            for (const [i, item] of items.entries()) {
              if (i === 0 || i === 4 || i === 5) {
                if (!item.hasAttribute('data-frequent-high')) item.dataset.frequentHigh = '';
              } else {
                if (!item.hasAttribute('data-frequent-low')) {
                  item.dataset.frequentLow = '';
                  item.id ||= 'frequent-tool-' + index;
                  item.style.setProperty('--frequent-index', String(index));
                }
                index++;
              }
            }
            if (more.parentElement !== dock) {
              more.setAttribute('aria-controls', lows().map(b => b.id).join(' '));
              dock.append(more);
            }
            const chosen = lows().find(b => b.matches('[aria-pressed=true]:not([data-snap-tool])'));
            const label = chosen?.getAttribute('aria-label') || '更多工具';
            if (more.textContent !== label) more.textContent = label;
            more.toggleAttribute('data-active-tool', !!chosen);
            if (!workspace.hasAttribute('data-frequent-open') && focused?.matches('[data-frequent-low]'))
              more.focus({ preventScroll: true });
            const dockWidth = 4 * slot + 2;
            const dockLeft = (width - dockWidth) / 2;
            const right = dockLeft + quickWidth;
            const split = dockLeft < zoomWidth + 6;
            workspace.toggleAttribute('data-frequent-split', split);
            const context = split ? 56 : chatWidth;
            const roomLeft = dockLeft - (split ? 47 : 0);
            const chatRail = roomLeft > 2 * context ? 0 : split ? 7 : 9;
            const chatRow = chatRail ? context + chatRail : 2 * context;
            const count = Math.min(6, Math.max(1, Math.floor((room - right - 10) / cardSlot)));
            const cardWidth = count * cardSlot + 9;
            plan = { room, slot, chatWidth: context, chatRow, chatRail, cardSlot, cardWidth, quickWidth,
              dockLeft, dockWidth, dockInset: 1, chatLeft: dockLeft - chatRow - Math.min(8, roomLeft - chatRow),
              cardLeft: Math.min(room - cardWidth, right + 8), dockHint: 0, cardHint: count < 6 ? 9 : 0 };
          } else {
            workspace.removeAttribute('data-frequent-split');
            closeTools(false);
          }
          for (const [name, size] of Object.entries(plan ?? {})) {''')
# 借用工具行时不扩大导航，保留原来的卡片、入口和相机位置。
joint = change(joint, "      if (attributeName === 'data-selected' ||", """      if (attributeName === 'aria-pressed' && target.matches('[data-frequent-low]')) {
        toolsDirty = true;
        schedule('active-tool');
      } else if (attributeName === 'data-selected' ||""")
joint = change(joint, '      let suspended = false;', '''      let selectionView: View | undefined;
      let suspended = false;''')
joint = change(joint, '          previous = previousLocate = \'\';', """          selectionView = undefined;
          previous = previousLocate = '';""")
joint = change(joint, '        previous = key;', """        // React Flow 已选中卡片，业务选区可能还停在空选。此时新建样式面板
        // 仍会压住卡边。等原有 childList 监听收到面板卸载或同卡入口挂载，
        // 暂不提交缓存键和相机基准。编辑、禁用等没有入口的稳定状态仍正常求解。
        const selecting = coordinate && visible && !board && id && title && !state.editing &&
          workspace.hasAttribute('data-frequent') &&
          canvas.querySelector('button[data-frequent-high][data-mode-tool][aria-pressed=true]');
        if (selecting && canvas.querySelector('.connector-style-panel > .creation-style-header') &&
            ![...canvas.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry=true]')]
              .some(entry => entry.dataset.connectorItem === id)) {
          if (!selectionView) {
            selectionView = camera.getViewport();
            log.push({ trigger, ...state, decision: 'deferred', reason: 'selection-handoff', before: selectionView });
          }
          return;
        }
        const beforeSelection = selectionView;
        selectionView = undefined;
        previous = key;
        if (beforeSelection && selecting) {
          const now = camera.getViewport();
          if (now.x !== beforeSelection.x || now.y !== beforeSelection.y || now.zoom !== beforeSelection.zoom) {
            log.push({ trigger, ...state, decision: 'skipped', reason: 'user-moved', before: beforeSelection, after: now });
            return;
          }
        }""")
space = change(space, "    const rows = all(canvas ? tools : tools + ',.agent-chat-compose');",
               '''    const rows = all(canvas ? tools : tools + ',.agent-chat-compose');
    if (canvas && workspace.hasAttribute('data-frequent-open')) {
      rows.push(...canvas.querySelectorAll<HTMLElement>('.canvas-quick-tools'));
    }''')
for path, source in zip(files, [joint, space, viewport, overlay]):
    path.write_text(source)
