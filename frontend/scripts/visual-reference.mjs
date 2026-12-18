// node scripts/visual-reference.mjs <私有索引> <原稿目录> <visualize/assets> <lucide.js> <新输出目录>
// 仅离线运行。lucide@1.17.0 的 dist/umd/lucide.js 来自原预览宿主指定的包。
// npm dist.integrity: sha512-icbHK+hG15rWoacjNi3aw+UXHRmZ9Ee1fJ6ZSu7lbC4GOig7evVEXYCfK77FvjQHusPgi0D/QN7zTO+5wZ8PwQ==
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { platform, release, arch } from 'node:os'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { sample } from './visual-reference-scenes.mjs'
import { measure, verify } from './visual-reference-checks.mjs'

process.umask(0o077)
const [index, directory, assets, library, output] = process.argv.slice(2)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function read(path, expected) {
  assert(lstatSync(path).isFile(), `只支持普通文件 ${path}`)
  const bytes = readFileSync(path)
  if (expected) assert.equal(sha(bytes), expected, `文件身份变化 ${path}`)
  return bytes.toString('utf8')
}
const { references } = JSON.parse(read(index))
assert.equal(references.length, 25)
for (const [i, ref] of references.entries()) {
  assert.equal(ref.id, 'R' + String(i + 1).padStart(2, '0'))
  assert.match(ref.sha256, /^[0-9a-f]{64}$/)
  assert.equal(basename(ref.file), ref.file)
  for (const field of ['file','adopt','exclude','decisions','coverage']) assert(ref[field].trim())
  read(join(directory, ref.file), ref.sha256)
}
// 锁定私有选稿表中的 R 编号、文件和完整 SHA 的对应关系，不把本机清单发布到仓库。
const sources = references.map(({ id, file, sha256 }) => [id,file,sha256])
assert.equal(sha(JSON.stringify(sources)), '17e332131af0c09f75dd73016fffa9bbc7efbda1f2287d103376171d4a3aaee0')
const css = read(join(assets, 'visualize.css'), '621ba4b76ed1087e152754bbd0f3a28857d3f5e585910503d0e36e7bf138c2e7')
const host = read(join(assets, 'visualize.html'), 'e6fba246ba5fceb4f50809a473c4965c96f99d4bba9e78af0db0591b640928d9')
const lucide = read(library, 'fde878a4f7aebe548b071eaaf343d898f66d275e93970abe95d8ca5fda290b51')
assert(host.includes('https://unpkg.com/lucide@1.17.0/dist/umd/lucide.js'))
// 原宿主的分页与轮播脚本原样执行。省去联网 tooltip 定位器，截取不悬停状态。
const widgets = host.slice(host.indexOf('<script id="codex-visualization-tabs">'),
  host.indexOf('<script id="codex-visualization-lucide"'))
assert(widgets.includes('codex-visualization-carousel'))
const options = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN',
  colorScheme: 'light', reducedMotion: 'reduce', offline: true, serviceWorkers: 'block' }
mkdirSync(output)
// 保持相同窗口和比例，避免局部重绘对中文字形抗锯齿产生不同舍入。
const launch = { args: ['--disable-partial-raster'] }
const browser = await chromium.launch(launch)
const report = {
  command: process.argv, started: new Date(), system: [platform(), release(), arch()], node: process.version,
  browser: browser.version(), launch, options, resources: { css: sha(css), host: sha(host), lucide: sha(lucide), version: '1.17.0' },
  scripts: Object.fromEntries(['visual-reference','visual-reference-scenes','visual-reference-checks'].map(name =>
    [name, sha(read(new URL(name + '.mjs', import.meta.url)))])),
  references, direct: {}, scenes: {}, rejected: {}, failures: {},
}
const save = (name, data) => writeFileSync(join(output, name), data, { flag: 'wx' })
const viewportShot = { animations: 'disabled', caret: 'hide', scale: 'css' }

// 只取一次整屏。局部向外取整覆盖所有边缘像素，避免二次截图导致重绘差异。
async function crop(page, screen, { x, y, width, height }) {
  const left = Math.floor(x)
  const top = Math.floor(y)
  const clip = { left, top, width: Math.ceil(x + width) - left, height: Math.ceil(y + height) - top }
  const data = await page.evaluate(async ({ image, clip }) => {
    const raw = Uint8Array.from(atob(image), c => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([raw], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = clip.width
    canvas.height = clip.height
    canvas.getContext('2d').drawImage(bitmap, -clip.left, -clip.top)
    bitmap.close()
    return canvas.toDataURL().split(',')[1]
  }, { image: screen.toString('base64'), clip })
  return { clip, bytes: Buffer.from(data, 'base64') }
}

async function render(ref, round) {
  const { id, file, sha256 } = ref
  const path = join(directory, file)
  const html = read(path, sha256)
  const page = await browser.newPage(options)
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('requestfailed', r => errors.push(r.failure().errorText))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0,160)) })
  try {
    if (round === 1) {
      await page.goto(pathToFileURL(path).href)
      report.direct[id] = await page.evaluate(() => {
        const slots = [...document.querySelectorAll('[data-lucide]')].filter(e =>
          e.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
        return { slots: slots.length, svg: slots.filter(e => e.matches('svg.lucide')).length,
          zeroArea: slots.filter(e => !e.getBoundingClientRect().width || !e.getBoundingClientRect().height).length }
      })
      report.direct[id].errors = errors.splice(0)
      if (id === 'R23') {
        assert.match(ref.exclude, /Q46/)
        report.direct[id].status = 'EXCLUDED'
        return
      }
      await page.goto('about:blank')
    }
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style>
      <body><script>${lucide}</script>${html}${widgets}<script>lucide.createIcons({attrs:{width:16,height:16}})</script>`)
    const steps = []
    const locate = selector => page.locator(selector + ':visible').first()
    async function settle() {
      await page.mouse.move(0, 0)
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(Array.from(document.images, image => image.decode()))
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))
        await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished))
      })
      assert.deepEqual(errors, [], id)
    }
    await sample(id, {
      async click(s) { steps.push(['click',s]); await locate(s).click() },
      async key(k) { steps.push(['key',k]); await page.keyboard.press(k) },
      async fill(s,v) { steps.push(['fill',s,v]); await locate(s).fill(v) },
      async select(s,v) { steps.push(['select',s,v]); await locate(s).selectOption(v) },
      async resize(width,height) { steps.push(['resize',width,height]); await page.setViewportSize({ width, height }) },
      async capture(name, container, detail, witness, variant) {
        const key = id + '-' + name
        await locate(witness).waitFor()
        await settle()
        const state = await page.evaluate(measure, { id, name, container, detail, witness, variant })
        const { root } = await cdp.send('DOM.getDocument')
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: state.containerPath })
        const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId, selector: '*' })
        const fonts = await Promise.all(state.textNodes.map(i =>
          cdp.send('CSS.getPlatformFontsForNode', { nodeId: nodeIds[i] })))
        state.fonts = [...new Set(fonts.flatMap(row => row.fonts.filter(f => f.glyphCount).map(f => f.postScriptName)))].sort()
        const { cssVisualViewport } = await cdp.send('Page.getLayoutMetrics')
        state.zoom = cssVisualViewport.zoom
        assert(state.fonts.some(f => /PingFang/.test(f)), key + ' 中文字形')
        assert.equal(state.zoom, 1)
        verify(id, name, state)
        const hashes = {}
        const screen = await page.screenshot(viewportShot)
        const part = await crop(page, screen, state.detail.box)
        state.clip = part.clip
        for (const [suffix,bytes] of [['screen',screen],['detail',part.bytes]]) {
          const image = key + '-' + suffix + '.png'
          hashes[image] = sha(bytes)
          if (round === 1) save(image, bytes)
          else if (hashes[image] !== report.scenes[key].hashes[image]) save('repeat-' + image, bytes)
        }
        assert.deepEqual(errors, [], key)
        if (round === 1) {
          report.scenes[key] = { name, container, detail, witness, variant, steps: [...steps], state, hashes }
        } else {
          const first = report.scenes[key]
          first.repeat = { hashes, stateSHA256: sha(JSON.stringify(state)) }
          assert.deepEqual(state, first.state, key + ' 重绘测量变化')
          assert.deepEqual(hashes, first.hashes, key + ' 重绘截图变化')
        }
      },
      async reject(name, reason) {
        if (name === 'missing') {
          steps.push(['remove','.fb-search svg.lucide'])
          await locate('.fb-search svg.lucide').evaluate(e => e.remove())
        }
        await settle()
        const { container, detail, witness, variant } = report.scenes[{ R01:'R01-float', R09:'R09-closed', R17:'R17-plain' }[id]]
        const state = await page.evaluate(measure, { id, name, container, detail, witness, variant })
        let error
        try { verify(id, name, state) } catch (e) { error = e.message }
        assert.match(error, reason)
        if (round === 1) {
          const image = id + '-' + name + '-rejected.png'
          const bytes = await page.screenshot(viewportShot)
          save(image, bytes)
          report.rejected[id] = { name, steps, error, state, image, sha256: sha(bytes) }
        }
      },
    })
    await settle()
  } finally {
    await page.close()
    read(path, sha256)
  }
}

try {
  for (const ref of references) {
    try {
      await render(ref, 1)
      if (ref.id !== 'R23') await render(ref, 2)
      console.log(ref.id, ref.id === 'R23' ? 'EXCLUDED' : 'REPEATED')
    } catch (e) {
      report.failures[ref.id] = e.stack
      console.error(ref.id, e.message.slice(0,400))
    }
  }
  assert.deepEqual(Object.keys(report.failures), [])
  assert.equal(Object.values(report.direct).filter(r => r.slots > 0 && !r.svg).length, 23)
  assert.equal(Object.keys(report.scenes).length, 106)
  assert.equal(Object.values(report.scenes).filter(s => s.repeat).length, 106)
  assert.equal(new Set(Object.keys(report.scenes).filter(k => report.scenes[k].variant).map(k => k.slice(0,3))).size, 15)
  assert.deepEqual(Object.keys(report.rejected), ['R01','R09','R17'])
  report.status = 'REPEATED'
} finally {
  await browser.close()
  report.closed = !browser.isConnected()
  report.finished = new Date()
  save('report.json', JSON.stringify(report, null, 2))
}
