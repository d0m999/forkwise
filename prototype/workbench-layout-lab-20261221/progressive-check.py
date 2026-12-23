"""复用同一合成工作台，从固定三项探针构建随实际槽数变化的核对路径。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import runpy,sys,os
lab=Path(__file__).resolve().parent
bridge=runpy.run_path(str(lab/'geometry-bridge.py'))
reg=bridge['regular']
tests,head,end=bridge['frequent_template'](Path(sys.argv[1]))
for mode in sys.argv[2:]:
    dst=tests/('progressive-'+mode+'.spec.ts')
    if os.path.lexists(dst):reg(dst)
    part=reg(lab/('progressive-'+mode+'.ts')).read_text()
    if mode=='transition':
        helper=reg(lab/'progressive-notice.ts').read_text().split('      const prefs:unknown[]=')[0]
        part=helper+part
    # 仅 notice 通过两次 Q 开关工具锁，逐次核对偏好正文和 HTTP 结果。
    tail=end.replace("expect.soft(writes).toEqual([])","expect.soft(writes).toEqual(['PUT /api/workspace/appearance','PUT /api/workspace/appearance'])") if mode=='notice' else end
    dst.write_text(head+part+tail)
    if mode=='transition':
        # 完整保留原逐项操作断言，另量空选时整块面板与全部可见卡片。
        out=tests/'progressive-empty.spec.ts'
        if os.path.lexists(out):reg(out)
        extra=helper.replace('.react-flow__node.selected .thought-card','.react-flow__node .thought-card')
        raw=reg(tests/'frequent-actions.spec.ts').read_text()
        mark='      await size(small);await settle();'
        hook="        save('activation',"
        assert raw.count(mark)==raw.count(hook)==1
        out.write_text(raw.replace(mark,extra+mark).replace(hook,"""        const prompts:Record<number,string>={3:'拖动画出分区',6:'点击画布开始输入',7:'点击画布放置矩形',8:'拖动绘制普通笔迹'};
        if(prompts[i]){
          expect.soft(await page.locator('.react-flow__node.selected').count()).toBe(0);
          await check('empty-'+i,prompts[i]!,false);
        }
"""+hook))
