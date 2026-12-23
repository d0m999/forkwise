"""在当前实验根中拼接独立路径，共用上轮真实编辑、保存和重开断言。"""
import sys,json,os,stat,runpy
from pathlib import Path
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
regular=runpy.run_path(str(lab/'geometry-bridge.py'))['regular']
tests=work/'A/frontend/tests'
assert work.parent==Path('/private/tmp') and work.name.startswith('fw-layout-')
for d in (work,work/'A',tests.parent,tests):
    assert stat.S_ISDIR(d.lstat().st_mode) and d.lstat().st_uid==os.getuid()
assert json.loads(regular(work/'owner.json').read_text())==dict(root=str(lab.parents[1]),uid=os.getuid(),id=work.name)
s=regular(tests/'compact-menu.spec.ts').read_text()
a='          const more=page.locator'
b='        };\n        await round(2);'
assert s.count(a)==s.count(b)==1
for mode in sys.argv[2:]:
    assert mode in ('return','series-tools','series-stress','series-negative','series-middle')
    dst=tests/(mode+'.spec.ts')
    if dst.exists():regular(dst)
    dst.write_text(s[:s.index(a)]+regular(lab/(mode+'.ts')).read_text()+s[s.index(b):])
    if mode=='series-stress':
        # 保留 8 次原检查，另起诊断路径，精确要求鼠标第 8 次仍差一格、第 9 次抵达。
        check=regular(tests/'adaptive-scroll.ts').read_text()
        anchor='for (let i = 0; i < 8; i++) {'
        assert check.count(anchor)==1
        check=check.replace(anchor,"""for (let i = 0; i < (name === 'canvas-tool-dock' && dir === 1 && !touch ? 9 : 8); i++) {
        if (i===8) {
          const eighth=await info();
          save('eighth',eighth);
          expect(eighth.max-eighth.left).toBe(38);
          expect(eighth.sample.at(-1)?.hits).toBe(0);
        }""")
        target=tests/'series-ninth.ts'
        if target.exists():regular(target)
        target.write_text(check)
        for name in ('stable','geometry-narrow'):
            path=tests/('series-'+name+'.spec.ts')
            if path.exists():regular(path)
            old=regular(tests/(name+'.spec.ts')).read_text()
            assert old.count("from './adaptive-scroll'")==1
            path.write_text(old.replace("from './adaptive-scroll'", "from './series-ninth'"))
        # 另测快速放宽后停留在宽窗的前八个采样点，原快速回程脚本保持不动。
        wide=regular(dst).read_text()
        hook='await frame();transit.push(await sample());'
        assert wide.count(hook)==1
        wide=wide.replace(hook,hook+"""
              if(width===1440&&lines===1) {
                const frames=await page.evaluate(async()=>{
                  const frames=[];
                  for(let n=0;n<8;n++){
                    if(n)await new Promise(requestAnimationFrame);
                    const detail=(s:string)=>{
                      const el=document.querySelectorAll(s);
                      const last=el[el.length-1]!,r=last.getBoundingClientRect();
                      const stack=document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2);
                      return {ok:last.contains(stack[0]??null),r:r.toJSON(),stack:stack.slice(0,6).map(v=>[v.tagName,v.getAttribute('class'),v.getAttribute('aria-label')])};
                    };
                    frames.push({n,at:performance.now(),menu:detail('.canvas-snapshot-menu button'),more:detail('.canvas-quick-tools button')});
                  }
                  return frames;
                });
                save('wide-hold',{cycle,frames});
                if(!cycle)await shot('wide-hold');
                expect.soft(frames.filter(f=>!f.menu.ok||!f.more.ok).length,'wide obstruction').toBe(0);
              }""")
        hold=tests/'series-hold.spec.ts'
        if hold.exists():regular(hold)
        hold.write_text(wide)
