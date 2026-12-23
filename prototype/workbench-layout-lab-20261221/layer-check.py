"""在一次性副本复用整套上一轮用例，保留原断言和触摸失败对照。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import sys,stat,json,os,shutil
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
if 'mode' not in globals():mode=sys.argv[2]
assert work.parent==Path('/private/tmp') and work.name.startswith('fw-layout-') and stat.S_ISDIR(work.lstat().st_mode)
assert json.loads((work/'owner.json').read_text())==dict(root=str(lab.parents[1]),uid=os.getuid(),id=work.name)
tests=work/'A/frontend/tests'
source=(lab/'adaptive-check.ts').read_text()
def inject(anchor,addition):
    global source
    assert source.count(anchor)==1,anchor
    source=source.replace(anchor,anchor+'\n'+addition)
for n in ['viewport-fit','viewport-dock','adaptive-height','adaptive-tools','adaptive-scroll','layer-probe']:
    shutil.copyfile(lab/(n+'.ts'),tests/(n+'.ts'))
observe=(lab/'viewport-check.ts').read_text().split('function observe()',1)[1].split('\n}',1)[0]
(tests/'adaptive-observe.ts').write_text('export function observe()'+observe+'\n}\n')
source="import {watchLayers} from './layer-probe';\n"+source
if mode!='base':
    shutil.copyfile(lab/'overlay-fit.ts',tests/'overlay-fit.ts')
    source="import {installOverlayFit} from './overlay-fit';\n"+source
    inject("stage = 'create';","await page.evaluate(installOverlayFit);")
inject("stage = 'undo-edit';","await page.evaluate(watchLayers);")
inject("await shot('undone');", """
            if (!touch) {
              const current = await page.evaluate(observe);
              const b=current.tools.find(o=>o.group.includes('canvas-tool-dock') && o.hits===9 && o.name)!;
              await page.mouse.move(b.x,b.y);
              await settle();
              await shot('both');
              const after=await page.evaluate(observe);
              expect.soft(after.flow).toEqual(current.flow);
              expect.soft(after.obstacles).toEqual(current.obstacles);
              expect.soft(after.focused).toBe(current.focused);
            }
            const layers=await page.evaluate(()=>(window as any).endLayers()) as {
              lines:unknown[],layers:{text:string,decision?:string,conflicts:string[]}[]
            }[];
            save('layers',layers);
            expect.soft(layers.length,'通知必须出现').toBeGreaterThan(0);
            expect.soft(layers.every(f=>f.lines.length>=2 && f.layers[0]?.text.includes('Unique')),'保留两行与真实通知').toBe(true);
            if(!touch)expect.soft(layers.some(f=>f.layers.length>1),'同时显示两种浮层').toBe(true);
            expect.soft([...new Set(layers.flatMap(f=>f.layers.flatMap(l=>l.conflicts)))],'浮层冲突').toEqual([]);
""")
inject("page.on('pageerror', (e) => errors.push(e.message));","""
          page.on('response',async r=>{
            if(!r.url().endsWith('/api/mapping/execute'))return;
            const cmd=r.request().postDataJSON();
            const data=await r.json().catch(()=>null);
            save('receipt',{type:cmd.type,id:cmd.commandId,height:cmd.payload?.necessaryHeight,status:r.status(),
              revision:data?.revision??data?.receipt?.revision,ok:r.ok()});
          });
""")
if mode!='base':
    inject("save('layers',layers);","""
            expect.soft(layers.every(f=>f.layers.every(l=>['fit','compact'].includes(l.decision??''))),'明确找到空位').toBe(true);
""")
    inject("save('undoNotice',notice);","""
            if (key==='coordinated-fine-en') {
              const result = await page.evaluate(async ()=>{
                const panel=document.querySelector<HTMLElement>('.history-notice')!;
                const host=panel.closest('.workspace')!;
                const resize=async (v:string)=>{
                  panel.style.minWidth=v;
                  host.toggleAttribute('data-lab-negative');
                  await new Promise(requestAnimationFrame);
                  return {placement:panel.dataset.labPlacement,detail:panel.dataset.labNoFit,
                    width:panel.getBoundingClientRect().width,text:panel.innerText};
                };
                return [await resize('1200px'),await resize('')];
              });
              save('impossible',result);
              expect(result[0]?.placement).toBe('no-fit');
              expect(result[0]?.width).toBeGreaterThan(400);
              expect(JSON.parse(result[0]!.detail!).obstacles.length).toBeGreaterThan(0);
              expect(result[1]?.placement).toMatch(/^(fit|compact)$/);
              expect(result[1]?.text).toBe(result[0]?.text);
            }
""")
if mode in ('dispatch','motion'):
    (tests/'gesture-mode.ts').write_text('export const byViewport: boolean = '+json.dumps(mode=='motion')+';\n')
    inject("save('blank', blank);","""
              const store=()=>page.evaluate(()=>(window as any).__viewportLab.selection());
              await page.evaluate(()=>{
                const w=window as any;
                w.events=[];
                for(const name of ['pointerdown','pointerup','pointercancel','click'])for(const host of [window,document]) {
                  host.addEventListener(name,e=>{
                    const p=e as PointerEvent;
                    w.events.push({name,host:host===window?'window':'document',type:p.pointerType,id:p.pointerId,
                      primary:p.isPrimary, trusted:p.isTrusted,x:p.clientX,y:p.clientY,cls:(p.target as Element).className,
                      hit:document.elementFromPoint(p.clientX,p.clientY)?.className,
                      history:!!document.querySelector('.history-notice')});
                  },true);
                }
              });
              const prior=await store();
              save('priorSelection',prior);
              expect(prior.ids).toHaveLength(1);
              expect(await page.evaluate(()=>(window as any).labEvents)).toHaveLength(0);
""")
    inject("save('paneEvents', paneEvents);","""
              const diag=await page.evaluate(()=>({events:(window as any).events,trace:(window as any).__viewportLab.trace}));
              save('dispatch',diag);
              const last=diag.trace.findLastIndex((t:any)=>t.phase==='down');
              const path=diag.trace.slice(last);
              expect.soft(path[0]?.notice).toBe(true);
              expect.soft(path.filter((t:any)=>t.phase==='press'&&t.id===path[0].id)).toHaveLength(1);
              expect.soft(diag.events.filter((e:any)=>e.host==='document'&&e.trusted).map((e:any)=>e.name)).toEqual(['pointerdown','pointerup','click']);
              if(touch)expect.soft(path.at(-1)).toMatchObject({phase:'gate',blocked:false,touchPane:true});
              const state=await store();
              save('finalSelection',state);
              expect.soft(state).toEqual({ids:[],active:false,rect:false});
              expect.soft(await page.evaluate(()=>(window as any).labBlank)).toEqual([blank!.x,blank!.y,expect.stringContaining('react-flow__pane'),true]);
""")
    shutil.copyfile(lab/'dispatch-check.ts',tests/'dispatch-check.ts')
    source="import './dispatch-check';\n"+source
(tests/'layer.spec.ts').write_text(source)
