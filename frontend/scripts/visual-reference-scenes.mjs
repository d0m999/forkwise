// 逐稿从原有控件进入。每次 capture 同时指定可验证的状态、应用边界和关键局部。
export async function sample(id, { click, fill, key, select, resize, capture, reject }) {
  const next = '.viz-carousel-next'
  const previous = '.viz-carousel-previous'
  switch (id) {
    case 'R01':
      await capture('float', '.fb-float', '.fb-head', '.fb-tools [aria-label=视频]', '分组悬浮')
      await capture('tools', '.fb-float', '.fb-tools', '.fb-search', '分组悬浮')
      await reject('missing', /R01.*fb-search.*search/)
      break
    case 'R02':
      await capture('dots', '.fc-dots', '.fc-map', '.fc-root', '点阵与曲线')
      break
    case 'R03':
      await click('.fd-exit')
      await capture('normal', '.fd-board', '.fd-dock', '.fd-quick')
      await click('.fd-note[aria-label="工厂成本"]')
      await capture('card', '.fd-board', '.fd-node-tools', '[data-do=rename]')
      await click('[data-do=tint]')
      await capture('color', '.fd-board', '.fd-tint', '.fd-tint button')
      await key('Escape')
      await click('.fd-links path[data-id=l1]')
      await capture('line', '.fd-board', '.fd-styles', '.fd-ends [data-side=end]')
      await click('.fd-ends [data-side=end]')
      await capture('end', '.fd-board', '.fd-picker', '.fd-picker button')
      await key('Escape')
      await key('Meta+.')
      await capture('focus', '.fd-board.fd-focus', '.fd-exit', '.fd-exit')
      break
    case 'R04':
      // 原稿只提供关闭「完整框选」后的 A/B，边界穿越并不是选中。
      await click('[data-rule=whole]')
      await capture('whole', '#forkwise-marquee-demo', '.fw-scene', '[data-rule=whole][aria-pressed=true]')
      break
    case 'R05':
      // 此稿的收展对象为画笔，选线的完整面板见 R03。
      await capture('fold', '.fs-product', '.fs-float', '.fs-reveal', '收成一行')
      await click('.fs-reveal')
      await capture('expand', '.fs-product', '.fs-palette', '[data-a=fold]', '收成一行')
      await click('[data-a=fold]')
      await capture('return', '.fs-product', '.fs-float', '.fs-reveal', '收成一行')
      break
    case 'R06':
      for (const [skin, title] of [['apricot','杏橙暖白'], ['slate','雾蓝灰'], ['pine','松绿深墨']]) {
        if (skin !== 'apricot') await click(next)
        await capture(skin, '.mood-' + skin, '.fc-root', '.cc-panel', title)
      }
      break
    case 'R07':
      for (const skin of ['apricot','mist','pine']) {
        await click('button[data-palette=' + skin + ']')
        await capture(skin, '.fl-panel[data-light=dark]', '.fl-paper', 'button[data-palette=' + skin + '][aria-pressed=true]', '暗底彩字')
      }
      break
    case 'R08':
      await capture('center', '.sp-overlay', '.sp-panel', '.sp-scrim', '居中窗口')
      await click('.sp-close')
      await capture('return', '.sp-overlay', '.sp-hud', '.sp-brand', '居中窗口')
      break
    case 'R09':
      await click(next)
      await capture('closed', '.sp-app', '.fx-ends', '.fx-end-set', '按需展开')
      for (const side of ['start','end']) {
        await click('.fx-end-open[data-side=' + side + ']')
        await capture(side, '.sp-app', '#fw-picker-' + side, '#fw-picker-' + side + ' button', '按需展开')
        await key('Escape')
      }
      await click(previous)
      await reject('flat', /R09.*平铺.*5.*5/)
      break
    case 'R10':
      await fill('.fs-find input','字号')
      await capture('results', '.fs-panel', 'aside', '.fs-matches button')
      await key('ArrowDown')
      await key('Enter')
      await capture('locate', '.fs-panel', '.fs-found', '.fs-found[data-name=正文字号] :focus')
      await fill('.fs-find input','字号')
      await click('.fs-matches button:last-child')
      await capture('code', '.fs-panel', '.fs-found', '.fs-found[data-name=代码字号] :focus')
      await fill('.fs-find input','无此项')
      await capture('empty', '.fs-panel', 'aside', '.fs-count')
      await key('Escape')
      await capture('clear', '.fs-panel', 'aside', 'nav button')
      break
    case 'R11':
      for (const page of ['appearance','keys','writing','canvas','styles','backup','privacy']) {
        await click('.fw-nav [data-page=' + page + ']')
        await capture(page, '.fw-stage', '.fw-window', '.fw-nav [data-page=' + page + '][aria-current=page]')
        if (page === 'styles') {
          for (const tool of ['pen','highlighter','shape']) {
            await click('[data-st-tool=' + tool + ']')
            await capture(tool, '.fw-stage', '.fw-window', '[data-st-tool=' + tool + '][aria-pressed=true]')
          }
        }
      }
      await fill('[data-query]','字号')
      await capture('search', '.fw-stage', '.fw-side', '.fw-nav.searching button')
      await click('[data-do=clear]')
      await click('.fw-nav [data-page=appearance]')
      await click('[aria-label=工具提示]')
      await click('[data-do=reset]')
      await capture('reset', '.fw-stage', '.fw-dialog', '.fw-actions')
      await click('[data-do=cancel]')
      await click('[aria-label=关闭设置]')
      await click('.fw-logo')
      await capture('logo', '.fw-stage', '.fw-menu', '[data-do=menu-prefs]')
      await click('[data-do=menu-prefs]')
      await capture('prefs', '.fw-stage', '.fw-menu', '.fw-menu.expand')
      await key('Escape')
      await key('Escape')
      await click('.fw-logo')
      await click('[data-do=to-appearance]')
      await resize(390,844)
      await capture('narrow', '.fw-stage', '.fw-window', 'select[data-pages]')
      break
    case 'R12':
      await capture('zh', '.fw-paper', '.fw-example', '.fw-paper[lang=zh-CN]')
      await select('#fw-font','ping')
      await fill('#fw-scale','18')
      await click('[data-key=leading] [value="2"]')
      await capture('standard', '.fw-paper', '.fw-example', '[data-key=width] [value=normal][aria-pressed=true]')
      await click('[data-key=width] [value=full]')
      await capture('full', '.fw-paper', '.fw-example', '[data-key=width] [value=full][aria-pressed=true]')
      await click('.fw-brand')
      await click('[aria-controls=fw-langs]')
      await click('#fw-langs [value=en]')
      await capture('en', '.fw-paper', '.fw-settings', '.fw-paper[lang=en]')
      break
    case 'R13':
      await capture('clean', '.wn-frame', '.wn-sheet', '.wn-tags', '清爽文档')
      break
    case 'R14':
      for (const mode of ['side','wide']) {
        if (mode === 'wide') await click('.qa-grow')
        await click('.qa-aa')
        await capture(mode + '-closed', '.qa-app', '.qa-board', '.qa-doc')
        await click('.qa-aa')
        await capture(mode, '.qa-app', '.qa-panel', '.qa-foot')
      }
      await click('.qa-foot button')
      await capture('settings', '.qa-app', '.qa-modal', '.qa-modal-head')
      break
    case 'R15':
      await capture('writing', '.fs-product', '.fs-choice', '.fs-paper', '并列切换')
      await click('[data-a=map]')
      await capture('canvas', '.fs-product', '.fs-choice', '.fs-page', '并列切换')
      break
    case 'R16':
      // 首帧菜单虽已展开，输入框要从写字板重新进入才会获得焦点。
      await click('[data-a=note][aria-expanded=true]')
      await click('[data-a=note][aria-expanded=false]')
      await capture('recent', '.fs-product', '.fs-choose', '.fs-query input:focus')
      await fill('.fs-query input','单位固定成本')
      await capture('search', '.fs-product', '.fs-choose', '.fs-option')
      await fill('.fs-query input','合格晶圆数量')
      await capture('body', '.fs-product', '.fs-choose', '.fs-option mark')
      await fill('.fs-query input','无此卡片')
      await capture('empty', '.fs-product', '.fs-choose', '.fs-blank')
      break
    case 'R17':
      await click(next)
      await capture('plain', '.fs-product', '.fs-nav', '.fs-item[aria-current=true]', '纯列表')
      await click('.fs-item[aria-label=产能利用率]')
      await capture('switch', '.fs-product', '.fs-nav', '.fs-item[aria-label=产能利用率][aria-current=true]', '纯列表')
      await click(previous)
      await reject('links', /R17.*导航.*fs-rail.*行间/)
      break
    case 'R18':
      await capture('connected', '.fc-shell', '.fc-nav', '.fc-origin')
      await click('[data-a=edges][data-many=true]')
      await capture('edges', '.fc-shell', '.fc-detail', '.fc-edge')
      await key('Escape')
      await click('[data-a=find]')
      await fill('#fc-search','开工率变化')
      await capture('search', '.fc-shell', '.fc-nav', '.fc-row')
      await click('[aria-label=返回全部卡片]')
      await capture('all', '.fc-shell', '.fc-nav', '.fc-row')
      break
    case 'R19':
      await capture('closed', '.fw-three', '.fw-board', '[data-a=nav]', '临时浮出')
      await click('[data-a=nav]')
      await capture('float', '.fw-three', 'nav', '[data-a=visit]', '临时浮出')
      await click('[data-a=visit][aria-label=产能利用率]')
      await capture('return', '.fw-three', '.fw-board', '[data-a=nav][aria-expanded=false]', '临时浮出')
      break
    case 'R20':
      await capture('current', '.fw-three', '.fw-board', '[data-a=forward]:disabled', '后退与前进')
      for (const action of ['back','forward']) {
        await click('[data-a=' + action + ']')
        await capture(action, '.fw-three', '.fw-board', '.fw-history', '后退与前进')
      }
      break
    case 'R21':
      await capture('light', '.cc-plain', '.cc-panel', '.cc-sources', '轻量对话')
      break
    case 'R22':
      await click('[data-a=mention]')
      await capture('mention', '.fw-three', '.fw-picks', '[data-a=pick][data-now=true]', '从 @ 选择')
      await click('[data-a=pick][data-now=true]')
      await capture('draft', '.fw-three', '.fw-draft', '.fw-editor', '从 @ 选择')
      await click('[data-a=card][data-id=b]')
      await click('[data-a=mention]')
      await capture('merged', '.fw-three', '.fw-picks', '[data-a=pick][data-now=true]', '从 @ 选择')
      await key('Escape')
      await click('[data-a=card][data-id=d]')
      await click('[data-a=nav]')
      await click('[data-a=add]')
      await fill('[data-field=title]','产品平均售价')
      await click('[data-a=mention]')
      await capture('names', '.fw-three', '.fw-picks', '[data-a=pick][data-now=true]', '从 @ 选择')
      break
    case 'R24':
      await capture('settings', '.fwb-frame', '.fwb-window', '[data-action=nav-home][aria-current=page]', '综合设置专页')
      await click('[data-action=close]')
      await capture('entry', '.fwb-frame', '.fwb-window', '[data-action=open]', '综合设置专页')
      await click('[data-action=open]')
      await capture('reopen', '.fwb-frame', '.fwb-window', '[data-action=nav-home][aria-current=page]', '综合设置专页')
      break
    case 'R25': {
      // 仅驱动静态样稿的示例按钮，不连接服务、读写文件或运行真实恢复。
      for (const [scene, steps] of Object.entries({
        daily: ['scope','home','pick-dec11','match','make-copy','copy','study-0','take','confirm-take'],
        first: ['start','save-key','wrong-key','correct-key','finish-key'],
        blank: ['files','pick-external','match','make-copy','copy','compare','switch'],
        full: ['start'],
      })) {
        await select('[data-scene]', scene)
        await capture(scene, '.fwb-frame', '.fwb-main', '.fwb-hero')
        for (const step of steps) {
          await click('[data-action=' + step + ']')
          await capture(scene + '-' + step, '.fwb-frame', '.fwb-frame', '[data-action]')
        }
      }
      break
    }
    default: throw Error('未登记选稿 ' + id)
  }
}
