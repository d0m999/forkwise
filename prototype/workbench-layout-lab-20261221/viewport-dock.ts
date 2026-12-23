// 单独的停靠对照。在空标题已聚焦、原浮栏定位稳定后调用一次。
export function installSelectionDock() {
  const workspace = document.querySelector('.workspace[data-agent-chat-open]');
  const nav = workspace?.querySelector('.project-nav');
  const bar = workspace?.querySelector('.card-actions.card-floating');
  const chat = workspace?.querySelector('.chat-context-tools');
  const quick = workspace?.querySelector('.canvas-quick-tools');
  const divider = workspace?.querySelector('.chat-divider');
  if (!matchMedia('(pointer: fine)').matches || !nav || !bar || !chat || !quick || !divider) {
    return { decision: 'unchanged', reason: 'outside-sample' };
  }
  // 导航与按钮相交还不够，交叠处的点击确实落到导航才触发。
  const panel = nav.getBoundingClientRect();
  const covered = Array.from(bar.querySelectorAll('button')).some(button => {
    const box = button.getBoundingClientRect();
    const left = Math.max(panel.left, box.left), right = Math.min(panel.right, box.right);
    const top = Math.max(panel.top, box.top), bottom = Math.min(panel.bottom, box.bottom);
    return right > left && bottom > top && nav.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  });
  if (!covered) return { decision: 'unchanged', reason: 'no-navigation-hit' };

  // 复用 canvas-toolbar.css 中的横滚、按钮和提示规则。兼容构建后展开的选择器
  // 和原生 CSS 嵌套。仅复制对应分支，正式的两个停靠标记仍由工作台自行管理。
  const rules: string[] = [];
  function collect(list: CSSRuleList) {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes('[data-short-canvas]')) {
        let text = rule.cssText
          .replaceAll('[data-short-canvas]', ':has(.card-actions[data-lab-selection-dock])')
          .replaceAll('[data-dock-selection]', '[data-lab-selection-dock]');
        for (let parent = rule.parentRule; parent; parent = parent.parentRule) {
          text = parent.cssText.split('{', 1)[0] + '{' + text + '}';
        }
        rules.push(text);
      } else if (rule instanceof CSSGroupingRule) collect(rule.cssRules);
    }
  }
  for (const sheet of document.styleSheets) collect(sheet.cssRules);
  if (!rules.length) return { decision: 'no-fit', reason: 'missing-dock-rule' };
  const style = document.createElement('style');
  style.textContent = rules.join('\n');
  document.head.append(style);
  bar.setAttribute('data-lab-selection-dock', '');

  const row = quick.getBoundingClientRect();
  const rail = divider.getBoundingClientRect();
  const a = bar.getBoundingClientRect(), b = chat.getBoundingClientRect();
  const geometry = { card: a.toJSON(), chat: b.toJSON(), quick: row.toJSON(), divider: rail.toJSON() };
  if (a.left < row.right || a.right > b.left || b.right > rail.left ||
      a.top !== row.top || b.top !== row.top || a.bottom !== row.bottom || b.bottom !== row.bottom) {
    bar.removeAttribute('data-lab-selection-dock');
    style.remove();
    return { decision: 'no-fit', reason: 'insufficient-row', geometry };
  }
  return { decision: 'docked', reason: null, geometry };
}
