"""为已跑完的三组生成离线对照页。图片按相对路径读取，保留原像素。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import json, os, stat, sys
os.umask(0o077)
p=Path(sys.argv[1]).absolute()
assert p.parent==Path(__file__).resolve().parents[2]/'backend/artifacts' and p.name.startswith('fw-layout-') and stat.S_ISDIR(p.lstat().st_mode)
def read(f):
    assert stat.S_ISREG(f.lstat().st_mode)
    return [json.loads(x) for x in f.read_text().splitlines()]
groups=['A','B','C','B0']
rows={}
for g in groups:
    for row in read(p/(g+'-geom')/'geometry.jsonl'):
        name=row['key']
        if '-en-' not in name:continue
        f=p/(g+'-geom')/(name+'.png')
        if not stat.S_ISREG(f.lstat().st_mode):raise RuntimeError(f)
        rows.setdefault(name,{})[g]=[str(f.relative_to(p)),row['hint']['hits'],row['failures']]
    sub=p/(g+('-inspect' if g=='B0' else '-limits'))
    for x in read(sub/'extra.jsonl'):
        key='extra-'+str(x['touch']).lower()
        rows.setdefault(key,{})[g]=[str((sub/(key+'.png')).relative_to(p)),x['added']['hits'],[]]
    for x in read(sub/'reach.jsonl'):
        key='scrolled-'+str(x['touch']).lower()
        rows.setdefault(key,{})[g]=[str((sub/(key+'.png')).relative_to(p)),None,[]]
for k,items in rows.items():
    assert list(items)==groups,(k,items.keys())
    for v in items.values():assert stat.S_ISREG((p/v[0]).lstat().st_mode)
html="""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>见岔 · 工作台空间分配实验</title>
<style>
*{box-sizing:border-box}body{max-width:1900px;margin:auto;padding:32px 3vw 56px;background:#f6f5f0;color:#202f2d;font:15px/1.6 system-ui,sans-serif}h1{margin:8px 0;font-size:clamp(24px,3vw,40px);letter-spacing:-.04em}
small{letter-spacing:.08em;color:#4e6861}p{max-width:1000px;margin:8px 0 22px}button,select{font:inherit;color:inherit;padding:7px 12px;border:1px solid #b8c3be;border-radius:8px;background:white;cursor:pointer;max-width:100%}
button:hover{background:#ecf2ed}nav{display:flex;flex-wrap:wrap;gap:8px;align-items:center}label{margin-left:6px}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(410px,100%),1fr));gap:16px}
section{border-radius:14px;background:#fff;padding:12px;box-shadow:0 1px 5px #18372a17;min-width:0}section b{display:block;margin-bottom:4px}img{display:block;width:100%;height:auto;border-radius:6px;border:1px solid #eee}a{cursor:zoom-in}footer{margin-top:24px;color:#53665e}em{font-style:normal;color:#ab432d}span{font-size:13px;display:block;margin-bottom:10px;color:#55685f}h2{font-size:18px;margin:24px 0 4px}
</style>
<small>见岔（Forkwise） · 前端架构验证 · 2026-12-21</small>
<h1>工作台可用空间对照</h1>
<p>从同一份工作区构建。切换实际画布尺寸和输入方式，点击图片查看原始整屏。画布右边是 Codex 侧栏，尺寸以左侧画布为准。截图使用合成研究，短编号会不同。</p>
<nav><select aria-label="场景" id="scenario"></select><button id="edge">最窄触屏</button><button id="boundary">700 像素</button><button id="scroll">滚动之后</button><button id="add">多一个按钮</button><label><input id="ablate" type="checkbox"> 同看 B0</label></nav>
<h2 id="where"></h2><p id="note"></p><article id="pictures"></article>
<footer>本机 Chromium 无头浏览器 · 英文界面可切换 48 个布局场景，另含 4 个滚动与压力场景。触屏使用浏览器模拟。命中数仅指建卡按钮九点检查，文字、焦点、数据保存及扩展限制见技术记录。</footer>
<script>
const data=__ROWS__, by=id=>document.getElementById(id);
const titles={A:'A　现有工作区',B:'B　分区布局',C:'C　分区 + Radix / Floating UI',B0:'B0　分区，撤去额外排版调整'};
function title(k){
 if(k.startsWith('extra')||k.startsWith('scrolled'))return (k.endsWith('true')?'触屏':'鼠标')+' · '+(k.startsWith('extra')?'增加一个测试按钮':'滚动后的可达性');
 const [input,lang,size,expand]=k.split('-');return (input==='touch'?'触屏':'鼠标')+' · '+size.replace('x',' × ')+' · 样式'+(expand==='open'?'展开':'收起');
}
const select=by('scenario');for(const k in data)select.add(new Option(title(k),k));
const parts={cta:'建卡入口',style:'样式面板',nav:'固定导航',quick:'快捷栏',dock:'创作栏',snap:'吸附按钮',zoom:'缩放控件',divider:'分隔条',tip:'吸附提示',title:'标题',desc:'说明'};
const reasons={unpinned:'导航未固定',icon:'图标尺寸不符',hits:'建卡入口未全部命中',scroll:'页面出现滚动条',
 'tip-pointer':'提示拦截指针','style-input':'样式面板操作失败','focus-tip':'聚焦未显示提示',state:'布局状态不符',row:'导航行焦点或可见性异常',
 'tip-after-tab':'移焦后提示仍可见',hover:'悬停未显示提示','hover-move':'悬停时建卡入口移动','tip-after-leave':'指针离开后提示仍可见',
 placement:'未进入放置模式',escape:'退出后未返回选择工具'};
function describe(code){
 if(reasons[code])return reasons[code];
 const [a,b,c]=code.split('-');
 if(a==='missing')return '缺少'+parts[b];
 if(a==='outside')return parts[b]+'超出画布';
 if(a==='move')return parts[b]+'发生位移';
 if(b==='no')return parts[a]+'缺少文字';
 if(b==='text')return parts[a]+'文字'+(c==='outside'?'超出画布':c==='overflow'?'超出容器':'与'+parts[c]+'重叠');
 return parts[a]&&parts[b]?parts[a]+'与'+parts[b]+'重叠':'未分类异常：'+code;
}
function view(k){
 select.value=k;by('where').textContent=title(k);by('pictures').replaceChildren();
 by('note').textContent=k.startsWith('extra')?'快捷栏临时增加一个同规格的占位按钮，只检验空间是否足够。触屏场景请留意「New card」右侧与分隔条的交界。':k.startsWith('scrolled')?'滚动到导航底端，核对六个操作和工具栏末项。':'对齐吸附提示已由键盘触发。对照提示、样式面板、建卡入口及导航底部。';
 for(const g of Object.keys(titles)){
  if(g==='B0'&&!by('ablate').checked)continue;
  const [src,hits,errors]=data[k][g],sec=document.createElement('section');
  const h=document.createElement('b');h.textContent=titles[g];sec.append(h);
  const text=document.createElement('span');text.textContent=hits===null?'滚动后画面':'建卡命中 '+hits+' / 9';
  if(errors.length){const e=document.createElement('em');e.textContent='　'+errors.map(describe).join('、');text.append(e)}
  sec.append(text);const a=document.createElement('a');a.href=src;a.target='_blank';a.rel='noopener';const im=new Image();im.src=src;im.alt=titles[g]+' '+title(k);a.append(im);sec.append(a);by('pictures').append(sec);
 }
}
select.onchange=by('ablate').onchange=()=>view(select.value);
for(const [id,k] of Object.entries({edge:'touch-en-400x481-open',boundary:'fine-en-700x641-open',add:'extra-true',scroll:'scrolled-true'}))by(id).onclick=()=>view(k);
view('touch-en-400x481-open');
</script></html>"""
with (p/'index.html').open('x') as f:f.write(html.replace('__ROWS__',json.dumps(rows,ensure_ascii=False)))
