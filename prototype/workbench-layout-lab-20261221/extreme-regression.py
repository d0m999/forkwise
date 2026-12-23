"""复用上轮的原始坐标、可见性和菜单判据。本次只汇总实际执行的组。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import subprocess,sys,json,stat
folder=Path(sys.argv[1]);lab=Path(__file__).resolve().parent
# 上轮完整门禁还包括写字板等用例。本轮只读其单项复算值，不继承整批通过状态。
proc=subprocess.run([sys.executable,str(lab/'multiview-summary.py'),str(folder),'final'],stdout=subprocess.PIPE,check=False)
data=json.loads(proc.stdout)
assert proc.returncode==(0 if data['accepted'] else 1)
common={k:data[k]for k in ('paths','wideReturn','narrowReturn','selection','rapid','wide','tests','partial')}
for k in ('mixed-touch-zh','mixed-fine-zh'):
    common[k]=data.get(k)
def obtain(group):
    a=[]
    for p in sorted((folder/('A-final-'+group)).glob('mixed*.jsonl')):
        assert stat.S_ISREG(p.lstat().st_mode)
        a.extend(json.loads(line)for line in p.read_text().splitlines())
    def rows(key):return [r['data'] for r in a if r['stage']==key]
    return dict(steps=sum(len(v['moves'])-1 for v in rows('pointer')),missed=[v for v in rows('pointer') if v['missed'] or v['scroll']],
        groups=len(rows('pointer')),attempts=sum(v['n'] for v in rows('pointer')),focus=len(rows('focus')),
        keyOK=sum(v['ok']for v in rows('focus')),writes=[len(v)for v in rows('writes')],
        covered=[(v['initial']==v['end'] and not v['errors'])for v in rows('db')])
common['reach']=obtain('reach')
common['tight']=obtain('tight')
cases={'matrix':2,'target':2,'reselect':2,'manual':2,'mixed':2,'return':4,'hold':2,'stress':4,'tight':2,'reach':2}
common['missingOrFailed']=[k for k,n in cases.items() if data['tests'].get(k)!={'passed':n}]
common['passed']=bool(not common['missingOrFailed'] and len(data['paths'])==6 and sum(v['fullyRestored'] for v in data['paths'].values())==104
    and all(not (v['misses'] or v['unstable'] or v['drifts'] or v['fast']['misses'] or v['rail']['misses'])for v in data['paths'].values())
    and sum(v['fast']['samples'] for v in data['paths'].values())==42 and sum(v['rail']['samples'] for v in data['paths'].values())==32
    and len(data['partial'])==2 and all(v['title']for v in data['partial'])
    and len(data['wideReturn']['cases'])==8 and not data['wideReturn']['shifted']
    and data['narrowReturn']==dict(states=96,hits=480,returns=24,drift=0)
    and data['rapid']==dict(transit=dict(samples=288,misses=0,boundsAndHits=288),quiet=dict(samples=48,misses=0,boundsAndHits=48),extraWrites=0)
    and data['wide']['samples']==96 and not data['wide']['misses']
    and all(v['covered']==[True,True] and not v['missed'] and v['attempts']==108*n and v['groups']==20*n and v['focus']==v['keyOK']==196*n for v,n in [(common['reach'],2),(common['tight'],1)]))
print(json.dumps(common,ensure_ascii=False,indent=2))
if not common['passed']:sys.exit(1)
