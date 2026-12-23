"""只在一次性测试副本扩充命中记录。保留旧的分栏和拖动断言。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
from runpy import run_path
import sys
mode=sys.argv[2]
assert mode in ('baseline','rail')
lab=Path(__file__).resolve().parent
tests=run_path(str(lab/'space-check.py'),init_globals={'mode':'space'})['tests']
probe=tests/'space-probe.ts'
old=probe.read_text()
anchor="misses.push([x,y,hit?.getAttribute('class')])"
assert old.count(anchor)==1
probe.write_text(old.replace(anchor,"""misses.push([x,y,hit?.getAttribute('class'),{
  hit:hit?.tagName,parents:[hit?.parentElement?.className,hit?.parentElement?.parentElement?.className],
  stack:document.elementsFromPoint(x,y).map(e=>[e.tagName,e.getAttribute('class'),getComputedStyle(e).zIndex]),
  bar:one('.card-actions')?.getBoundingClientRect().toJSON()
}])"""))
probe.write_text(probe.read_text().replace("return {time:performance.now(),size:",
    "return {floating:packed(rect('.card-actions.card-floating')),time:performance.now(),size:"))
if mode=='rail':
    source=(lab/'joint-fit.ts').read_text()
    def segment(start,end):
        assert source.count(start)==source.count(end)==1
        return source[source.index(start):source.index(end)]
    right=segment('const canvasRight =','// 只比较视野以外的输入')
    keep=segment('const keepBarInside =','const sizes = new ResizeObserver')
    paths=tests/'space-paths.ts'
    anchor="save('install',await page.evaluate(installSpaceFit));"
    original=paths.read_text()
    assert original.count(anchor)==1
    paths.write_text(original.replace(anchor,anchor+"""
    await page.evaluate(()=>{
      const workspace=document.querySelector<HTMLElement>('.workspace')!;
      const canvas=workspace.querySelector<HTMLElement>('.canvas')!;
      """+right+keep+"""
      const observer=new MutationObserver(keepBarInside);
      observer.observe(workspace,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','inert']});
      new ResizeObserver(keepBarInside).observe(canvas);
      keepBarInside();
    });
"""))
