import type { Page } from '@playwright/test';
import { installAdaptiveHeight } from './adaptive-height';
import { installAdaptiveTools } from './adaptive-tools';
import { installOverlayFit } from './overlay-fit';
import { installSpaceFit } from './space-fit';
import { fitTitle } from './viewport-fit';

// 只用于 space-bridge 副本中新建一张自动高度空卡的实验。两组共用同一套
// 空间、停靠、浮层和交互分发，唯一变量是是否按标题可见区平移 React Flow。
export async function installJoint(page: Page, coordinate: boolean) {
  // 保留两个原实验的浏览器函数，后续计算不再往返 Playwright。
  const methods = await page.evaluateHandle<{
    installTools: typeof installAdaptiveTools;
    fit: typeof fitTitle;
  }>(`({installTools: (${installAdaptiveTools}), fit: (${fitTitle})})`);
  try {
    // installSpaceFit 通过 bridge 的 requestDock 调用并释放 installSelectionDock。
    const space = await page.evaluate(installSpaceFit);
    const overlay = await page.evaluate(installOverlayFit);
    if (space !== 'installed' || overlay !== 'installed') throw new Error('缺少实验桥接或可见画布');
    await page.evaluate(installAdaptiveHeight);
    await page.evaluate(({ methods: { installTools, fit }, coordinate }) => {
      const workspace = document.querySelector<HTMLElement>('.workspace')!;
      const canvas = workspace.querySelector<HTMLElement>('.canvas')!;
      if (canvas.querySelector('.thought-card') || canvas.clientWidth !== 400 || canvas.clientHeight !== 481)
        throw new Error('需在 400 × 481 空画布上安装');
      const log: unknown[] = [];
      Object.assign(window, { jointLog: log });
      log.push({ trigger: 'install', decision: 'installed', coordinate });

      const limits = document.createElement('style');
      limits.textContent = `
        /* 单聊天为消息和完整输入区保留至少三分之二的剩余空间。
           写字板另扣底部历史栏，至少保留样本双行标题到首段末尾的 318px。 */
        #root .workspace > .project-nav[data-lab-space][data-lab-host=chat]:not([aria-modal]) {
          max-height: min(var(--lab-nav-height), calc((100dvh - var(--lab-nav-top)) / 3)) !important;
        }
        #root .workspace > .project-nav[data-lab-space][data-lab-host=board]:not([aria-modal]) {
          max-height: min(var(--lab-nav-height), calc(100dvh - var(--lab-nav-top) -
            var(--canvas-corner-bottom) - var(--quick-height) - 8px - max(320px, 41dvh))) !important;
        }
        #root .workspace:has(> .project-nav[data-lab-host=board]) .body-editor.board-full > .board-scroll {
          margin-bottom: calc(var(--canvas-corner-bottom) + var(--quick-height) + 4px);
        }
        @media (pointer: fine) {
          /* 卡片在视野之外时，卡旁栏会暂时卸载。选区对话仍需占用底部一行，
             不能等浮栏进入视野后才给标题腾出空间。 */
          #root .workspace[data-joint-short]:has(.selected .thought-card[data-lab-auto-title]) .chat-context-tools {
            top: auto !important;
            bottom: var(--quick-bottom);
            height: var(--quick-height);
            max-width: var(--compact-selection-width);
            overflow-x: auto;
            flex-wrap: nowrap;
          }
          #root .workspace[data-lab-yield] .card-actions.card-floating:not([data-lab-selection-dock],[data-dock-selection]) {
            bottom: auto !important;
          }
        }
      `;
      document.head.append(limits);
      // 原工具在 ResizeObserver 中撤销让位。扩窗时，卡旁操作的 resize 监听
      // 会更早按 top 重算浮栏，残留的 bottom 会把浮栏拉高并反过来改变 top。
      let singleHeight = 0;
      const updateMode = () => {
        const short = canvas.clientWidth === 400 && canvas.clientHeight === 481;
        workspace.toggleAttribute('data-joint-short', short);
        if (!short) {
          workspace.removeAttribute('data-lab-yield');
          workspace.removeAttribute('data-lab-coordinated');
          return;
        }
        // 从写字板返回再收窄时，停靠计算先于 ResizeObserver。
        // 沿用 observeCreationDockHeight 的量法，不能带入宽窗的快捷栏右缘。
        const title = canvas.querySelector<HTMLElement>('[data-lab-auto-title] .card-heading > :is(textarea.card-title,.title-button)');
        const quick = canvas.querySelector('.canvas-quick-tools');
        const dock = canvas.querySelector<HTMLElement>('.canvas-tool-dock');
        if (title && singleHeight && quick && dock && workspace.querySelector('.nav-heading [aria-pressed=true]')) {
          workspace.setAttribute('data-lab-coordinated', '');
          workspace.toggleAttribute('data-lab-yield', title.offsetHeight > singleHeight);
          workspace.style.setProperty('--canvas-quick-right', quick.getBoundingClientRect().right - canvas.getBoundingClientRect().left + 'px');
          workspace.style.setProperty('--canvas-dock-height', dock.offsetHeight + 'px');
          workspace.querySelector<HTMLElement>('.card-actions.card-floating')?.style.removeProperty('translate');
        }
      };
      updateMode();
      window.addEventListener('resize', updateMode, true);

      const pointers = new Set<number>();
      let card: HTMLElement | undefined;
      let previous = '';
      let frame = 0;
      const triggers = new Set<string>();
      const canvasRight = () => {
        let right = canvas.getBoundingClientRect().right;
        for (const rail of workspace.querySelectorAll('.chat-divider,.board-resizer')) {
          if (rail.checkVisibility({ visibilityProperty: true })) right = Math.min(right, rail.getBoundingClientRect().left);
        }
        return right;
      };
      // 只比较视野以外的输入。平移、拖卡、提示显隐和横滚都不触发重新定位。
      const update = async () => {
        frame = 0;
        const trigger = [...triggers].join('+');
        triggers.clear();
        const visible = !canvas.closest('[inert],[hidden]') && canvas.checkVisibility({ visibilityProperty: true });
        const title = card?.querySelector<HTMLElement>('.card-heading > :is(textarea.card-title,.title-button)');
        const selected = !!card?.closest('.react-flow__node.selected');
        const state = {
          visible, selected, width: canvas.clientWidth, height: canvas.clientHeight,
          editing: title instanceof HTMLTextAreaElement, titleHeight: title?.offsetHeight,
          yielding: workspace.hasAttribute('data-lab-yield'),
        };
        const key = JSON.stringify(state);
        if (key === previous) return;
        if (pointers.size) {
          log.push({ trigger, decision: 'deferred', reason: 'pointer-active', ...state });
          return;
        }
        previous = key;
        const panel = workspace.querySelector<HTMLElement>('.project-nav');
        const board = workspace.querySelector('.board-resizer')?.checkVisibility({ visibilityProperty: true });
        if (!visible || !selected || !board) panel?.style.removeProperty('width');
        if (!visible || !selected || !title || !coordinate) {
          const reason = !visible ? 'hidden' : !title ? 'empty' : !selected ? 'deselected' : 'control';
          log.push({ trigger, decision: 'skipped', reason, ...state });
          return;
        }
        // 宽窗的浮栏跟随卡片。若把标题放在当前导航上方，浮栏上移后导航
        // 会跟着补位。右侧能放下整卡时优先使用这块不随浮栏上下移动的空间。
        const box = card!.getBoundingClientRect();
        const right = canvasRight();
        // 三栏定位须给实际的画布分隔条留位。仅在画布选区已跟随定位后收窄
        // 导航，单纯从写字板换卡不会改变选区，也不会进入这次计算。
        if (board && panel) {
          const bar = workspace.querySelector('.card-actions.card-floating');
          const width = Math.max(box.width, bar?.getBoundingClientRect().width ?? 0);
          const limit = right - panel.getBoundingClientRect().left - width - 8;
          const heading = panel.querySelector<HTMLElement>('.nav-heading')!;
          const minWidth = [...heading.children].reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
          // 仅缩小首选宽度，空间分配器仍按实际障碍决定 max-width。
          panel.style.removeProperty('width');
          if (limit >= minWidth && limit < panel.getBoundingClientRect().width)
            panel.style.width = limit + 'px';
        }
        const nav = panel?.getBoundingClientRect();
        const locate = board && trigger.includes('selection');
        if (nav && nav.right + box.width <= right && (locate || (box.left < nav.right && box.right > nav.left &&
            box.top < nav.bottom && box.bottom > nav.top))) {
          const flow = (window as typeof window & { __viewportLab: {
            getViewport(): { x: number; y: number; zoom: number };
            setViewport(v: { x: number; y: number; zoom: number }): Promise<boolean>;
          }}).__viewportLab;
          const before = flow.getViewport();
          const dx = (locate ? (nav.right + right - box.width) / 2 : nav.right) - box.left;
          const dy = locate ? canvas.getBoundingClientRect().top + (canvas.clientHeight - box.height) / 2 - box.top : 0;
          const accepted = await flow.setViewport({ ...before, x: before.x + dx, y: before.y + dy });
          log.push({ trigger, ...state, decision: accepted ? 'pan' : 'rejected', tier: 'nav-right',
            dx, dy, right, before, after: flow.getViewport(), nav: nav.toJSON(), card: box.toJSON() });
          return;
        }
        const result = await fit();
        log.push({ trigger, ...state, ...result });
      };
      const schedule = (trigger: string) => {
        triggers.add(trigger);
        if (!frame) frame = requestAnimationFrame(update);
      };
      window.addEventListener('pointerdown', e => pointers.add(e.pointerId), true);
      const release = (e: PointerEvent) => {
        if (pointers.delete(e.pointerId) && !pointers.size) schedule('release');
      };
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
      window.addEventListener('blur', () => pointers.clear());

      const keepBarInside = () => {
        const bar = workspace.querySelector<HTMLElement>('.card-actions.card-floating');
        if (!bar) return;
        // 浮栏的原定位只看画布边缘。用实际拖动热区缩短可用宽度，
        // offsetLeft 不含上次的 translate，因而不会反复左右修正。
        const dx = workspace.hasAttribute('data-joint-short') ? 0 :
          Math.min(0, Math.floor(canvasRight() - bar.offsetLeft - bar.offsetWidth));
        const shift = dx ? dx + 'px' : '';
        if (bar.style.translate !== shift) bar.style.translate = shift;
      };
      const sizes = new ResizeObserver(entries => {
        updateMode();
        keepBarInside();
        for (const entry of entries) schedule(entry.target === canvas ? 'canvas-size' : 'title-size');
      });
      sizes.observe(canvas);
      const changes = new MutationObserver(records => {
        if (records.some(r => r.type === 'childList' ||
          (r.target instanceof Element && r.target.matches('.card-actions,.workspace,.body-editor,.chat-divider'))))
          keepBarInside();
        if (card && !card.isConnected) {
          sizes.unobserve(card);
          card = undefined;
          schedule('removed');
        }
        if (!card) {
          const editor = canvas.querySelector<HTMLTextAreaElement>('.thought-card > .card-heading > textarea.card-title');
          if (!editor || editor.value) return;
          const article = editor.closest<HTMLElement>('.thought-card')!;
          if (article.querySelector('.preview-region,.card-visible-tags,.card-attachments,.card-ai-origin')) return;
          article.dataset.labAutoTitle = '';
          singleHeight = editor.offsetHeight;
          const decision = installTools('coordinated');
          log.push({ trigger: 'empty-editor', decision });
          if (decision !== 'installed') throw new Error('空卡无法接入工具协调实验');
          card = article;
          sizes.observe(card, { box: 'border-box' });
          schedule('create');
        }
        for (const record of records) {
          const target = record.target;
          if (target === workspace && record.attributeName === 'data-lab-yield') schedule('tools');
          if (target instanceof Element && target.contains(canvas) && record.attributeName === 'inert') schedule('visibility');
          if (target === card.parentElement && record.attributeName === 'class') schedule('selection');
          if (target instanceof Element && target.matches('.card-heading') && record.type === 'childList') schedule('editor');
        }
      });
      changes.observe(workspace, { childList: true, subtree: true, attributes: true,
        attributeFilter: ['class', 'inert', 'data-lab-yield', 'style'] });
    }, { methods, coordinate });
  } finally {
    await methods.dispose();
  }
}
