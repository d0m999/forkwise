import { toBlob } from 'html-to-image';
import {
  EXPORT_CAPTURE_EVENT,
  EXPORT_CONTENT_SELECTOR,
  EXPORT_IGNORE_SELECTOR,
  EXPORT_PADDING,
} from './canvas-export-markers';

export type CanvasExportVisual = { transform: string; width: number; height: number };
export class CanvasExportSizeError extends Error {}
type Rect = { x: number; y: number; width: number; height: number };
type ExportCaptureDetail = { hold: (paused: Promise<void>) => void };
const IMAGE_LOAD_TIMEOUT_MS = 15_000;

async function waitForCapture(root: HTMLElement) {
  let paused = Promise.resolve();
  root.dispatchEvent(new CustomEvent<ExportCaptureDetail>(EXPORT_CAPTURE_EVENT, {
    detail: { hold(next) { paused = next; } },
  }));
  await paused;
  for (let frame = 0; frame < 2; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

// The interactive canvas keeps off-screen shells mounted. Full-canvas capture
// requests every original and waits for metadata, decoded pixels and GIF first frames.
async function waitForCanvasImages(root: HTMLElement, isCurrent: () => boolean) {
  if (!root.querySelector('[data-canvas-image]')) return;
  await new Promise<void>((resolve, reject) => {
    let decoding = false;
    const observer = new MutationObserver(check);
    const timeout = window.setTimeout(() => fail(new Error('等待图片原件超时')), IMAGE_LOAD_TIMEOUT_MS);
    function release() { window.clearTimeout(timeout); observer.disconnect(); }
    function fail(error: unknown) { release(); reject(error); }
    function check() {
      if (!root.isConnected || !isCurrent()) {
        fail(new Error('导出时出现尚未保存的编辑或已保存状态已变化，已取消下载；请重新导出，项目未修改'));
        return;
      }
      if (root.querySelector('[data-canvas-image="error"], [data-canvas-image] [data-gif-frame="error"]')) {
        fail(new Error('图片原件不可用'));
        return;
      }
      if (decoding || root.querySelector('[data-canvas-image="pending"], [data-canvas-image="gif"]:not(:has([data-gif-frame="ready"]))')) return;
      decoding = true;
      const images = root.querySelectorAll<HTMLImageElement>('[data-canvas-image="image"] img');
      Promise.all([...images].map(image => image.decode())).then(() => {
        release();
        resolve();
      }, fail);
    }
    // A project switch can remove the canvas while metadata or decode is pending.
    observer.observe(root.ownerDocument.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-canvas-image', 'data-gif-frame', 'data-snapshot', 'data-revision'] });
    check();
  });
}

function contentBounds(root: HTMLElement): Rect {
  const viewport = root.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport) throw new Error('画布尚未完成绘制，无法导出');
  const transform = new DOMMatrixReadOnly(getComputedStyle(viewport).transform === 'none' ? undefined : getComputedStyle(viewport).transform);
  const rootRect = root.getBoundingClientRect();
  const rectangles = [...root.querySelectorAll<HTMLElement>(EXPORT_CONTENT_SELECTOR)]
    .filter(element => !element.closest(EXPORT_IGNORE_SELECTOR) && getComputedStyle(element).display !== 'none')
    .map(element => {
      const rect = element.getBoundingClientRect();
      const left = (rect.left - rootRect.left - transform.e) / transform.a;
      const top = (rect.top - rootRect.top - transform.f) / transform.d;
      return { x: left, y: top, width: rect.width / transform.a, height: rect.height / transform.d };
    })
    .filter(rect => Number.isFinite(rect.x + rect.y + rect.width + rect.height) && rect.width > 0 && rect.height > 0);
  if (!rectangles.length) return { x: 0, y: 0, width: 320, height: 200 };
  const left = Math.min(...rectangles.map(rect => rect.x));
  const top = Math.min(...rectangles.map(rect => rect.y));
  const right = Math.max(...rectangles.map(rect => rect.x + rect.width));
  const bottom = Math.max(...rectangles.map(rect => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export async function renderCanvasPng(
  root: HTMLElement,
  setExportViewport: (visual: CanvasExportVisual | null) => void,
  isCurrent: () => boolean,
  options?: { limits: { dimension: number; pixels: number }; embeddedMediaOnly: boolean },
): Promise<Blob> {
  const bounds = contentBounds(root);
  const width = Math.max(1, Math.ceil(bounds.width + EXPORT_PADDING * 2));
  const height = Math.max(1, Math.ceil(bounds.height + EXPORT_PADDING * 2));
  const limits = options?.limits;
  if (limits && (width > limits.dimension || height > limits.dimension || width * height > limits.pixels))
    throw new CanvasExportSizeError('画布图像超过允许尺寸');
  setExportViewport({
    width,
    height,
    transform: `translate(${EXPORT_PADDING - bounds.x}px, ${EXPORT_PADDING - bounds.y}px) scale(1)`,
  });
  try {
    await waitForCapture(root);
    await waitForCanvasImages(root, isCurrent);
    if (!isCurrent()) throw new Error('导出时出现尚未保存的编辑或已保存状态已变化，已取消下载；请重新导出，项目未修改');
    const blob = await toBlob(root, {
      width,
      height,
      style: { width: `${width}px`, height: `${height}px` },
      backgroundColor: '#f6f7f9',
      pixelRatio: 1,
      skipFonts: true,
      includeQueryParams: true,
      fetchRequestInit: { credentials: options?.embeddedMediaOnly ? 'omit' : 'same-origin' },
      filter: node => !(node instanceof Element) || !node.closest(EXPORT_IGNORE_SELECTOR),
    });
    if (!isCurrent()) throw new Error('导出时出现尚未保存的编辑或已保存状态已变化，已取消下载；请重新导出，项目未修改');
    if (!blob || blob.size < 8 || blob.type !== 'image/png') throw new Error('画布图像生成失败：浏览器未返回 PNG；请重试，项目未修改');
    return blob;
  } catch (error) {
    if (error instanceof Error && error.message.includes('项目')) throw error;
    throw new Error(`画布图像生成失败：${error instanceof Error ? error.message : '未知错误'}；请重试，项目未修改`, { cause: error });
  } finally {
    setExportViewport(null);
  }
}
