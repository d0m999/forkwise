"""只在已核验的实验副本中切换 React Flow 的交互模式，保留原生 click 和内部选区重置。"""
from pathlib import Path
from runpy import run_path

path = run_path(str(Path(__file__).with_name('adaptive-bridge.py')))['path']
source = path.read_text()


def replace(anchor, replacement):
    global source
    assert source.count(anchor) == 1, anchor
    source = source.replace(anchor, replacement)


replace('  const flow = useReactFlow();', '''  const flow = useReactFlow();
  const dispatchTrace = useRef<unknown[]>([]);
  useLayoutEffect(() => {
    const down = (event: PointerEvent) => {
      dispatchTrace.current.push({ phase: 'down', id: event.pointerId, type: event.pointerType, primary: event.isPrimary,
        x: event.clientX, y: event.clientY, target: (event.target as Element).getAttribute('class'),
        hit: document.elementFromPoint(event.clientX, event.clientY)?.getAttribute('class'),
        notice: !!document.querySelector('.history-notice') });
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);''')
replace('setViewport: flow.setViewport }', '''setViewport: flow.setViewport,
      get trace() { return structuredClone(dispatchTrace.current); },
      selection() {
        const { nodes, userSelectionActive, userSelectionRect } = canvasStore.getState();
        return { ids: nodes.filter(node => node.selected).map(node => node.id),
          active: userSelectionActive, rect: !!userSelectionRect };
      } }''')

replace('  const editingAtPress = useRef', '''  const [touchPane, setTouchPane] = useState(false);
  useLayoutEffect(() => {
    dispatchTrace.current.push({ phase: 'mode', touchPane, pane: document.querySelector('.react-flow__pane')?.className });
  }, [touchPane]);
  const paneTap = useRef<{ down: PointerEvent; released: boolean; cancelled: boolean } | null>(null);
  const editingAtPress = useRef''')

# 撤销提示在同一 window 捕获阶段关闭会触发渲染。按下监听保持注册，处理时仍读最新编辑状态。
replace('memo, useCallback, useEffect, useLayoutEffect', 'memo, useCallback, useEffect, useEffectEvent, useLayoutEffect')
replace("    window.addEventListener('pointerdown', press, true);\n", '')
replace("      window.removeEventListener('pointerdown', press, true);\n", '')
replace('  useEffect(() => {\n    // 在极矮窗的卡片上', '  // 在极矮窗的卡片上')
replace('    const press = (event: PointerEvent) => {', '  const press = useEffectEvent((event: PointerEvent) => {')
replace('    };\n    const toggleLock = (event: KeyboardEvent) => {', '''  });
  useLayoutEffect(() => {
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  useEffect(() => {
    const toggleLock = (event: KeyboardEvent) => {''')

press = '      editingAtPress.current = closingText ? "closingText" : cardPress || editingOnCanvas ? "editing" : null;'
replace(press, press + '''
      // window 捕获先于 React 根节点分派。触摸的 click 晚于 pointerup，直到下一次按下再切换模式。
      const touch = event.pointerType === 'touch' && event.target instanceof Element &&
        event.target.matches('#project-canvas .react-flow__pane');
      dispatchTrace.current.push({ phase: 'press', id: event.pointerId, touch, touchPane, editing: editingAtPress.current });
      if (!event.isPrimary) {
        if (paneTap.current) paneTap.current.cancelled = true;
        return;
      }
      paneTap.current = touch && event.button === 0 ? { down: event, released: false, cancelled: false } : null;
      if (touch !== touchPane) flushSync(() => setTouchPane(touch));''')

replace('selectionOnDrag={!placing', 'selectionOnDrag={!touchPane && !placing')
replace('marqueeSelection.begin(event.shiftKey);', '''if (event.pointerType !== 'touch') marqueeSelection.begin(event.shiftKey);''')

move = '        onPointerMoveCapture={event => {'
replace(move, move + '''
          const tap = paneTap.current;
          // 沿用 React Flow 12.12 的 paneClickDistance 默认值，移出后再回原点仍算拖动。
          if (tap && tap.down.pointerId === event.pointerId &&
            Math.hypot(event.clientX - tap.down.clientX, event.clientY - tap.down.clientY) > 1) tap.cancelled = true;''')
replace('onPointerUpCapture={event => { if (!connectorEdit.input(event)', '''onPointerUpCapture={event => {
          const tap = paneTap.current;
          if (tap && tap.down.pointerId === event.pointerId) {
            // 隐式指针捕获下 target 可能仍是起点，释放处用真实命中核对。
            tap.released = document.elementFromPoint(event.clientX, event.clientY) === tap.down.target;
          }
          dispatchTrace.current.push({ phase: 'up', id: event.pointerId, touchPane, released: tap?.released,
            cancelled: tap?.cancelled, hit: document.elementFromPoint(event.clientX, event.clientY)?.getAttribute('class') });
          if (!connectorEdit.input(event)''')
cancel = '        onPointerCancelCapture={event => {'
replace(cancel, cancel + '''
          dispatchTrace.current.push({ phase: 'cancel', id: event.pointerId, touchPane });
          if (paneTap.current?.down.pointerId === event.pointerId) paneTap.current.cancelled = true;''')

click = '        onClickCapture={(event) => {'
replace(click, click + '''
          // 只约束触摸空白手势；合法点击仍由原建卡捕获或 React Flow 的 onClick 二选一消费。
          const native = event.nativeEvent;
          if (native instanceof PointerEvent && native.pointerType === 'touch') {
            const tap = paneTap.current;
            paneTap.current = null;
            const blocked = (tap || (event.target as Element).matches('.react-flow__pane')) &&
              (!tap || tap.cancelled || !tap.released || tap.down.pointerId !== native.pointerId ||
                tap.down.target !== event.target);
            dispatchTrace.current.push({ phase: 'gate', id: native.pointerId, touchPane, blocked,
              tap: tap?.down.pointerId, target: (event.target as Element).getAttribute('class') });
            if (blocked) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
          }''')

path.write_text(source)
