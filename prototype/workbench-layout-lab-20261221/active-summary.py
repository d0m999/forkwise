"""复算实验样本。既检查停稳状态也检查途经尺寸，未采满或原测试失败不能记为通过。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from playwright_counts import playwright_counts
import sys,json,stat
from pathlib import Path
root=Path(sys.argv[1])
prefix=sys.argv[2] if len(sys.argv)>2 else 'final'
out={}
def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()
def logs(group):
    folder=root/('A-'+prefix+'-'+group)
    for p in sorted(folder.glob('*-??.jsonl')):
        yield p.stem,[json.loads(line) for line in read(p).splitlines()]
def stages(group,stage):
    return [r['data'] for _,rows in logs(group) for r in rows if r['stage']==stage]
def menu(a):
    return a['ok'] and a['visible'] and a['owner']==a['selected'] and bool(a['owner']) and a['anchor']==9 and not a['outside'] and not a['blockers'] and all(b['nine']==9 for b in a['buttons'])
for key,rows in logs('mixed'):
    data={r['stage']:r['data']for r in rows}
    states={}
    for name in ('size-800','size-832','size-1440'):
        if name not in data:continue
        sample=data[name]
        selected=[c for c in sample['cards'] if c['selected']]
        if len(selected)!=1:continue
        card=selected[0]
        states[name]=dict(pinned=sample['pinned'],beta=card['name']=='乙卡·正文与附件',zoom=sample['flow']['zoom'],
            hits=[card[k]['ok'] for k in ('title','preview','attachment')],entries=sum(e['ok'] and e['error']<.5 for e in card['entries']))
    ack=data.get('reopened',{})
    out[key]=dict(direct=data.get('chooser-direct',{}).get('opened'),cardMenu=menu(data['cardAudit']) if 'cardAudit' in data else None,
        persisted=bool(ack) and ack['after']==data['saved'] and ack['status']==200 and ack['bytes']=='仅用于布局试验。\n',states=states)
cycles=stages('stress','stress-open')
transit=[f for v in cycles for f in v['transit']]
quiet=[r['quiet'] for r in cycles]
def stats(samples):
    return dict(samples=len(samples),misses=sum(f['menu']!=[True]*4 or f['quick']!=[True]*5 or f['card']!=[True]*5 for f in samples),
            boundsAndHits=sum('audit' in f and menu(f['audit']) and len(f['audit']['buttons'])==4 for f in samples) if any('audit' in f for f in samples) else None)
out['rapid']=dict(transit=stats(transit),quiet=stats(quiet),extraWrites=sum(r['open']['writes']!=r['quiet']['writes'] for r in cycles))
stay=stages('hold','wide-hold')
frames=[f for r in stay for f in r['frames']]
out['wide']=dict(cycles=len(stay),samples=len(frames),misses=sum(not f['more']['ok'] or not f['menu']['ok'] for f in frames),
    bottoms=sorted({f['menu']['r']['bottom']for f in frames}))
p=stages('target','passive')
out['selection']=dict(equal=len(stages('target','owner')),editHit=sum(r['focused'] and r['hit'] for r in stages('target','editing')),
    passive=len(p),unchanged=sum(v['before']==v['after'] and v['next']['cards']==v['selection']['cards'] and v['next']['lines']==v['selection']['lines'] for v in p))
nav=stages('nav','nav-reach')
keys=stages('scroll','menu-key')
out['narrow']=dict(nav=len(nav),navHit=sum(r['focused'] and r['ok'] for r in nav),initialAll=sum(menu(a) for a in stages('nav','narrow-popup')),
    keys=len(keys),keyHits=sum(r['focused'] and r['audit']['buttons'][r['k']]['nine']==9 and not r['audit']['blockers'] and not r['audit']['outside'] for r in keys))
out['tests']={}
for f in sorted(root.glob('A-'+prefix+'-*/tests.log')):
    out['tests'][f.parent.name.split('-',2)[-1]]=playwright_counts(read(f))
diffs=[]
for name,rows in logs('target'):
    byStage={r['stage']:r['data']for r in rows}
    for i,r in enumerate(r['data'] for r in rows if r['stage']=='owner'):
        base=r['base']
        if 'return-'+str(i) not in byStage:continue
        end=byStage['return-'+str(i)]['flow']
        diffs.append(dict(input=name,round=i,x=end['x']-base['x'],y=end['y']-base['y'],zoom=end['zoom']-base['zoom']))
out['wideReturn']=dict(cases=diffs,shifted=sum(bool(r['x'] or r['y']) for r in diffs))
cases=stages('return','return')
back=[v for v in cases if (v['w'],v['h'])==(800,481)]
out['narrowReturn']=dict(states=len(cases),hits=sum(sum(v['hits']) for v in cases),returns=len(back),drift=sum(v['origin']!=v['flow'] for v in back))
out['intent']=stages('intent','intent')
out['slides']=stages('pointer','menu-pointer')
out['narrow']['initialHits']=[[b['nine'] for b in v['buttons']] for v in stages('nav','narrow-popup')]
out['narrow']['allVisited']=sum(len(set(v['visited']))==7 and v['opened'] and v['restored']==0 for v in out['slides'])
out['switches']=[r['prior']==r['next']for r in stages('journey','switch')]
out['menus']=dict(cases=len(stages('priority','priority')),frames=sum(len(r['frames']) for r in stages('priority','priority')),resizes=len(stages('resize','resizeMenu')))
if prefix=='c':
    required=dict(nav=2,scroll=2,pointer=2,target=2,mixed=2,stress=4,hold=2,journey=4,priority=4,resize=4,intent=2,**{'return':4})
    out['missingOrFailed']=[k for k,v in required.items() if out['tests'].get(k)!={'passed':v}]
    out['criticalSamplesPresent']=sum(len(out.get(k,{}).get('states',{})) for k in ('mixed-fine-zh','mixed-touch-zh'))==6 and len(cycles)==48 and len(transit)==288 and len(stay)==12 and len(frames)==96 and len(nav)==40 and len(keys)==52 and len(out['slides'])==4 and len(diffs)==8 and len(back)==24 and len(p)==6
    out['allChecksPassed']=bool(out['criticalSamplesPresent'] and not out['missingOrFailed'] and out['rapid']['transit']['boundsAndHits']==288 and out['wide']['misses']==0 and not out['wideReturn']['shifted'])
print(json.dumps(out,indent=2,ensure_ascii=False))
if prefix=='c' and not out['allChecksPassed']:sys.exit(1)
