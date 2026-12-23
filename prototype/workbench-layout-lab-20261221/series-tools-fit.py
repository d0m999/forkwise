"""在 return-fit 的隔离副本上试验主栏居中、快捷栏左对齐及独立选区行。"""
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
joint, space = [regular(tests / (name + '.ts')) for name in ('joint-fit', 'space-fit')]
source = joint.read_text()
if 'await fit(undefined, preferred)' not in source:
    raise ValueError('请先安装 return-fit')
source = change(source, 'width <= 432 && height >= 480 && height <= 520;',
                '''width <= 880 && height >= 480 && height <= 800 && !canvas.matches('.with-editor');
        const middle = short && width > 432;
        if (workspace.hasAttribute('data-series-middle') !== middle) {
          window.layoutStats.writes++;
          workspace.toggleAttribute('data-series-middle', middle);
        }''')
# 快捷栏移到最右时，菜单在下排按距离选择最近可用位置，仍避开保存、锁标和署名。
source = change(source, 'x <= button.right && x + width >= button.left &&',
                "(kind === 'bottom' || (x <= button.right && x + width >= button.left)) &&")
source = change(source, '    await page.evaluate(installPriorityWide);',
                '''    await page.evaluate(installPriorityWide);
    await page.evaluate(installSeriesTools);''')
# 横滚与提示复用原紧凑栏。新顺序不使用旧的“快捷、卡旁、对话”固定顺序判断。
prefix, compact = source.split('export function installCompact()')
source = prefix + 'export function installCompact()' + compact.replace('.card-actions[data-lab-selection-dock]', '.card-actions.card-floating')
allocation = change(space.read_text(), "el.matches('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools')",
                    "el.matches('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.chat-context-tools,.card-actions')")

# 有放置整张卡与两端按钮的横向余量时，恢复导航右侧落点。
# 让长高的中窗先利用空余宽度，避免跟随导航下沿把卡片推到小窗之外。
source = change(source, '        if (nav && nav.right + box.width <= right',
                '''        const reserved = window.cardActionsBox?.margin ?? 0;
        if (nav && nav.right + box.width + 2 * reserved <= right''')
source = change(source, ' / 2 : nav.right) - box.left;', ' / 2 : nav.right + reserved) - box.left;')
source += r"""
function installSeriesTools() {
  const style = document.createElement('style');
  // 与原停靠桥接相同，直接继承窄窗的按钮、字体和换行规则。
  const rules: string[] = [];
  function collect(list: CSSRuleList) {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes('[data-short-canvas]') &&
          rule.cssText.includes('.chat-context-tools')) {
        let text = rule.cssText.replaceAll('[data-short-canvas]', '[data-lab-coordinated]:not([data-series-middle])');
        for (let parent = rule.parentRule; parent; parent = parent.parentRule)
          text = parent.cssText.split('{', 1)[0] + '{' + text + '}';
        rules.push(text);
      } else if (rule instanceof CSSGroupingRule) collect(rule.cssRules);
    }
  }
  for (const sheet of document.styleSheets) collect(sheet.cssRules);
  style.textContent = rules.join('\n') + `
    #root .workspace[data-joint-short][data-lab-coordinated][data-agent-chat-open] {
      --series-dock: 86px;
      --series-selection: calc(4px + var(--quick-height) + var(--quick-gap));
      .canvas-dock-stack {
        left: 50%;
        right: auto;
        transform: translateX(-50%);
        margin-inline: 0;
        bottom: 4px;
      }
      .canvas-tool-dock {
        margin-inline: auto;
        width: var(--series-dock);
        flex-wrap: nowrap;
      }
      .canvas-quick-tools {
        left: calc((100% - var(--series-dock)) / 2);
        bottom: calc(100% + var(--quick-gap));
      }
      .canvas-zoom-tools { bottom: 4px; left: 8px; }
      .chat-context-tools, .card-actions.card-floating {
        display: flex;
        flex-wrap: nowrap;
        align-items: center;
        top: auto !important;
        right: auto !important;
        bottom: var(--series-selection) !important;
        height: var(--quick-height);
      }
      .chat-context-tools { left: 4px !important; > * { flex: none; } }
      .card-actions.card-floating {
        left: calc(var(--canvas-quick-right) + 4px) !important;
        padding-block: 0;
      }
      @media (pointer: coarse) {
        /* 388 = 112 + 1 + 53 + 1 + 221。主栏一个完整触控槽，右侧留双向滑动标记。 */
        --series-dock: 66px;
        /* 横滚只能从内容区起手。两侧各留 11px，让双向手势都从 44px 按钮内部起步。 */
        &:not([data-series-middle]) .canvas-tool-dock { border-inline: 11px solid transparent; }
        .chat-context-tools { left: var(--priority-inset) !important; }
        .card-actions.card-floating {
          left: calc(113px + var(--priority-inset)) !important;
          width: 53px;
        }
      }
      &[data-series-middle] {
        /* 多出一行高度时，对话和卡旁操作使用原生文字宽度，独立于五个快捷操作。 */
        --series-selection: calc(4px + 2 * (var(--quick-height) + var(--quick-gap)));
        --series-step: calc(var(--compact-slot) + 2px);
        --series-dock: min(calc(11 * var(--series-step) + 10px),
          calc(round(down, var(--canvas-available-width) - 342px, var(--series-step)) + 10px));
        .canvas-tool-dock { --compact-rail: 12px; }
        .chat-context-tools { left: 8px !important; padding-block: 0; }
        .card-actions.card-floating {
          left: auto !important;
          right: calc(100% - var(--canvas-available-width) + 16px) !important;
          width: calc(2 * var(--compact-slot) + 10px);
          border-inline: 1px solid var(--workspace-line);
          border-right: 9px solid transparent;
          /* 鼠标原按钮自然宽度为 79.09 / 82，不能裁进两个 36px 槽。 */
          @media (pointer: fine) {
            --compact-slot: 82px;
            width: calc(var(--compact-slot) + 10px);
          }
          > * { flex: 0 0 var(--compact-slot); min-width: 0; }
        }
      }
    }
  `;
  document.head.append(style);
}
"""
# 卡旁提示原本跟随图标居中，悬停最后一个按钮会撑长横滚区。复用已有浮层避障与滚动调度。
overlay = regular(tests / 'overlay-fit.ts')
hints = change(overlay.read_text(), ':is(.history-notice, .canvas-tool-hint)[data-lab-placement]',
               ':is(.history-notice, .canvas-tool-hint, .card-tooltip)[data-lab-placement]')
hints = change(hints, "const overlays = '.history-notice, .canvas-tool-hint';",
               "const overlays = '.history-notice, .canvas-tool-hint, .workspace[data-lab-coordinated] .card-tooltip';")
source = change(source, "const hints = '.history-notice,.canvas-tool-hint';",
                "const hints = '.history-notice,.canvas-tool-hint,.card-tooltip';")
joint.write_text(source)
space.write_text(allocation)
overlay.write_text(hints)
