import { useEffect, useRef, useState } from 'react';
import { followerFields } from './attachment-follow';
import { centerMotion, croppedPose } from '../../backend/src/mapping/image-placement';
import type { CanvasImage } from '../../backend/src/mapping/image-contracts';
import type { Command, ProjectState } from './api';
import { captureMemberDeletion } from './canvas-group-commands';
import type { DerivedPoseAcknowledgements } from './derived-pose-acknowledgements';
export type ImagePose = CanvasImage['item']['pose'];
// Only the execute boundary may classify a write as rejected. A failed read
// after an acknowledged write still requires confirmation of that request.
export class ImageWriteRejected extends Error {}
export function useImageGeometry(authority: () => ProjectState | null, commit: (command: Command, done?: () => void, prepare?: () => Promise<boolean>) => Promise<boolean | undefined>, readSaved: (projectId: string) => Promise<unknown>, historyBlocked: () => boolean, derived?: DerivedPoseAcknowledgements) {
  const gesture = useRef<{ projectId: string; value: CanvasImage; snapshot: ProjectState } | null>(null);
  const request = useRef<Command | null>(null), running = useRef(false);
  const beforeSend = useRef<(() => void | Promise<void>) | null>(null);
  const [poses, setPoses] = useState<Record<string, ImagePose>>({});
  const [dragging, setDragging] = useState(false), [pending, setPending] = useState(false);
  const [cropping, setCropping] = useState<{ projectId: string; value: CanvasImage } | null>(null);
  const [error, setError] = useState('');
  const rejectedRequest = useRef<Command | null>(null), [rejected, setRejected] = useState(false);
  function clear(command: Command) {
    if (request.current !== command) return;
    request.current = null; rejectedRequest.current = null; beforeSend.current = null;
    setRejected(false); setPoses({}); setCropping(null); setPending(false); setError('');
  }
  async function retry() {
    const command = request.current;
    if (!command || running.current || rejectedRequest.current) return;
    running.current = true; setError('');
    const confirmed = () => {
      if (request.current !== command) return;
      clear(command);
    };
    try {
      if (await commit(command, confirmed, async () => {
        await beforeSend.current?.();
        beforeSend.current = null;
        return true;
      })) confirmed();
      else if (request.current === command) setError('图片调整尚未确认，请先完成其他保存后重试原请求');
    } catch (failure) {
      if (request.current === command) {
        if (failure instanceof ImageWriteRejected) { rejectedRequest.current = command; setRejected(true); }
        setError(failure instanceof Error ? failure.message : '图片调整尚未确认，原请求仍保留');
      }
    }
    finally { running.current = false; }
  }
  async function abandon() {
    const command = rejectedRequest.current;
    if (!command || request.current !== command || running.current) return;
    running.current = true;
    try { await readSaved(command.projectId); clear(command); }
    catch { setError('无法读取图片已保存状态，本次调整仍保留，请重新读取'); }
    finally { running.current = false; }
  }
  function send(command: Command, snapshot: ProjectState, prepare: () => void | Promise<void>) {
    request.current = command;
    beforeSend.current = async () => {
      if (command.type !== 'image.transform' && command.type !== 'image.crop') return prepare();
      const captured = snapshot.images?.find(row => row.id === command.payload.id);
      if (!captured) return prepare();
      // Keep the original attachment set. Only known local receipts can update its pose versions.
      const state = await derived?.project(snapshot, new Set([captured.item.id])) ?? snapshot;
      const image = state.images!.find(row => row.id === captured.id)!;
      await prepare();
      const next = command.type === 'image.transform' ? command.payload.pose : croppedPose(image, command.payload.crop);
      Object.assign(command, followerFields(state, [centerMotion(image.item.id, image.item.pose, next)], new Set()));
    };
    setPending(true);
    void retry();
  }
  function cancel() { gesture.current = null; setDragging(false); if (!request.current) { setPoses({}); setCropping(null); } }
  useEffect(() => { cancel(); }, [authority()?.project.id]);
  function start(value: CanvasImage) {
    const current = authority();
    if (!current || historyBlocked() || gesture.current || request.current) return false;
    gesture.current = { projectId: current.project.id, value: structuredClone(value), snapshot: current };
    setDragging(true); return true;
  }
  function preview(pose: ImagePose) {
    if (gesture.current) setPoses({ [gesture.current.value.item.id]: pose });
  }
  function finish(pose: ImagePose) {
    const captured = gesture.current; gesture.current = null; setDragging(false);
    if (!captured) return;
    const { value, projectId } = captured;
    if (JSON.stringify(pose) === JSON.stringify(value.item.pose)) { setPoses({}); return; }
    const { rotation: _rotation, ...layout } = pose;
    setPoses({ [value.item.id]: pose });
    const command = { commandId: crypto.randomUUID(), projectId, type: 'image.transform' as const,
      expected: { image: value.versionId, pose: value.item.versionId }, payload: { id: value.id, pose: layout } };
    send(command, captured.snapshot, async () => {
      const item = await derived?.item(projectId, value.item) ?? value.item;
      command.expected.pose = item.versionId;
      layout.x += item.pose.x - value.item.pose.x;
      layout.y += item.pose.y - value.item.pose.y;
    });
  }
  function beginCrop(value: CanvasImage) { if (start(value)) setCropping(gesture.current); }
  function finishCrop(crop: CanvasImage['content']['crop']) {
    const captured = gesture.current;
    if (!captured || !cropping) return;
    gesture.current = null; setDragging(false);
    const { value, projectId } = captured;
    const command = { commandId: crypto.randomUUID(), projectId, type: 'image.crop' as const,
      expected: { image: value.versionId, pose: value.item.versionId }, payload: { id: value.id, crop } };
    send(command, captured.snapshot, () => {
      command.expected.pose = derived?.version(projectId, value.item.id, command.expected.pose) ?? command.expected.pose;
    });
  }
  function adjust(value: CanvasImage, next: ImagePose | null) { if (next && start(value)) finish(next); }
  function operate(value: CanvasImage, direction: 'left' | 'right' | 'delete' | 'restore') {
    const current = authority();
    if (!current || historyBlocked() || gesture.current || request.current) return;
    if (direction === 'delete') {
      const facts = captureMemberDeletion(current, value);
      if (!facts) {
        setError('请先确认原图片和完整连线投影，再明确删除'); return;
      }
      const command = { commandId: crypto.randomUUID(), projectId: current.project.id, type: 'image.delete' as const,
        expected: { image: value.versionId, pose: value.item.versionId, ...facts }, payload: { id: value.id } };
      send(command, current, () => {
        command.expected.pose = derived?.version(command.projectId, value.item.id, command.expected.pose) ?? command.expected.pose;
      });
      return;
    }
    const command: Command = { commandId: crypto.randomUUID(), projectId: current.project.id,
      expected: { image: value.versionId, pose: value.item.versionId },
      ...(direction === 'restore' ? { type: 'image.crop', payload: { id: value.id, crop: { x: 0, y: 0, width: 1, height: 1 } } } : { type: 'image.rotate', payload: { id: value.id, direction } }) };
    send(command, current, () => {
      command.expected.pose = derived?.version(command.projectId, value.item.id, command.expected.pose) ?? command.expected.pose;
    });
  }
  return { poses, dragging, pending, cropping, beginCrop, finishCrop, start, preview, finish, adjust, cancel, operate, error, retry, rejected, abandon,
    hasPending: (projectId?: string) => projectId === undefined ? !!request.current || !!gesture.current
      : request.current?.projectId === projectId || gesture.current?.projectId === projectId };
}
export type ImageGeometry = ReturnType<typeof useImageGeometry>;
