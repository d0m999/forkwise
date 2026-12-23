"""只在本次归属核实的测试目录拼接附加探针。原始测试保持不变。"""
import sys,os,json,runpy,stat
from pathlib import Path
work=Path(sys.argv[1])
lab=Path(__file__).resolve().parent
tests=work/'A/frontend/tests'
reg=runpy.run_path(str(lab/'geometry-bridge.py'))['regular']
assert work.parent==Path('/private/tmp') and work.name.startswith('fw-layout-')
for folder in (work,work/'A',tests.parent,tests):
    assert stat.S_ISDIR(folder.lstat().st_mode) and folder.lstat().st_uid==os.getuid()
assert json.loads(reg(work/'owner.json').read_text())==dict(root=str(lab.parents[1]),uid=os.getuid(),id=work.name)
def write(name,s):
    f=tests/('active-'+name+'.spec.ts')
    if os.path.lexists(f):reg(f)
    if f.exists() and reg(f).read_text()==s:return
    f.write_text(s)
source=reg(lab/'series-mixed.spec.ts').read_text()
a="      await activate(node(beta).getByRole('button', { name: '编辑正文'"
b='    } finally {'
assert source.count(a)==source.count(b)==1
write('target',"import {connectorGesture,connectorWorldPoint} from './active-connector';\n"+
    source[:source.index(a)].replace('固定导航与对话下切换首卡和有正文附件的第二卡','同高切卡、编辑与无接管情形')+
    reg(lab/'active-target.ts').read_text()+source[source.index(b):])
# 原连线测试单一状态栏，双栏时以本机保存状态为准，保留全部原手势和数据断言。
helper=reg(tests/'connector-ui-fixture.ts').read_text().split('export async function connectorDraftCancellation')[0]
assert helper.count("page.getByRole('status')")>=1
h=tests/'active-connector.ts'
if os.path.lexists(h):reg(h)
helper=helper.replace("page.getByRole('status')","page.locator('.save-state [role=status]')")
if not h.exists() or reg(h).read_text()!=helper:h.write_text(helper)
audit=reg(lab/'active-audit.ts').read_text()
a="      await menu('attachment-menu');"
assert source.count(a)==1
write('mixed',source.replace(a,a+"""
      const audit=await page.evaluate(auditPopup,'card' as const);
      save('cardAudit',audit);
      expect.soft(audit.ok,'card popup boundaries and hit regions').toBe(true);
""")+audit)
for mode in ('stress','hold'):
    s=reg(tests/('series-'+mode+'.spec.ts')).read_text()
    a='await frame();transit.push(await sample());'
    assert s.count(a)==1
    # 采样函数随同一次页面求值运行，避免额外跨进程往返错过中间状态。
    s=s.replace('const sample=()=>page.evaluate(()=>{','const sample=()=>page.evaluate(()=>{\n'+audit)
    s=s.replace('return {width:c.width,height:c.height,flow:',"return {audit:auditPopup('quick'),width:c.width,height:c.height,flow:")
    a="save('stress-open',{lines,cycle,transit,open,quiet});"
    assert s.count(a)==1
    write(mode,s.replace(a,a+"""
            expect.soft([...transit,open,quiet].filter(f=>!f.audit.ok||f.audit.buttons.length!==4).map(f=>f.width),'all menu bounds and hits').toEqual([]);
"""))
hook="        await record('size-' + width, beta, true, true);"
assert source.count(hook)==1
write('nav',source.replace(hook,hook+'\n'+reg(lab/'active-nav.ts').read_text())+audit)
write('scroll',source.replace(hook,hook+'\n'+reg(lab/'active-scroll.ts').read_text())+audit)
scroll=reg(lab/'active-scroll.ts').read_text()
left=scroll.index('          for(const [i,k]')
right=scroll.index("          await page.keyboard.press('Escape')")
write('pointer',source.replace(hook,hook+'\n'+scroll[:left]+reg(lab/'active-pointer.ts').read_text()+scroll[right:])+audit)
