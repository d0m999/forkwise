import type { Page, TestInfo } from '@playwright/test';
import { expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// D504 取 R06 浅色，D533 取 R07 A 深色。纯色填充按 sRGB 字节精确比较，无截图容差。
const palette = {
  apricot: { light: ['f8f5ef','ffffff','f3ac64','ffffff'], dark: ['151416','3b3536','ffb581','302e31'] },
  mist: { light: ['eef3f9','ffffff','285c98','ffffff'], dark: ['10141d','303e53','96c4ff','29313f'] },
  pine: { light: ['edf4f0','1e3c35','fac087','ffffff'], dark: ['101617','24463e','ffc58f','2a3235'] },
};

// R11 中主题与明暗的选中外框、底色和勾选文字独立于画布工具的选中色。
const choice = {
  apricot: { light: 'cf6a26 ffe8d5 924617', dark: 'f6a565 4c3325 ffc497' },
  mist: { light: '427bc0 dceafb 275e9f', dark: '94bfff 253f61 afcffc' },
  pine: { light: '27795f d5ede1 16604a', dark: '79ceac 22463c a3e0c9' },
};

export async function measure(page: Page) {
  return page.evaluate(async () => {
    const ctx = document.createElement('canvas').getContext('2d',{willReadFrequently:true})!;
    await document.fonts.ready;
    await Promise.all([...document.images].filter(i => i.getClientRects().length).map(i => i.decode()));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const sample = (e: Element) => {
      const { x,y,width,height } = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      const range = document.createRange();
      range.selectNodeContents(e);
      const lines = new Set([...range.getClientRects()].filter(r => r.bottom <= y+height && r.top >= y).map(r => r.y)).size;
      const target = document.elementFromPoint(x+width/2,y+height/2);
      const rgb = (css: string) => {
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle = css;
        ctx.fillRect(0,0,1,1);
        return [...ctx.getImageData(0,0,1,1).data].map(v => v.toString(16).padStart(2,'0')).join('').replace(/ff$/, '');
      };
      return { x,y,width,height, lines, padding:s.padding, gap:s.gap, layer:s.zIndex, bg: rgb(s.backgroundColor), fg: rgb(s.color), stroke: s.stroke, paint: s.stroke === 'none' ? null : rgb(s.stroke),
        color: s.color, background: s.backgroundColor, font: s.font, shadow: s.boxShadow, outline: s.outline, outlineColor: rgb(s.outlineColor),
        edge: rgb(s.borderColor), border: s.border, radius: s.borderRadius, scroll: [e.scrollLeft,e.scrollTop], text: e.textContent?.slice(0,80),
        hit: !!target && e.contains(target), focus: e.matches(':focus-visible'), pressed: e.getAttribute('aria-pressed') };
    };
    const one = (selector: string) => {
      const el = document.querySelector(selector);
      return el ? sample(el) : null;
    };
    return { viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, scale: visualViewport!.scale,
      cards: document.querySelectorAll('.thought-card').length,
      selection: [...document.querySelectorAll('.react-flow__node.selected')].map(node => node.getAttribute('data-id')),
      rows: new Set([...document.querySelectorAll('.canvas-tool-dock .canvas-tool-button')].map(t => t.getBoundingClientRect().y)).size,
      theme: document.documentElement.dataset.theme, scheme: document.documentElement.dataset.colorScheme,
      lang: document.documentElement.lang, focused: document.hasFocus(), focus: document.activeElement!.className,
      transform: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform,
      canvas: one('#project-canvas'), dock: one('.canvas-tool-dock'), tool: one('.canvas-tool-dock [data-mode-tool][aria-pressed=true]'),
      card: one('.thought-card:has(.project-tag[title="INTC"])'), title: one('.thought-card:has(.project-tag[title="INTC"]) .title-button'),
      body: one('.thought-card:has(.project-tag[title="INTC"]) .preview'),
      tag: one('.thought-card .project-tag[title="INTC"]'), neutral: one('.thought-card .project-tag[title="季度跟踪"]'),
      line: one('[data-connector-id="line-0"].canvas-connector'), pen: one('.canvas-stroke path:not([aria-hidden])'),
      menu: one('#project-navigation'), dialog: one('dialog.workspace-settings[open]'),
      pane: one('.workspace-settings[open] :is(article,.quick-appearance)'),
      disabled: one('.canvas-tool-button:is(:disabled,[aria-disabled=true])'),
      boardNeutral: one('.body-editor .project-tag[title="季度跟踪"]'),
      board: one('.body-editor .project-tag[title="INTC"]'),
      choices: [...document.querySelectorAll('.workspace-settings[open] :is([data-skin],[data-mode])')].map(sample) };
  });
}

type Reading = Awaited<ReturnType<typeof measure>>;
// WCAG 相对亮度。小号正文、标签取 4.5:1，非文字图形取 3:1。
function luminance(hex: string) {
  const channel = (index: number) => {
    const c = parseInt(hex.slice(index,index+2),16)/255;
    return c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4;
  };
  return 0.2126*channel(0)+0.7152*channel(2)+0.0722*channel(4);
}
function contrast(fg: string, bg: string) {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}

// 顶栏有透明按钮、独立浅底和半透明选中底。按实际祖先层逐层合成，不能只看工具栏令牌。
export async function topbarColors(page: Page) {
  const readings = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d',{willReadFrequently:true})!;
    const hex = () => [...ctx.getImageData(0,0,1,1).data.slice(0,3)].map(v => v.toString(16).padStart(2,'0')).join('');
    const selector = '.topbar :is(.workspace-brand,.workspace-wordmark,.project-create,.project-overflow,.project-tabs button,.project-tabs small,.project-search-trigger,kbd,.workspace-actions > button,.project-menu-trigger,.main-views button,.chat-entry,.topbar-context > button,.project-menu-popover [role=menuitem])';
    return [...document.querySelectorAll(selector)].flatMap(el => {
      const {x,y,width,height} = el.getBoundingClientRect();
      const button = el.closest('button')!;
      if (!width || !height || !button.contains(document.elementFromPoint(x+width/2,y+height/2))) return [];
      const layers: string[] = [];
      for (let node: Element|null = el; node; node=node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display !== 'contents') layers.unshift(style.backgroundColor);
      }
      ctx.clearRect(0,0,1,1);
      for (const layer of layers) { ctx.fillStyle = layer; ctx.fillRect(0,0,1,1); }
      const bg = hex();
      ctx.fillStyle = getComputedStyle(el).color;
      ctx.fillRect(0,0,1,1);
      return [{ name: button.className || button.getAttribute('aria-label') || button.textContent, tag: el.tagName,
        fg: hex(), bg, hover: button.matches(':hover'), expanded: button.getAttribute('aria-expanded'),
        disabled: button.matches(':disabled,[aria-disabled=true]'), x,y,width,height }];
    });
  });
  return readings.map(r => ({...r, ratio: contrast(r.fg,r.bg)}));
}

export function contrasts(r: Reading) {
  const values: Record<string,number> = {};
  for (const key of ['title','tag','neutral','body','dock','tool','menu','dialog','line','pen'] as const) {
    const part = r[key];
    if (!part) continue;
    values[key] = contrast(key === 'pen' ? part.paint! : part.fg,
      key === 'line' || key === 'pen' ? r.canvas!.bg : part.bg);
  }
  if (r.tool?.focus) values.focus = contrast(r.tool.outlineColor,r.tool.bg);
  return values;
}

export function failures(r: Reading, theme: keyof typeof palette, mode: 'light' | 'dark') {
  const errors: string[] = [];
  const targets = palette[theme][mode];
  for (const [i,key] of (['canvas','dock','tool','card'] as const).entries()) {
    if (r[key]?.bg !== targets[i]) errors.push(key + ' ' + r[key]?.bg + ' ≠ ' + targets[i]);
  }
  for (const [key,value] of Object.entries(contrasts(r))) {
    if (value < (['tool','line','pen','focus'].includes(key) ? 3 : 4.5)) errors.push(key+' contrast '+value);
  }
  if (r.dialog) {
    const selected = r.choices.filter(c => c.pressed==='true');
    if (selected.length!==2 || selected.some(c => [c.edge,c.bg,c.fg].join(' ') !== choice[theme][mode])) errors.push('appearance choice');
  }
  const dark = mode === 'dark';
  if (r.body?.bg !== r.card?.bg) errors.push('body');
  for (const key of ['title','tag','neutral'] as const) {
    const part = r[key];
    if (!part || (luminance(part.fg)>luminance(part.bg)) !== dark) errors.push(key+' polarity');
  }
  if (dark && (r.title?.fg !== 'ffc585' || r.tag?.fg !== 'b0dbf9' || r.neutral?.fg !== 'd4d4d4')) errors.push('dark pigment');
  if (!dark && (r.title?.bg !== 'f7e9bd' || r.tag?.bg !== 'eaf2f7' || r.neutral?.bg !== 'f7f7f5')) errors.push('light pigment');
  if ((r.line?.fg === '993d14') === dark || (r.pen?.paint === '365ec9') === dark) errors.push('line/pen');
  return errors;
}

// 在浏览器解码本次全屏而非再次截图，裁剪不缩放。
export async function capture(page: Page, info: TestInfo, id: string, r: Reading) {
  const b = id.endsWith('-board') ? r.board! : id.endsWith('-focus') ? r.dock! : r.pane ?? r.menu ?? r.card!;
  const screen = await page.screenshot({ caret: 'hide' });
  const detail = await page.evaluate(async ({ bytes, b, probes }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = image.width;
    c.height = image.height;
    const ctx = c.getContext('2d',{willReadFrequently:true})!;
    ctx.drawImage(image,0,0);
    const counts: Record<string,number> = {};
    for (const [key,v] of Object.entries(probes)) {
      if (!v) continue;
      const color = parseInt(key==='line' ? v.fg : key==='pen' ? v.paint! : v.bg,16);
      const pixels = ctx.getImageData(v.x,v.y,v.width,v.height).data;
      let count = 0;
      for (let i=0;i<pixels.length;i+=4) {
        if (pixels[i+3]===255 && (pixels[i]!<<16 | pixels[i+1]!<<8 | pixels[i+2]!) === color) count++;
      }
      counts[key] = count;
    }
    const x = Math.max(0,Math.floor(b.x)), y = Math.max(0,Math.floor(b.y));
    c.width = Math.min(innerWidth,Math.ceil(b.x+b.width))-x;
    c.height = Math.min(innerHeight,Math.ceil(b.y+b.height))-y;
    c.getContext('2d')!.drawImage(image,-x,-y);
    return { counts,x,y,width:c.width,height:c.height,data:c.toDataURL().split(',')[1]! };
  }, { bytes: screen.toString('base64'), b, probes: r.dialog ? {dialog:r.dialog} : r.menu ? {menu:r.menu} :
    { canvas:r.canvas, dock:r.dock, tool:r.tool, body:r.body, title:r.title, tag:r.tag, neutral:r.neutral, line:r.line, pen:r.pen } });
  const crop = Buffer.from(detail.data,'base64');
  expect(crop.length).toBeGreaterThan(0);
  writeFileSync(info.outputPath(id+'.png'),screen);
  writeFileSync(info.outputPath(id+'-detail.png'),crop);
  return { id, pixels: detail.counts, contrasts: contrasts(r), screen: sha(screen), detail: sha(crop), clip: [detail.x,detail.y,detail.width,detail.height], ...r };
}
