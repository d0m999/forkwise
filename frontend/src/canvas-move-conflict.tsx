import { recoveryPrefix as workspaceRecoveryPrefix } from './workspace-recovery';
import { useResearchText } from './research-language';
import { useRef, useState } from "react";
import { api, type Command, type ProjectState } from "./api";
import { MappingCommand } from "../../backend/src/mapping/contracts";

type GeometryCommand = Extract<Command, { type: 'canvas.move' | 'canvas.move-selection' | 'video.resize' }>;
export function hasCanvasGeometryConflict(command: Command): command is GeometryCommand {
  return command.type === 'canvas.move' || command.type === 'canvas.move-selection' || command.type === 'video.resize';
}
type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type CanvasMoveIntent = { targets: {
  kind: 'card' | 'text' | 'shape' | 'image' | 'stroke' | 'video';
  id: string; itemId: string; poseVersionId: string;
  pose: (Point & Size) | null;
  x: number; y: number;
}[] };
type Conflict = CanvasMoveIntent & { command: GeometryCommand; saved: { itemId: string; position?: Point & Partial<Size> | null }[] };
const prefix = workspaceRecoveryPrefix + "forkwise:canvas-move-conflict:v1:";
const point = (value: unknown): value is Point => !!value && typeof value === 'object' &&
  Number.isFinite((value as Point).x) && Number.isFinite((value as Point).y);

export function useCanvasMoveConflict(publish: (state: ProjectState) => void) {
  const [key] = useState(() => prefix + crypto.randomUUID());
  const current = useRef<Conflict | null>(null);
  const identity = useRef<object | null>(null);
  const [value, setValue] = useState<Conflict | null>(null), [error, setError] = useState("");
  function list() {
    const records: { key: string; value: Conflict }[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const name = localStorage.key(index)!;
      if (!name.startsWith(prefix) || name === key) continue;
      try {
        const record = JSON.parse(localStorage.getItem(name)!);
        const parsed = MappingCommand.safeParse(record.value?.command);
        if (!parsed.success || !hasCanvasGeometryConflict(parsed.data)) continue;
        const command = parsed.data, saved = record.value.saved;
        // Legacy records contain destinations and saved comparisons, but no
        // original Pose. Preserve that absence rather than inventing one.
        const targets: CanvasMoveIntent['targets'] | undefined = record.schema === 1 && command.type === 'canvas.move'
          ? command.payload.targets.map(target => ({ ...target, poseVersionId: command.expected[target.itemId]!, pose: null }))
          : record.schema === 2 ? record.value.targets : undefined;
        if (!Array.isArray(targets) || !Array.isArray(saved) || saved.length !== targets.length || !targets.length) continue;
        const poses = command.type === 'canvas.move' ? command.expected : command.type === 'canvas.move-selection'
          ? command.expected.poses : { [targets[0]!.itemId]: command.expected };
        if (Object.keys(poses).length !== targets.length || new Set(targets.map(target => target.itemId)).size !== targets.length) continue;
        if (!targets.every(target => ['card', 'text', 'shape', 'image', 'stroke', 'video'].includes(target.kind) &&
          typeof target.id === 'string' && typeof target.itemId === 'string' && poses[target.itemId] === target.poseVersionId && point(target) &&
          (target.pose === null || point(target.pose) && Number.isFinite(target.pose.width) && Number.isFinite(target.pose.height)))) continue;
        if (command.type === 'canvas.move' && !targets.every((target, i) => {
          const original = command.payload.targets[i];
          return original && target.kind === original.kind && target.id === original.id && target.itemId === original.itemId && target.x === original.x && target.y === original.y;
        })) continue;
        if (!saved.every((row, i) => row?.itemId === targets[i]!.itemId &&
          (row.position === undefined || row.position === null || point(row.position)))) continue;
        if (command.type === 'video.resize') {
          const [target] = targets, position = saved[0].position;
          if (target!.kind !== 'video' || target!.id !== command.payload.id || !target!.pose ||
            target!.x !== command.payload.pose.x || target!.y !== command.payload.pose.y ||
            position && (!Number.isFinite(position.width) || !Number.isFinite(position.height))) continue;
        }
        records.push({ key: name, value: { command, targets, saved } });
      } catch { /* Unknown records remain untouched. */ }
    }
    return records;
  }
  const [recoveries, setRecoveries] = useState(list);
  function store(next: Conflict, install = false) {
    localStorage.setItem(key, JSON.stringify({ schema: 2, value: next }));
    if (install) identity.current = {};
    current.current = next; setValue(next); setError("");
  }
  async function readSaved() {
    const record = current.current;
    if (!record) return false;
    const owner = identity.current;
    try {
      const latest = await api.project(record.command.projectId);
      if (identity.current !== owner) return false;
      const saved = record.targets.map(target => {
        const object = (target.kind === 'card' ? latest.cards : target.kind === 'shape' ? latest.shapes :
          target.kind === 'image' ? latest.images : target.kind === 'stroke' ? latest.strokes : target.kind === 'video' ? latest.videos : latest.texts)?.find(item => item.id === target.id && item.item.id === target.itemId);
        const pose = object?.item.pose;
        const position = pose ? (record.command.type === 'video.resize' ? pose : { x: pose.x, y: pose.y }) : null;
        return { itemId: target.itemId, position };
      });
      store({ ...record, saved });
      return true;
    } catch { if (identity.current === owner) setError(record.command.type === 'video.resize' ? '无法读取已保存布局，本次缩放仍保留，请重试读取' : '无法读取已保存位置，原移动意图仍保留，请重试读取'); return false; }
  }
  async function open(command: GeometryCommand, intent?: CanvasMoveIntent) {
    const targets = intent?.targets ?? (command.type === 'canvas.move' ? command.payload.targets.map(target =>
      ({ ...target, poseVersionId: command.expected[target.itemId]!, pose: null })) : null);
    if (!targets) throw new Error('缺少原布局，无法接管冲突草稿');
    // Persistence transfers the rejected request to this existing owner. A
    // comparison read may fail afterwards without sending that request again.
    store({ command, targets: structuredClone(targets), saved: targets.map(target => ({ itemId: target.itemId })) }, true);
    await readSaved();
  }
  function recover(name: string) {
    if (current.current) return;
    const record = list().find(entry => entry.key === name);
    if (!record) return;
    try { store(record.value, true); localStorage.removeItem(name); setRecoveries(list()); void readSaved(); }
    catch { setError(record.value.command.type === 'video.resize' ? "无法接管视频缩放草稿" : "无法接管混合移动恢复记录，请保留原意图"); }
  }
  async function abandon() {
    const record = current.current;
    if (!record) return;
    const owner = identity.current;
    try {
      const latest = await api.project(record.command.projectId);
      if (identity.current !== owner) return;
      localStorage.removeItem(key); identity.current = null; current.current = null; setValue(null); setError(""); publish(latest);
    } catch { if (identity.current === owner) setError(record.command.type === 'video.resize' ? "无法读取已保存布局，本次缩放仍保留，请重新读取" : "无法读取成员已保存位置，本次移动意图仍保留，请重新读取"); }
  }
  return { value, open, recover, abandon, retry: readSaved, recoveries, error, hasPending: () => !!current.current,
    status: value ? value.command.type === 'video.resize' ? "视频缩放存在保存冲突" : "混合移动存在保存冲突"
      : recoveries.some(record => record.value.command.type === 'video.resize') ? "有待恢复的视频缩放草稿"
        : recoveries.length ? "有待恢复的混合移动草稿" : "" };
}
export function CanvasMoveConflictPanel({ value, abandon }: { value: Conflict; abandon: () => Promise<void> }) {
  const ui = useResearchText();
  const resize = value.command.type === 'video.resize' ? value.command : null;
  const label = resize ? '位置和尺寸' : '位置';
  const show = (pose: Point & Partial<Size>) => `${pose.x}, ${pose.y}${resize ? ` · ${pose.width} × ${pose.height}` : ''}`;
  const kinds = { card: '卡片', shape: '形状', image: '图片', stroke: '笔迹', text: '文字', video: '视频' };
  return <section className="conflict-panel" aria-label={resize ? ui("视频缩放保存冲突") : ui("混合移动保存冲突")}>
    <h2>{resize ? ui("视频缩放未保存") : ui("混合移动未保存")}</h2>
    <p>{resize ? ui("可查看本次缩放和已保存的布局。")
      : ui("全部成员均未按本次意图移动。对比整组位置后，可明确放弃本次移动，保留当前已保存位置。")}</p>
    <table><thead><tr><th>{ui("对象")}</th><th>{ui("原")}{ui(label)}</th><th>{resize ? ui("本次位置和尺寸") : ui("本次移动位置")}</th><th>{ui("已保存")}{ui(label)}</th></tr></thead>
      <tbody>{value.targets.map((target, index) => {
        const saved = value.saved[index]?.position;
        return <tr key={target.itemId}>
          <td>{ui(kinds[target.kind])} {index + 1}</td>
          <td>{target.pose ? show(target.pose) : ui("原位置未记录")}</td>
          <td>{show(resize?.payload.pose ?? target)}</td>
          <td>{saved === undefined ? ui("尚未读取") : saved === null ? ui("对象已删除") : show(saved)}</td>
        </tr>;
      })}</tbody></table>
    <button onClick={() => void abandon()}>{resize ? ui("放弃本次视频缩放，保留已保存布局") : ui("放弃本次混合移动，保留已保存位置")}</button>
  </section>;
}
