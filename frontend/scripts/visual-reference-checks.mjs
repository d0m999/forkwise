import assert from 'node:assert/strict'

// 在浏览器中测量实际渲染区域，不包含宿主的轮播按钮。
export function measure({ id, name, container, detail, witness, variant }) {
  const visible = e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const find = s => [...document.querySelectorAll(s)].find(visible)
  const root = find(container)
  const all = s => [...root.querySelectorAll(s)].filter(visible)
  const box = e => {
    const { x,y,width,height } = e.getBoundingClientRect()
    return { x,y,width,height }
  }
  function describe(e) {
    const c = getComputedStyle(e)
    return { class: e.getAttribute('class'), box: box(e), scroll: [e.scrollLeft,e.scrollTop],
      color: c.color, background: c.backgroundColor, font: c.fontFamily, size: c.fontSize, weight: c.fontWeight,
      lineHeight: c.lineHeight, padding: c.padding, gap: c.gap, border: c.border, radius: c.borderRadius, shadow: c.boxShadow }
  }
  const chain = []
  for (let e = root; e !== document.body; e = e.parentElement) {
    chain.unshift(':nth-child(' + (1 + [...e.parentElement.children].indexOf(e)) + ')')
  }
  const icons = all('[data-lucide]').map(e => {
    const { width,height } = box(e)
    const c = getComputedStyle(e)
    return { icon: e.dataset.lucide, width, height, stroke: c.stroke, weight: c.strokeWidth,
      valid: e.matches('svg.lucide') && !e.textContent.trim() && width > 0 && height > 0 &&
        c.stroke !== 'none' && parseFloat(c.strokeWidth) > 0 && [...e.children].some(g =>
          g instanceof SVGGeometryElement && visible(g) && g.getTotalLength() > 0) }
  })
  const focus = document.activeElement
  const result = {
    containerPath: 'body>' + chain.join('>'), viewport: [innerWidth,innerHeight], dpr: devicePixelRatio,
    scale: visualViewport.scale, locale: navigator.language, lang: root.closest('[lang]').lang,
    darkSystem: matchMedia('(prefers-color-scheme: dark)').matches, documentFocus: document.hasFocus(),
    focus: [focus.tagName,focus.className,focus.getAttribute('aria-label'),focus.matches(':focus-visible')],
    variant, selected: root.closest('[data-variant]')?.dataset.variant,
    active: root.closest('.viz-carousel')?.dataset.activeVariant,
    container: describe(root), detail: describe(find(detail)), witness: describe(find(witness)),
    // CDP 只统计当前节点近层字形。按直接包含可见文字的元素定位到实际使用的字体。
    textNodes: [...root.querySelectorAll('*')].flatMap((e,i) =>
      visible(e) && [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.nodeValue.trim()) ? [i] : []),
    icons, images: all('img').map(e => [e.naturalWidth,e.naturalHeight,box(e)]),
    text: root.innerText.trim().replace(/\s+/g,' ').slice(0,240),
    samples: all('.fc-root,.fc-scene,.fc-tags span,.fl-paper,.fl-main,.fl-main strong,.fl-tags span,.fw-nav .fw-rowLink,.fw-line,.fw-main,.fw-skin,.fw-board,.fw-reading,.qa-doc,article p,.cc-q,.cc-a,.fs-item[aria-current=true]').map(describe),
  }
  if (id === 'R11') {
    result.settings = {
      order: all('.fw-nav [data-page]').map(e => e.dataset.page),
      selected: find('select[data-pages]')?.value ?? find('.fw-nav [aria-current=page]')?.dataset.page,
      theme: document.querySelector('#fw-preferences').dataset.skin,
      title: find('.fw-main')?.innerText.split('\n')[0],
      previews: all('[data-st-mode]').map(e => e.dataset.stMode),
    }
  }
  if (id === 'R01') result.search = all('.fb-search svg.lucide-search').length
  if (id === 'R04') {
    result.marquee = { frame: box(find('.fw-box')), cards: all('.fw-note').map(box), line: box(find('.fw-line line')),
      handles: all('.fw-handles circle').length, stroke: getComputedStyle(find('.fw-line line')).strokeWidth,
      selected: find('.fw-total').innerText }
  }
  if (id === 'R09') {
    result.triggers = all('.fx-end-open').map(e => e.dataset.side)
    result.ends = ['start','end'].map(side => all('[data-key=' + side + ']').length)
    result.marks = all('.fx-end-sample').map(e => {
      const after = getComputedStyle(e,'::after')
      return { side: e.closest('[data-side]').dataset.side, shape: e.parentElement.dataset.option,
        selected: e.parentElement.getAttribute('aria-pressed'), flip: getComputedStyle(e).transform,
        line: getComputedStyle(e,'::before').width, tip: after.width, border: after.borderTopWidth,
        clip: after.clipPath, radius: after.borderRadius, transform: after.transform }
    })
  }
  if (id === 'R16') {
    result.picker = {
      expanded: find('[data-a=note]').ariaExpanded,
      label: find('.fs-legend').innerText,
      titles: all('.fs-option strong').map(e => e.innerText),
      query: find('.fs-query input').value,
    }
  }
  if (id === 'R17') {
    result.rows = all('.fs-nav .fs-item').length
    result.current = all('.fs-nav .fs-item[aria-current=true]').map(e => e.innerText)
    result.rails = all('.fs-nav .fs-rail path').map(e => e.getTotalLength())
  }
  if (id === 'R18') result.list = [all('.fc-row').length,all('.fc-edge').length]
  if (id === 'R22') result.picks = all('[data-a=pick]').map(e => [e.dataset.id,e.getAttribute('aria-label')])
  return result
}

export function verify(id, name, s) {
  if (id === 'R01') assert.equal(s.search, 1, 'R01 顶栏 .fb-search 缺少 search 图标')
  if (id === 'R09') {
    assert.deepEqual(s.triggers, ['start','end'], 'R09 端点平铺，起点/终点选项 ' + s.ends.join('/'))
    assert.deepEqual(s.ends, [name === 'start' ? 5 : 0, name === 'end' ? 5 : 0])
    const items = s.marks.filter(m => m.selected !== null)
    assert.deepEqual(s.marks.filter(m => m.selected === null).map(m => m.shape), ['none','arrow'])
    if (items.length) {
      assert.deepEqual(items.map(m => m.shape), ['none','arrow','triangle','dot','diamond'])
      assert.deepEqual(items.filter(m => m.selected === 'true').map(m => m.shape), [name === 'start' ? 'none' : 'arrow'])
    }
    for (const m of s.marks) {
      assert.equal(m.flip, m.side === 'start' ? 'matrix(-1, 0, 0, 1, 0, 0)' : 'none')
      assert(parseFloat(m.line) > 0)
      if (m.shape === 'arrow') assert.equal(m.border, '2px')
      if (m.shape === 'triangle') assert.match(m.clip, /^polygon/)
      if (m.shape === 'dot') assert.equal(m.radius, '50%')
      if (m.shape === 'diamond') assert.match(m.transform, /^matrix\(0.707/)
    }
  }
  if (id === 'R17') {
    assert.equal(s.rails.length, 0, 'R17 导航 .fs-rail path 出现行间连线 ' + s.rails.length)
    assert.equal(s.rows, 5)
    assert.deepEqual(s.current, [name === 'plain' ? '单位固定成本' : '产能利用率'])
    assert.equal(s.samples.find(e => e.class?.includes('fs-item')).background,'rgb(255, 235, 216)')
    assert.equal(s.icons.filter(e => e.icon === 'file-text').length, 5)
  }
  assert.equal(s.selected, s.variant)
  assert.equal(s.active, s.variant)
  assert.deepEqual(s.icons.filter(e => !e.valid), [])
  // 仅核对原稿控制区域内的预期可见槽位。整体移除、隐藏、文字替代也必须失败。
  const expected = {
    R01:20, R02:0, R03:{normal:21, card:23, color:23, line:21, end:21, focus:1}, R04:0,
    R05:{fold:27, expand:28, return:27}, R06:29, R07:12, R08:{center:30, return:16}, R09:28,
    R10:{results:3, locate:6, code:6, empty:3, clear:6},
    R11:{appearance:55, keys:33, writing:39, canvas:37, styles:43, pen:40, highlighter:40, shape:40,
      backup:44, privacy:41, search:35, reset:57, logo:31, prefs:29, narrow:33},
    R12:9, R13:3, R14:{'side-closed':4, side:9, 'wide-closed':3, wide:8, settings:10},
    R15:{writing:11, canvas:28}, R16:23, R17:10, R18:{connected:19, edges:23, search:9, all:20},
    R19:{closed:17, float:24, return:17}, R20:19, R21:29, R22:{mention:26, draft:21, merged:27, names:27},
    R24:{settings:15, entry:5, reopen:15},
    R25:{daily:19, 'daily-scope':14, 'daily-home':19, 'daily-pick-dec11':15, 'daily-match':15,
      'daily-make-copy':14, 'daily-copy':8, 'daily-study-0':9, 'daily-take':5, 'daily-confirm-take':4,
      first:16, 'first-start':13, 'first-save-key':17, 'first-wrong-key':18, 'first-correct-key':18,
      'first-finish-key':16, blank:15, 'blank-files':17, 'blank-pick-external':14, 'blank-match':15,
      'blank-make-copy':14, 'blank-copy':9, 'blank-compare':4, 'blank-switch':4, full:20, 'full-start':12},
  }[id]
  assert.equal(s.icons.length, typeof expected === 'number' ? expected : expected[name], id + '-' + name + ' Lucide 槽位')
  const imageCount = {
    R02:0, R03:name === 'focus' ? 0 : 1, R04:0, R07:0, R08:name === 'center' ? 2 : 1,
    R09:2, R10:0, R12:0, R14:name.startsWith('side') ? 1 : 0, R24:0, R25:0,
  }
  assert.equal(s.images.length, imageCount[id] ?? 1, id + '-' + name + ' 图片数')
  for (const [w,h,b] of s.images) assert(w && h && b.width && b.height, id + ' 图片为空')
  for (const {box:b} of [s.container,s.detail]) {
    assert(b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 &&
      b.x + b.width <= s.viewport[0] && b.y + b.height <= s.viewport[1], id + ' 裁切 ' + JSON.stringify(b))
  }
  assert.equal(s.scale, 1)
  assert.equal(s.dpr, 1)
  assert(s.documentFocus)
  if (id === 'R04') {
    const { frame, cards, line, handles, stroke, selected } = s.marquee
    assert.equal(cards.length, 2)
    for (const b of cards) assert(b.x >= frame.x && b.y >= frame.y &&
      b.x + b.width <= frame.x + frame.width && b.y + b.height <= frame.y + frame.height)
    assert(line.x > frame.x && line.x < frame.x + frame.width && line.y < frame.y &&
      line.y + line.height > frame.y + frame.height)
    assert.deepEqual([handles,stroke,selected], [0,'2px','2 张卡片'])
  }
  if (id === 'R06') {
    assert.equal(s.samples.find(e => e.class.includes('fc-scene')).background,
      { apricot:'rgb(248, 245, 239)', slate:'rgb(238, 243, 249)', pine:'rgb(237, 244, 240)' }[name])
  }
  if (id === 'R07') {
    assert.equal(s.samples[0].background, { apricot:'rgb(21, 20, 22)', mist:'rgb(16, 20, 29)', pine:'rgb(16, 22, 23)' }[name])
    assert.equal(s.samples[2].color, 'rgb(255, 211, 173)')
    assert.equal(s.samples[2].background, 'rgb(73, 52, 41)')
    assert.equal(s.samples[3].background, 'rgb(87, 62, 45)')
    assert(s.samples.some(e => e.color === 'rgb(212, 217, 223)'))
  }
  if (id === 'R11') {
    const pages = ['appearance','keys','writing','canvas','styles','backup','privacy']
    if (pages.includes(name)) {
      assert.deepEqual(s.settings.order, pages)
      assert.equal(s.settings.selected, name)
    }
    if (['styles','pen','highlighter','shape'].includes(name)) assert.deepEqual(s.settings.previews,['saved','recent'])
  }
  if (id === 'R12') {
    const p = s.samples[0]
    assert.deepEqual([p.size,p.lineHeight], name === 'zh' ? ['16px','28px'] : ['18px','36px'])
    if (name !== 'zh') assert.match(p.font, /^"PingFang SC"/)
    assert.equal(p.box.width, ['zh','standard'].includes(name) ? 454.46875 : 598)
  }
  if (id === 'R16') {
    assert.equal(s.picker.expanded, 'true')
    assert.equal(s.focus[0], 'INPUT')
    assert.equal(s.focus[2], '搜索标题或正文')
    if (name === 'recent') {
      assert.equal(s.picker.query, '')
      assert.equal(s.picker.label, '最近使用')
      assert.deepEqual(s.picker.titles, ['毛利率能回升吗？', '单位固定成本', '产能利用率'])
    } else {
      assert.deepEqual(s.picker.titles, name === 'empty' ? [] : ['单位固定成本'])
    }
  }
  if (id === 'R18') assert.deepEqual(s.list, {connected:[12,0], edges:[12,3], search:[1,0], all:[16,0]}[name])
  if (id === 'R22' && name !== 'draft') {
    assert.match(s.picks[0][1], /正在读/)
    if (name === 'merged') assert.match(s.picks[0][1], /已选中/)
    else assert.match(s.picks[1][1], /画布选中/)
    if (name === 'names') {
      assert.notEqual(s.picks[0][0],s.picks[1][0])
      for (const [,label] of s.picks.slice(0,2)) assert.match(label, /^产品平均售价/)
    }
  }
  if (id === 'R25') {
    const result = name.replace(/^(daily|first|full|blank)-/, '')
    const expected = {
      daily: '上次成功备份', scope: '备份范围', home: '上次成功备份', 'pick-dec11':'选择对应的恢复密钥',
      match:'备份校验通过', 'make-copy':'先核对，再决定', copy:'恢复副本 · 只读', 'study-0':'取回为新研究',
      take:'新研究名称', 'confirm-take':'已取回为新研究', first:'首次备份需要', start:name === 'full-start' ? '加密备份未保存' : '先保存，再核对',
      'save-key':'已模拟另存', 'wrong-key':'这份文件不匹配', 'correct-key':'密钥匹配', 'finish-key':'加密备份已保存',
      blank:'在新电脑上恢复', files:'选择备份文件', 'pick-external':'选择对应的恢复密钥', compare:'确认启用',
      switch:'已切换工作台', full:'本机剩余空间不足',
    }[result]
    assert(expected && s.text.includes(expected), name + ' 预期 ' + expected + '，实际 ' + s.text)
  }
}
