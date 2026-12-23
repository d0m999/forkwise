"""按实测状态统计，保留各独立检查的失败数；不把内部坐标正确等同可见。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import collections, json, stat, sys
from pathlib import Path
root=Path(sys.argv[1])
def rows(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return [json.loads(line) for line in p.read_text().splitlines()]
def all_stages(label,stage):
    return [r['data'] for p in sorted((root/('A-'+label)).glob('joint-*-??.jsonl')) for r in rows(p) if r['stage']==stage]
summary={}
for label in ('one-old','one','one-b','five-return'):
    cases=all_stages(label,'return')
    if not cases:continue
    back=[v for v in cases if (v['w'],v['h'])==(800,481)]
    offsets=[max(abs(v['origin'][k]-v['flow'][k]) for k in ('x','y')) for v in back]
    summary[label]=dict(states=len(cases),hits=sum(sum(v['hits']) for v in cases),returns=len(back),
        drift=sum(v['origin']!=v['flow'] for v in back),worst=max(offsets,default=None))
for label in ('two-timing','two-repeat'):
    counts=collections.Counter()
    for v in rows(root/('A-'+label)/'timing.jsonl'):
        counts[(v['mode'],v['creates'],v['cards'])]+=1
    summary[label]=[dict(mode=k,created=c,cards=n,count=i) for (k,c,n),i in sorted(counts.items())]
for label in ('three-mixed-b','five-mixed'):
    for p in sorted((root/('A-'+label)).glob('mixed-*.jsonl')):
        data={r['stage']:r['data'] for r in rows(p)}
        cases={}
        for key,v in data.items():
            if not isinstance(v,dict) or 'canvas' not in v:continue
            target=[c for c in v['cards'] if c['selected']]
            if not target:cases[key]=dict(selected=False);continue
            t=target[0]
            cases[key]=dict(missed=[k for k in ('title','preview','attachment') if t[k] and not t[k]['ok']],
               entries=sum(e['ok'] for e in t['entries']),error=max((e['error'] for e in t['entries']),default=None))
        reopened=data.get('reopened',{})
        summary[label+'/'+p.stem]=dict(direct=data.get('chooser-direct',{}).get('opened'),
            reopened=bool(reopened) and reopened['after']==data['saved'] and reopened['status']==200 and reopened['bytes']=='仅用于布局试验。\n',states=cases)
for folder in sorted(root.glob('A-four-*')):
    cases=all_stages(folder.name[2:],'tools')
    if not cases:continue
    def metrics(group):
        return dict(states=len(group),failed=dict(collections.Counter(k for v in group for k in v['bad'])),
            blocked=dict(collections.Counter(t['hit'] for v in group for t in v['extra'].get('blockers',[]) if t)),
            aligned=sum(v['tests']['left'] and v['tests']['center'] for v in group),
            partial=sum(b['partial'] for v in group for pane in v['v']['panes'] for b in pane['buttons']),
            textOverflow=sum(b['textLeak'] for v in group for pane in v['v']['panes'] for b in pane['buttons']),
            strict=sum(not v['bad'] for v in group))
    summary[folder.name]=dict(total=metrics(cases),compact=metrics([v for v in cases if v['width']<=832]),
        intermediate=metrics([v for v in cases if 832<v['width']<1440]),wide=metrics([v for v in cases if v['width']==1440]))
compare=collections.Counter()
for p in sorted((root/'A-four-c').glob('joint-*-??.jsonl')):
    ref=root/'A-four-reference'/p.name
    if not ref.exists():continue
    def tools(f):return [r['data']for r in rows(f) if r['stage']=='tools']
    for a,b in zip(tools(ref),tools(p),strict=True):
        assert (a['i'],a['lines'])==(b['i'],b['lines'])
        for old,now in zip(a['v']['panes'],b['v']['panes'],strict=True):
            for x,y in zip(old['buttons'],now['buttons'],strict=True):
                if x['height']>y['height'] or x['width']>y['width'] or x['font']!=y['font']:
                    compare[(p.stem,now['name'],x['width'],y['width'],x['height'],y['height'],x['font'],y['font'])]+=1
summary['sizeReview']=[dict(mode=k[0],row=k[1],width=k[2:4],height=k[4:6],font=k[6:8],samples=n) for k,n in compare.items()]
for folder in sorted(root.glob('A-four-*-pointer')):
    for p in sorted(folder.glob('joint-*-??.jsonl')):
        stages=rows(p)
        reach={}
        for n in [1,2]:
            for i in [0,2]:
                cases=[r['data']['panes'][i] for r in stages if r['stage'].startswith((f'compact-{n}-start',f'compact-{n}-swipe-{i}-',f'compact-{n}-right-{i}'))]
                if not cases:continue
                reach[f'{n}-{i}']=dict(visited=len({j for v in cases for j,b in enumerate(v['buttons']) if b['full'] and b['hits']==9}),
                    size=len(cases[0]['buttons']),last=cases[-1]['scroll'],max=cases[-1]['max'])
        summary[folder.name+'/'+p.stem]=reach
for folder in sorted(root.glob('A-four-*-key')):
    stops=[r['data'] for p in folder.glob('joint-*-??.jsonl') for r in rows(p) if '-key-' in r['stage']]
    summary[folder.name]=dict(stops=len(stops),focusHit=sum(any(b['focus'] and b['hits']==9 for pane in r['panes'] for b in pane['buttons']) for r in stops))
stress=all_stages('five-stress','stress-open')
def misses(group):
    failed=collections.Counter()
    for f in group:
        for target,size in [('card',5),('menu',4),('quick',5)]:
            if f[target]!=[True]*size:failed[target]+=1
        if max(abs(f['center']),abs(f['left']))>.51:failed['alignment']+=1
    return dict(samples=len(group),misses=failed)
transit=[f for r in stress for f in r['transit']]
summary['stress']=dict(cycles=len(stress),transit=misses(transit),quiet=misses([v['quiet'] for v in stress]),
   changedAfterSettle=sum(v['open']['writes']!=v['quiet']['writes'] for v in stress),
   byCanvas={str(w):misses([v for v in transit if v['width']==w]) for w in sorted({f['width'] for f in transit})})
middle=all_stages('five-middle','middle')
summary['middle']=dict(stops=len(middle),failed=collections.Counter((str(r['width'])+'-'+str(r['i'])) for r in middle if not (r['b']['full'] and r['b']['focus'] and r['b']['hits']==9)),
    moved=sum(v['flow']!=v['origin'] for v in middle))
for label in ('five-journey','five-geometry','five-ninth','five-ninth-resumed','five-ninth-geometry','five-stress','five-middle','five-hold'):
    data={}
    for p in sorted((root/('A-'+label)).glob('joint-*-??.jsonl')):
        log={r['stage']:r['data'] for r in rows(p)}
        saved=log.get('final',{})
        db=saved.get('final',{})
        receipts={v['commandId']:v for v in db.get('receipts',[])}
        ids={v['commandId'] for v in saved.get('cmds',[])}
        acks=saved.get('acks',[])
        scroll=log.get('scroll-canvas-tool-dock',{})
        data[p.stem]=dict(reopened=bool(db) and db==log.get('reopened'),commands=len(ids),
            matched=bool(ids) and len(ids)==len(acks)==len(saved.get('cmds',[])) and {a['id'] for a in acks}==ids and
                all(a['status']==200 and receipts.get(a['id'])==a['value'].get('receipt',a['value']) for a in acks),
            eighth=log.get('eighth',{}).get('left'),last=scroll.get('last',{}).get('left'),max=scroll.get('last',{}).get('max'))
    summary[label]=data
summary['menus']=dict(cases=len(all_stages('five-priority','priority')),frames=sum(len(r['frames']) for r in all_stages('five-priority','priority')),resizes=len(all_stages('five-resize','resizeMenu')))
hold=all_stages('five-hold','wide-hold')
frames=[f for v in hold for f in v['frames']]
summary['wideHold']=dict(cycles=len(hold),samples=len(frames),menuMiss=sum(not f['menu']['ok'] for f in frames),
    moreMiss=sum(not f['more']['ok'] for f in frames),bottoms=sorted({f['menu']['r']['bottom'] for f in frames}),
    durationsMs=[round(v['frames'][-1]['at']-v['frames'][0]['at'],2) for v in hold])
print(json.dumps(summary,ensure_ascii=False,indent=2))
