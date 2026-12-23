"""区分模态期间主动隐藏与可见画布的遮挡，保留每次原始回访判定。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import json,sys,stat
root=Path(sys.argv[1])
out={}
for label in ['final-boundary','diag-suspend','diag-base','diag-resume']:
    cases={}
    for p in sorted((root/('A-'+label)).glob('mixed*.jsonl')):
        assert stat.S_ISREG(p.lstat().st_mode)
        rows=[json.loads(line) for line in p.read_text().splitlines()]
        def read(k):return [r['data'] for r in rows if r['stage']==k]
        seq=read('frame')
        assert len(seq)==(27 if label in ('final-boundary','diag-suspend') else 3)
        begin,end=seq[0],seq[-1]
        assert begin['screen']==end['screen'] and begin['current']==end['current']
        def hidden(f):return f['decision']['reason']=='hidden'
        active=[v for v in seq if not hidden(v)]
        missed=[v for v in active if not v['visible']]
        visits=[v for v in active if v['restored']!=None]
        tools=[dict(key=v['key'],buttons=len(v['tools']),zoom=v['frame']['actual']['zoom'],
            missed=[t for t in v['tools'] if not t['hit']]) for v in read('tool')]
        diffs={k:end['actual'][k]-begin['actual'][k] for k in ['x','y','zoom']}
        cases[p.stem]=dict(samples=len(seq),modal=sum(map(hidden,seq))+len(read('modal')),active=len(active),
            missed=[(v['key'],v['screen'],v['decision']['reason'],v['blocked']) for v in missed],
            revisits=len(visits),restored=sum(v['restored']for v in visits),finalDelta=diffs,
            stable=sum(v['stable'] for v in seq),unchanged=[v['initial']==v['end'] and not v['errors'] for v in read('db')],
            tools=tools)
    out[label]=cases
print(json.dumps(out,indent=2,ensure_ascii=False))
if any(len(v)!=2 for v in out.values()):sys.exit(1)
