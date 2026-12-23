"""C 保留区域与见岔的命令，在临时应用中替换菜单和吸附提示的定位。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys
from pathlib import Path
from runpy import run_path
d=Path(sys.argv[1])
if d.name!='frontend' or d.parent.name!='C':
    raise SystemExit('只允许改写 C 组的临时 frontend 副本')
src=d/'src'
run_path(str(Path(__file__).with_name('geometry-bridge.py')))['check_workspace'](d.parents[1], src, group='C')
def change(name,fn):
    path=src/name
    assert not path.is_symlink() and path.lstat().st_nlink==1 and path.resolve().is_relative_to(d)
    old=path.read_text()
    new=fn(old)
    assert new!=old
    path.write_text(new)
def menu(old):
    return old[:old.index('import { useEffect')] + """import { useEffect, useState } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';

""" + old[old.index('export function SnapshotMenu'):old.index('  const trigger')] + old[old.index('  const items'):old.index('  function measure')] + """  useEffect(() => { if (blocked) setOpen(false); }, [blocked]);
  return <Menu.Root modal={false} open={open && !blocked} onOpenChange={next => { if (!blocked) setOpen(next); }}>
    <Menu.Trigger asChild>
      <CanvasToolButton data-project-action label="更多操作" hint="更多" aria-disabled={blocked}
        onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} />
    </Menu.Trigger>
    <Menu.Portal container={portal}>
      <Menu.Content data-project-action aria-labelledby={undefined} aria-label={ui('复制操作')} loop
        className="layer-menu-popup canvas-snapshot-menu" side="top" align="start" sideOffset={4} collisionPadding={8}
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
        onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        {items.map(([label, run]) => <Menu.Item key={label} asChild disabled={blocked} onSelect={run}>
          <button type="button" disabled={blocked}>{ui(label)}</button>
        </Menu.Item>)}
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}
"""
def hint(old):
    txt="""// 区域属于工作台，Floating UI 在区域内跟踪真实按钮。保留原工具栏 DOM 和键盘可见性。
function trackSnap(hint: HTMLSpanElement | null) {
  if (!hint) return;
  const clean = observeHintTarget(hint);
  const anchor = hint.parentElement!;
  const region = anchor.closest('.canvas')!.querySelector<HTMLElement>('.lab-hint-region')!;
  let generation = 0;
  const update = () => {
    const id = ++generation;
    if (!hint.offsetWidth || !region.offsetWidth) return;
    void computePosition(anchor, hint, {
      placement: 'top', strategy: 'fixed',
      middleware: [offset(6), shift({ boundary: region, crossAxis: true })],
    }).then(({ x, y }) => {
      if (id !== generation) return;
      hint.style.left = x + 'px';
      hint.style.top = y + 'px';
      hint.dataset.floatingHint = 'placed';
    });
  };
  const stop = autoUpdate(anchor, hint, update);
  const observer = new ResizeObserver(update);
  observer.observe(region);
  return () => {
    generation++;
    stop();
    observer.disconnect();
    clean?.();
    hint.style.removeProperty('left');
    hint.style.removeProperty('top');
  };
}

"""
    return "import { autoUpdate, computePosition, offset, shift } from '@floating-ui/dom';\n" + old.replace('  hint?: string;', '  regionHint?: boolean;\n  hint?: string;').replace('export function CanvasToolButton({ label,',txt+'export function CanvasToolButton({ regionHint, label,').replace('ref={observeHintTarget}', 'data-floating-hint={regionHint ? "pending" : undefined} ref={regionHint ? trackSnap : observeHintTarget}')
change('main.tsx',lambda old:old.replace('label="对齐吸附" data-snap-tool','label="对齐吸附" regionHint={labRegions} data-snap-tool'))
change('snapshot-menu.tsx',menu)
change('canvas-tool-button.tsx',hint)
change('regions.css',lambda old:old.replace('.canvas-tool-hint:not([data-floating-hint]) {\n    position: fixed;\n    inset: auto auto var(--lab-stack-bottom) var(--lab-stack-left);','''.canvas-tool-hint {
    position: fixed;
    inset: auto;
    &:not([data-floating-hint]) { inset: auto auto var(--lab-stack-bottom) var(--lab-stack-left); }'''))
