import type { TrackEdge } from './canvas-edge-scroll';
import { endpointKey } from '../../backend/src/mapping/connector-contracts';
import { useRef, useState, type PointerEvent } from 'react';
import type { Command, Receipt } from '../../backend/src/mapping/contracts';
import { MappingError, type ProjectState } from './api';
import type { ConnectorPoint } from './connector-geometry';
import type { CanvasConnector, ConnectorEndpoint, ConnectorStyle } from '../../backend/src/mapping/connector-contracts';
import { ConnectorCreateRecovery } from './connector-recovery';
import type { ConnectorTarget } from './connector-targets';

type Create = Extract<Command, { type: 'connector.create' }>;
export type ConnectorDefaults = { path: CanvasConnector['path']; style: ConnectorStyle };
export type ConnectorDraft = ConnectorDefaults & { projectId: string; start: ConnectorPoint; end: ConnectorPoint; startEndpoint: ConnectorEndpoint; endEndpoint: ConnectorEndpoint };
function bindTarget(target: ConnectorTarget): Extract<ConnectorEndpoint, { kind: 'bound' }> {
  return { kind: 'bound', itemId: target.itemId, ...(target.targetKind ? { targetKind: target.targetKind } : {}), side: target.side };
}
const MIN_DRAG_PX = 4;
const MIN_FREE_LENGTH = 1;
type Adapters = {
  trackEdge: TrackEdge;
  defaults: ConnectorDefaults;
  toolLock: boolean;
  current: () => ProjectState | null;
  blocked: () => boolean;
  prepare: (projectId: string) => Promise<boolean>;
  point: (client: ConnectorPoint) => ConnectorPoint;
  center: () => ConnectorPoint | null;
  origin: (client: ConnectorPoint, lookup?: 'card-edge') => { endpoint: ConnectorEndpoint; point: ConnectorPoint } | null;
  execute: (command: Create) => Promise<Receipt>;
  read: (projectId: string) => Promise<ProjectState>;
  publish: (state: ProjectState, id: string) => void;
};

export function useConnectorCreate(adapters: Adapters) {
  const latest = useRef(adapters); latest.current = adapters;
  const [recovery] = useState(() => new ConnectorCreateRecovery());
  const [restored, setRestored] = useState<{ records: ReturnType<ConnectorCreateRecovery['list']>; error: string }>(() => {
    try { return { records: recovery.list(), error: '' }; }
    catch { return { records: [], error: '未确认连线恢复区无法读取，原记录仍保留' }; }
  });
  const [mode, setMode] = useState(false), [draft, setDraft] = useState<ConnectorDraft | null>(null);
  const [working, setWorking] = useState(false), [error, setError] = useState('');
  const [rejected, setRejected] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const keyboard = useRef<{ value: ConnectorDraft; origin: HTMLElement } | null>(null);
  const active = useRef<{ value: ConnectorDraft; pointerId: number; element: HTMLElement; startClient: ConnectorPoint; panned: boolean; blankTouch: boolean } | null>(null);
  const pending = useRef<Create | null>(null), activation = useRef(0), click = useRef<ConnectorPoint | null>(null);
  const preparingDirect = useRef(false);
  const confirmed = useRef<Receipt | null>(null);
  async function prepare(projectId: string, ready: () => void) {
    const epoch = ++activation.current;
    if (!(await latest.current.prepare(projectId))) return;
    if (activation.current === epoch && latest.current.current()?.project.id === projectId && !latest.current.blocked()) ready();
  }
  async function activate() {
    const projectId = latest.current.current()?.project.id;
    if (!projectId || keyboardBlocked()) return;
    await prepare(projectId, () => { setError(''); setMode(true); });
  }
  function cancelDraft() {
    const keys = keyboard.current;
    if (keys) {
      keyboard.current = null; setDraft(null);
      if (latest.current.current()?.project.id === keys.value.projectId && keys.origin.isConnected) keys.origin.focus();
    }
    const captured = active.current;
    if (!captured) return;
    active.current = null; setDraft(null);
    if (captured.element.hasPointerCapture(captured.pointerId)) captured.element.releasePointerCapture(captured.pointerId);
  }
  function deactivate() {
    if (pending.current) return;
    activation.current++; cancelDraft(); setMode(false);
  }
  async function send(command: Create) {
    let executing = false; setRejected(false);
    try {
      recovery.write(command, confirmed.current ?? undefined);
      executing = true;
      const receipt = await latest.current.execute(command);
      executing = false;
      if (receipt.commandId !== command.commandId || receipt.projectId !== command.projectId) throw new Error('连线保存确认与原请求不一致');
      if (confirmed.current && JSON.stringify(confirmed.current) !== JSON.stringify(receipt)) throw new Error('连线重试确认与已保存结果不一致');
      confirmed.current = receipt; recovery.write(command, receipt);
      const state = await latest.current.read(command.projectId);
      if (pending.current !== command || state.project.id !== command.projectId || latest.current.current()?.project.id !== command.projectId)
        throw new Error('连线所属项目已变化，原请求仍保留');
      const key = recovery.confirm(command); latest.current.publish(state, command.payload.id);
      setRestored(value => ({ ...value, records: value.records.filter(record => record.key !== key) }));
      pending.current = null; confirmed.current = null; setDraft(null); setError('');
      if (!latest.current.toolLock) setMode(false);
    } catch (failure) {
      setRejected(executing && !confirmed.current && failure instanceof MappingError && failure.code === 'INVALID_ENDPOINT');
      const message = failure instanceof Error ? failure.message : '连线保存尚未确认，原请求仍保留';
      setError(confirmed.current ? '连线已保存，画布回读未完成：' + message : message);
    } finally { setWorking(false); }
  }
  async function retry() {
    const command = pending.current;
    if (!command || working || latest.current.current()?.project.id !== command.projectId) return;
    setWorking(true); setError(''); await send(command);
  }
  async function recover(key: string) {
    const record = restored.records.find(value => value.key === key);
    if (!record || record.command.projectId !== latest.current.current()?.project.id || working ||
      pending.current || active.current || latest.current.blocked()) return;
    try {
      const saved = recovery.adopt(key), command = saved.command; pending.current = command; confirmed.current = saved.receipt ?? null;
      setWorking(true); setError(''); await send(command);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '未确认连线无法接管，原记录仍保留'); }
  }
  async function abandon() {
    const command = pending.current;
    if (!command || !rejected || confirmed.current || working || latest.current.current()?.project.id !== command.projectId) return;
    setWorking(true);
    try {
      const state = await latest.current.read(command.projectId);
      if (pending.current !== command || state.project.id !== command.projectId || latest.current.current()?.project.id !== command.projectId)
        throw new Error('连线所属项目已变化，原请求仍保留');
      const key = recovery.confirm(command); latest.current.publish(state, command.payload.id);
      setRestored(value => ({ ...value, records: value.records.filter(record => record.key !== key) }));
      pending.current = null; setDraft(null); setMode(false); setRejected(false); setError('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : '未能放弃本次连线，原请求仍保留'); }
    finally { setWorking(false); }
  }
  function submit(value: ConnectorDraft, fromKeyboard = false) {
    const command: Create = { commandId: crypto.randomUUID(), projectId: value.projectId, type: 'connector.create', expected: null,
      payload: { id: crypto.randomUUID(), path: value.path, style: value.style, start: value.startEndpoint, end: value.endEndpoint } };
    pending.current = command; confirmed.current = null;
    setFocusId(fromKeyboard ? command.payload.id : null); setDraft(value); setWorking(true); setError(''); void send(command);
  }
  function finish(value: ConnectorDraft, fromKeyboard = false) {
    if (mode) { submit(value, fromKeyboard); return; }
    // The explicit tool has already flushed editors. A direct connection
    // uses the same preflight only when the user confirms a valid endpoint.
    preparingDirect.current = true;
    setDraft(value);
    void prepare(value.projectId, () => submit(value, fromKeyboard)).finally(() => {
      preparingDirect.current = false;
      if (!pending.current) setDraft(null);
    });
  }
  function keyboardBlocked() {
    return latest.current.blocked() || !!pending.current || preparingDirect.current || !!active.current;
  }
  function startBlank(origin: HTMLElement) {
    const projectId = latest.current.current()?.project.id, point = latest.current.center();
    if (!mode || !projectId || !point || keyboardBlocked() || keyboard.current) return;
    const endpoint: ConnectorEndpoint = { kind: 'free', point };
    const value = { ...latest.current.defaults, projectId, start: point, end: point, startEndpoint: endpoint, endEndpoint: endpoint };
    keyboard.current = { value, origin }; setDraft(value); setError('');
  }
  function previewFree(dx = 0, dy = 0) {
    const captured = keyboard.current;
    if (!captured || keyboardBlocked() || captured.value.projectId !== latest.current.current()?.project.id) return;
    const point = { x: captured.value.end.x + dx, y: captured.value.end.y + dy };
    captured.value = { ...captured.value, end: point, endEndpoint: { kind: 'free', point } };
    setDraft(captured.value);
  }
  function chooseFree() {
    const captured = keyboard.current;
    if (!captured || keyboardBlocked() || captured.value.projectId !== latest.current.current()?.project.id) return;
    if (Math.hypot(captured.value.end.x - captured.value.start.x, captured.value.end.y - captured.value.start.y) < MIN_FREE_LENGTH) { cancelDraft(); return; }
    const value = { ...captured.value, endEndpoint: { kind: 'free' as const, point: captured.value.end } };
    keyboard.current = null; finish(value, true);
  }
  function previewAnchor(target: ConnectorTarget) {
    const captured = keyboard.current;
    if (!captured || captured.value.projectId !== latest.current.current()?.project.id) return;
    captured.value = { ...captured.value, end: target.point, endEndpoint: bindTarget(target) };
    setDraft(captured.value);
  }
  function chooseAnchor(target: ConnectorTarget, origin: HTMLElement) {
    const projectId = latest.current.current()?.project.id;
    if (!projectId || keyboardBlocked()) return;
    const endpoint = bindTarget(target);
    const captured = keyboard.current;
    if (!captured) {
      const value: ConnectorDraft = { ...latest.current.defaults, projectId, start: target.point, end: target.point, startEndpoint: endpoint,
        endEndpoint: { kind: 'free', point: target.point } };
      keyboard.current = { value, origin }; setDraft(value); setError('');
      return;
    }
    if (captured.value.projectId !== projectId) { cancelDraft(); return; }
    if (captured.value.startEndpoint.kind === 'bound' && endpointKey(captured.value.startEndpoint) === endpointKey({ kind: 'bound', ...target })) {
      setError('普通连线不能连接同一个对象'); return;
    }
    keyboard.current = null; finish({ ...captured.value, end: target.point, endEndpoint: endpoint }, true);
  }
  function input(event: PointerEvent<HTMLElement>, entries: ConnectorTarget[] = []) {
    if (event.type === 'pointerdown') {
      // 第二指加入时把手势交给画布缩放，后续非主触点也不能另起一条线。
      if (mode && event.pointerType === 'touch' && !event.isPrimary) {
        if (active.current?.blankTouch) cancelDraft();
        return false;
      }
      if (event.button !== 0 || keyboardBlocked() || keyboard.current) return false;
      const target = event.target as Element, projectId = latest.current.current()?.project.id;
      const entry = target.closest<HTMLElement>('.connector-entry');
      const anchor = entry && entries.find(value => value.itemId === entry.dataset.connectorItem &&
        value.side === entry.dataset.connectorSide && (value.targetKind ?? 'item') === entry.dataset.connectorKind);
      if (!projectId || (entry ? !anchor : !mode || !target.closest('.react-flow__pane') ||
        target.closest('button, input, textarea, [contenteditable=true], .react-flow__controls'))) return false;
      const client = { x: event.clientX, y: event.clientY };
      const bound = anchor ? { endpoint: bindTarget(anchor), point: anchor.point } : latest.current.origin(client);
      const start = bound?.point ?? latest.current.point(client);
      const value = { ...latest.current.defaults, projectId, start, end: start, startEndpoint: bound?.endpoint ?? { kind: 'free' as const, point: start }, endEndpoint: { kind: 'free' as const, point: start } };
      active.current = { value, pointerId: event.pointerId, element: event.currentTarget, startClient: client,
        panned: false, blankTouch: !entry && event.pointerType === 'touch' };
      event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); setDraft(value);
      return true;
    }
    const captured = active.current;
    if (!captured || captured.pointerId !== event.pointerId) return false;
    if (captured.value.projectId !== latest.current.current()?.project.id) { cancelDraft(); return false; }
    event.preventDefault(); event.stopPropagation();
    const client = { x: event.clientX, y: event.clientY };
    const project = () => {
      const bound = latest.current.origin(client, 'card-edge');
      const end = bound?.point ?? latest.current.point(client);
      return { ...captured.value, end, endEndpoint: bound?.endpoint ?? { kind: 'free' as const, point: end } };
    };
    const dragged = captured.panned || Math.hypot(client.x - captured.startClient.x, client.y - captured.startClient.y) >= MIN_DRAG_PX;
    if (event.type === 'pointermove') {
      const preview = () => { captured.value = project(); setDraft(captured.value); };
      preview();
      latest.current.trackEdge(client, () => dragged && active.current === captured, () => {
        captured.panned = true;
        preview();
      });
      return true;
    }
    if (event.type !== 'pointerup') return false;
    if (!dragged) {
      click.current = client; cancelDraft(); return true;
    }
    const value = project();
    if (value.startEndpoint.kind === 'bound' && value.endEndpoint.kind === 'bound' && endpointKey(value.startEndpoint) === endpointKey(value.endEndpoint)) {
      click.current = client; cancelDraft(); setError('普通连线不能连接同一个对象'); return true;
    }
    active.current = null; click.current = { x: event.clientX, y: event.clientY };
    if (captured.element.hasPointerCapture(event.pointerId)) captured.element.releasePointerCapture(event.pointerId);
    finish(value);
    return true;
  }
  function consumeClick(client: ConnectorPoint) {
    const end = click.current; click.current = null;
    return !!end && end.x === client.x && end.y === client.y;
  }
  return { mode, draft, working, error: error || restored.error, retryable: !!pending.current, retry, rejected, abandon,
    pointerActive: !!active.current,
    hasBlankTouch: () => !!active.current?.blankTouch,
    hasWorkspaceRecovery: restored.records.length > 0,
    recoveries: pending.current ? [] : restored.records.filter(record => record.command.projectId === latest.current.current()?.project.id), recover,
    activate, deactivate, input, cancelDraft, consumeClick, chooseAnchor, previewAnchor, focusId, focused: () => setFocusId(null),
    keyboardActive: !!keyboard.current, keyboardBlocked, startBlank, previewFree, chooseFree,
    hasGesture: () => !!active.current || !!keyboard.current, hasPending: () => !!active.current || !!keyboard.current || preparingDirect.current || !!pending.current || !!restored.error ||
      restored.records.some(record => record.command.projectId === latest.current.current()?.project.id) };
}
