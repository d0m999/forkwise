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

// 皮肤与深色样式都限定在 :root。用独立文档重算已就绪画布的样式，避免切换工作台。
async function projectCanvasPng(root: HTMLElement, theme: string, scheme: string,
  options: Parameters<typeof toBlob>[1] & Pick<CanvasExportVisual, 'width' | 'height'>) {
  const frame = document.createElement('iframe');
  frame.inert = true;
  frame.style.cssText = `position:fixed;left:-100vw;top:0;width:100vw;height:100vh;border:0;opacity:0;pointer-events:none`;
  document.body.append(frame);
  try {
    const target = frame.contentDocument!;
    target.documentElement.lang = document.documentElement.lang;
    target.documentElement.dataset.theme = theme;
    target.documentElement.dataset.colorScheme = scheme;
    const styles = target.createElement('style');
    styles.textContent = [...document.styleSheets].filter(sheet => !sheet.disabled)
      .flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText)).join('\n');
    target.head.append(styles);
    const canvas = target.createElement('main');
    canvas.className = 'canvas';
    canvas.dataset.exporting = 'true';
    // 副本没有 .workspace 提供定位变量。按源视口排版连线标签，整图尺寸仍由内容边界决定。
    const { width, height } = root.getBoundingClientRect();
    canvas.style.cssText = `inset:0;width:${width}px;height:${height}px`;
    const copy = root.cloneNode(true) as HTMLElement;
    // html-to-image 会把百分比宽高固化成源视口像素。只让点阵铺满成图，不改变连线文字的排版。
    const grid = copy.querySelector<SVGSVGElement>('.react-flow__background');
    if (grid) {
      grid.style.width = `${options.width}px`;
      grid.style.height = `${options.height}px`;
    }
    // cloneNode 不复制画布像素，动图的首帧已经在原画布解码完成。
    const originals = root.querySelectorAll('canvas');
    copy.querySelectorAll('canvas').forEach((node, index) => {
      node.getContext('2d')!.drawImage(originals[index]!, 0, 0);
    });
    canvas.append(copy);
    target.body.append(canvas);
    // html-to-image 整块克隆 SVG，不会逐个读取其子节点的计算样式。
    for (const node of copy.querySelectorAll<SVGElement>('.canvas-stroke > :not([aria-hidden]), .react-flow__background-pattern, .canvas-connector > path')) {
      const paint = getComputedStyle(node);
      node.style.fill = paint.fill;
      node.style.stroke = paint.stroke;
      node.style.strokeLinecap = paint.strokeLinecap;
    }
    return await toBlob(copy, { ...options, backgroundColor: getComputedStyle(canvas).backgroundColor });
  } finally {
    frame.remove();
  }
}

export async function renderCanvasPng(
  root: HTMLElement,
  setExportViewport: (visual: CanvasExportVisual | null) => void,
  isCurrent: () => boolean,
  options: { light: boolean } | { limits: { dimension: number; pixels: number }; embeddedMediaOnly: true },
): Promise<Blob> {
  const bounds = contentBounds(root);
  const width = Math.max(1, Math.ceil(bounds.width + EXPORT_PADDING * 2));
  const height = Math.max(1, Math.ceil(bounds.height + EXPORT_PADDING * 2));
  const limits = 'limits' in options ? options.limits : undefined;
  const { theme = 'apricot', colorScheme = 'light' } = document.documentElement.dataset;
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
    const capture = {
      width,
      height,
      style: { width: `${width}px`, height: `${height}px` },
      backgroundColor: '#f6f7f9',
      pixelRatio: 1,
      skipFonts: true,
      includeQueryParams: true,
      fetchRequestInit: { credentials: 'embeddedMediaOnly' in options ? 'omit' : 'same-origin' },
      filter: node => node.nodeType !== Node.ELEMENT_NODE || !node.closest(EXPORT_IGNORE_SELECTOR),
    } satisfies NonNullable<Parameters<typeof toBlob>[1]>;
    const blob = 'light' in options
      ? await projectCanvasPng(root, theme, options.light ? 'light' : colorScheme, capture)
      : await toBlob(root, capture);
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
