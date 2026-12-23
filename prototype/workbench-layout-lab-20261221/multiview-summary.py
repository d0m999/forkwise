"""独立复算回访偏移与停稳、过渡状态，任何缺采或遮挡均不算通过。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import sys,json,subprocess,stat
root=Path(sys.argv[1])
prefix=sys.argv[2] if len(sys.argv)>2 else 'final'
out=json.loads(subprocess.check_output([sys.executable,str(Path(__file__).with_name('active-summary.py')),str(root),prefix]))
def values(group):
    for p in sorted((root/('A-'+prefix+'-'+group)).glob('mixed-*.jsonl')):
        assert stat.S_ISREG(p.lstat().st_mode)
        yield p.stem, [json.loads(row) for row in p.read_text().splitlines()]
def hit(v):
    return (v['inside'] and v['title'] and not v['blocked'] and v['selected']==1 and v['pinned'] and v['chat']>0 and
        {e['side'] for e in v['entries'] if e['ok']}=={'left','right','top','bottom'} and len(v['entries'])==4)
def same(a,b):
    x,y=a['actual'],b['actual']
    return (x['zoom']==y['zoom'] and all(abs(x[k]-y[k])<.01 for k in ('x','y')) and a['current']==b['current']
        and len(a['all'])==len(b['all'])==2 and all(any(u['id']==v['id'] and
        (u['x']-v['x'])**2+(u['y']-v['y'])**2<.05**2 for u in a['all']) for v in b['all']))
out['paths']={}
sizes=set()
def failure(v):return dict(key=v['key'],canvas=v['canvas'],xy=v['actual'],blocked=v['blocked'],title=v['title'],
    entries=[e['side'] for e in v['entries'] if not e['ok']],reason=(v.get('decision') or {}).get('reason'))
for group in ['matrix','manual','reselect']:
    for name,rows in values('intent' if prefix=='control' and group=='manual' else group):
        def stage(k):return [r['data'] for r in rows if r['stage']==k]
        frames=stage('frame')
        for v in frames:sizes.add((*v['screen'],*v['canvas']))
        explicit={'fast-back':'fast-start','split-120':'fast-start','recovery':'huge','pan-back':'manual','zoom-back':'manual','reselected':'selected'}
        seen={}
        compare=[]
        for v in frames:
            k=v['key']
            assert bool(v['visible'])==hit(v)
            lookup=(k.split('-')[0],tuple(v['screen']),tuple(v['canvas']))
            first=seen.get(explicit[k]) if k in explicit else seen.get(lookup) if k.split('-')[-1].isdigit() and not k.startswith('split') else None
            if first:
                ok=same(first,v)
                assert v['restored']==ok
                compare.append(dict(fromKey=first['key'],to=k,ok=ok,legal=hit(first),end=hit(v),
                    delta={a:v['actual'][a]-first['actual'][a] for a in ['x','y','zoom']}))
            else:assert v['restored'] is None,k
            seen.setdefault(lookup,v)
            seen[k]=v
        path=dict(frames=len(frames),misses=[failure(v) for v in frames if not hit(v) and not v['impossible']],
            limit=[dict(**failure(v),cardWidth=v['card']['width']) for v in frames if v['impossible']],
            unstable=[v['key'] for v in frames if not v['stable']],revisits=len(compare),exact=sum(c['ok'] for c in compare),
            illegalBases=[c['fromKey'] for c in compare if not c['legal']],drifts=[c for c in compare if not c['ok']],
            fullyRestored=sum(c['ok'] and c['legal'] and c['end'] for c in compare),
            data=[v['initial']==v['end'] and not v['errors'] for v in stage('db')],clear=stage('cleared'))
        for t in ('fast','rail'):
            seq=stage(t)
            path[t]=dict(samples=len(seq),misses=[dict(i=i,canvas=v['canvas'],blocked=v['blocked'],title=v['title'],
                failed=[e['side']for e in v['entries'] if not e['ok']])for i,v in enumerate(seq) if not hit(v)])
        out['paths'][group+'-'+name]=path
out['sizes']=sorted(sizes)
required={'target':2,'return':4,'mixed':2,'matrix':2,'manual':2,'reselect':2,'intent':2,'journey':4,'hold':2,'stress':4,'boundary':2}
out['checksMissingOrFailed']=[k for k,v in required.items() if out['tests'].get(k)!={'passed':v}]
out['partial']=[v for p in out['paths'].values() for v in p['limit']]
out['accepted']=bool(out['rapid']==dict(transit=dict(samples=288,misses=0,boundsAndHits=288),
    quiet=dict(samples=48,misses=0,boundsAndHits=48),extraWrites=0)
    and out['wide']['samples']==96 and not out['wide']['misses'] and out['switches']==[True]*4
    and out['selection']==dict(equal=8,editHit=2,passive=6,unchanged=6)
    and all(v['data']==[True] for k,v in out['paths'].items() if not k.startswith('reselect'))
    and len(out['partial'])==2 and all(v['title'] and v['cardWidth']>v['canvas'][0] for v in out['partial']) and not out['checksMissingOrFailed'] and len(out['wideReturn']['cases'])==8 and not out['wideReturn']['shifted']
    and out['narrowReturn']==dict(states=96,hits=480,returns=24,drift=0) and len(out['paths'])==6 and
    all(not (v['unstable'] or v['misses'] or v['drifts'] or v['illegalBases'] or v['fast']['misses'] or v['rail']['misses']) and
        (v['frames'],v['fast']['samples'],v['rail']['samples'])==({'matrix':(64,21,16),'manual':(35,0,0),'reselect':(7,0,0)}[k.split('-')[0]])
        for k,v in out['paths'].items()))
print(json.dumps(out,indent=2,ensure_ascii=False))
if prefix=='final' and not out['accepted']:sys.exit(1)
