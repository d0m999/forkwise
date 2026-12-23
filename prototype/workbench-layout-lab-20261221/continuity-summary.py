"""从每一组的浏览器记录和数据库回读独立核对两项隔离验证。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from playwright_counts import playwright_counts
from pathlib import Path
import json,sys,stat
root=Path(sys.argv[1])
def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()
def js(p):return json.loads(read(p))
def lines(p):return [json.loads(x)for x in read(p).splitlines()]
def group(g):return root/('A-'+g)
def result(g):
    return playwright_counts(read(group(g)/'tests.log'))
def rows(g,k):
    for f in sorted(group(g).glob('*-??.jsonl')):
        for r in lines(f):
            if r['stage']==k:yield r['data']
def data(g,k):return list(rows('final-'+g,k))
def hit(b):
    return b['hits']==9 and b['full'] and not b['leak'] and not b.get('effective')
def hashes(k):return {s.split()[1]:s.split()[0]for s in read(root/(k+'.sha256')).splitlines()}
base=hashes('base')
candidate=hashes('final')
assert sorted(k for k in base if base[k]!=candidate.get(k))==['joint-fit.ts']
assert set(candidate)-set(base)=={'continuity-'+k+'.spec.ts'for k in ('press','edit','card','focus','stress')}
assert sorted(read(root/'final-hashes.log').splitlines())==sorted(k+': OK' for k in candidate)
checks={k:result('final-'+k)for k in 'press card focus edit journey menu mixed target geometry sweep context corner transition neighbors edge panel create'.split()}
checks['shared-focus']=result('final-shared-focus')
assert all(r=={'passed':4 if n in ('journey','menu','geometry') else 2}for n,r in checks.items()),checks
out=dict(checks=checks,total=sum(d['passed']for d in checks.values()),candidateFiles=len(candidate),passed=False)
def focus(g):
    a=list(rows(g+'-focus','held'))
    b=list(rows(g+'-card','cardFocus'))
    return dict(held=len(a),heldOK=sum(x['ok']and x['pin']['ring']and hit(x['pin'])for x in a),
        card=len(b),cardOK=sum(x['ok']and hit(x['button'])for x in b),blur=sum(bool(x['log'] and any(e[0]=='focusout'and e[2]for e in x['log'])) for x in a))
old,new=focus('ref'),focus('final')
assert old['held']==32 and old['card']==18,old
assert result('ref-focus')==result('ref-card')=={'failed':2}
assert result('control-press')=={'failed':1,'passed':1} and result('control-edit')=={'passed':2}
assert old['cardOK']<18 and old['blur'] and new==dict(held=32,heldOK=32,card=18,cardOK=18,blur=0)
for g in ('focus','card','press'):
    assert data(g,'writes')==[[],[]]
    assert all(d['initial']==d['end'] and not d['errors'] for d in data(g,'db'))
controls=list(rows('control-press','press'))
wrong=[x for x in controls if '移动' in x['active']]
press=data('press','press')
assert len(controls)==len(press)==10 and len(wrong)==2 and all(x['ok']and x['trusted']for x in press)
blocked=[x for x in press if x['raw'][0]['blocked']]
assert len(blocked)==2 and all(x['raw'][0]['target']=='移动' and x['raw'][0]['kind']=='touch' for x in blocked)
assert sum(x['stayed']for x in press)==6 and all(('卡片'in x['active'])==x['stayed']and '移动'not in x['active']for x in press)
assert len(data('edit','editor'))==14 and all(d['e']['focus']and d['e']['range']==[0,2]and not d['e']['lost']and d['e']['hit']for d in data('edit','editor'))
saves=data('edit','editSave')
assert len(saves)==2 and all(d['end']==d['reopened']and d['status']==200 and d['writes']==['POST /api/mapping/execute']and not d['errors']for d in saves)
out['continuity']=dict(before=old,after=new,misdirectedBefore=len(wrong),misdirectedAfter=0,blocked=len(blocked),activated=6,cancelled=4,editor=14,reopened=2)
def layers(label):
    vals=[]
    for f in sorted(group(label).glob('joint-*-??.jsonl')):
        r={e['stage']:e['data']for e in lines(f)}
        frames=r['layers']
        assert frames
        bad=[x for x in frames if not x['layers']or 'Unique'not in x['layers'][0]['text'] or len(x['lines'])<2 or
            any(l['decision']not in ['fit','compact']or l['conflicts'] for l in x['layers'])]
        history={s:dict(count=len(v['joint']),hits=sum(bool(x['conflicts'])for x in v['joint']))for s,v in r.items()if s=='undone'or s in ['history-'+str(i)for i in range(4)]}
        vals.append(dict(key=f.stem,frames=len(frames),bad=len(bad),height=frames[-1]['layers'][0]['box']['height'],history=history))
    return vals
out['overlays']={g:layers(g)for g in ['final-journey','final-geometry']}
for k,rowsByLang in out['overlays'].items():
    assert len(rowsByLang)==4 and not any(d['bad']for d in rowsByLang)
    for d in rowsByLang:
        assert len(d['history'])==(5 if k=='final-geometry'else 1)
        assert all(e['count']and not e['hits']for e in d['history'].values()),(k,d)
journey=js(root/'journey.json')[0]
geometry=js(root/'geometry.json')
assert geometry['geometryGate']
assert all(len(s['segments'])==22 and all(a['finalWritesQuiet']for a in s['segments'])for s in journey['scenarios'].values())
total=journey['groups']['total']
assert not total.get('resizeErrors')
track=[x for f in group('final-journey').glob('*.stability.jsonl')for a in lines(f)for x in a.get('frames',[])]
miss=[f for f in track if f['misses']]
assert len(track)==total['samples'] and len(miss)==total['missFrames']
assert not any(f['edit'] or f.get('id') in f['selected'] for f in miss)
drag=data('journey','drag')
assert len(drag)==16 and sum(d['cancel']for d in drag)==8
for d in drag:
    assert d['preview']==d['prior'] and d['widths'][-1]==d['start']-32
    assert d['final']==(d['start']if d['cancel']else d['start']-32)
    if d['cancel']:assert d['after']==d['prior']
    elif d['sel']=='.chat-divider':assert d['after'][0]['width']==d['final'] and d['after'][2]==d['prior'][2]+1
    else:assert str(d['final'])in d['after'][1]
out['journey']=dict(segments=88,frames=len(track),inactiveMiss=len(miss),activeMiss=0,drags=len(drag),reopened=4,commands=52)
out['geometry']=dict(summary=geometry['summary'],maxError=geometry['maxError'])
cycles=data('menu','stress-open')
assert len(cycles)==48
for c in cycles:
    assert len(c['transit'])==6 and c['open']['writes']==c['quiet']['writes']
    for f in [*c['transit'],c['open'],c['quiet']]:
        a=f['audit']
        assert a['owner'] and a['owner']==a['selected'] and a['ok']and not a['blockers'] and not a['outside']
        assert f['last']and a['anchor']==9 and len(a['buttons'])==4 and all(b['nine']==9 for b in a['buttons'])
        assert f['card']==f['quick']==[True]*5 and f['menu']==[True]*4
for f in group('final-menu').glob('joint-*-??.jsonl'):
    r={e['stage']:e['data']for e in lines(f)}
    v=r['final']
    assert not v['errors'] and r['reopened']==v['final']
    receipts={a['commandId']:a for a in v['final']['receipts']}
    assert len(v['acks'])==len(v['cmds'])==8 and len({a['id']for a in v['acks']})==8
    assert {a['id']for a in v['acks']}=={c['commandId']for c in v['cmds']}
    assert all(a['status']==200 and receipts[a['id']]==a['value'].get('receipt',a['value'])for a in v['acks'])
out['menu']=dict(cycles=48,transit=288,opened=48,quiet=48,commands=32)
for f in group('final-mixed').glob('mixed-*.jsonl'):
    r={e['stage']:e['data']for e in lines(f)}
    a=r['cardAudit']
    assert a['ok'] and a['owner']==a['selected'] and r['chooser-direct']['opened']
    ack=r['reopened']
    assert ack['after']==r['saved'] and ack['status']==200 and ack['bytes']=='仅用于布局试验。\n' and not ack['errors']
assert len(data('mixed','reopened'))==2
pas=data('target','passive')
assert all(x['before']==x['after'] and x['selection']['cards']==x['next']['cards'] and x['selection']['lines']==x['next']['lines']for x in pas)
assert len(data('target','owner'))==8 and len(data('target','editing'))==2
out['mixed']=dict(attachments=2,passive=len(pas),owners=8)
sweep=data('sweep','share')
assert len(sweep)==94 and all(d['valid']for d in sweep)
for dev in ('fine','touch'):
    label='mixed-'+dev+'-zh.jsonl'
    prior=[r['data']for r in lines(group('final-sweep')/label)if r['stage']=='share']
    assert len(prior)==47
    assert all(x['direct'][3]==[0,1] for x in prior)
neighbors=data('neighbors','pointer')
focusSteps=data('neighbors','focus')
assert len(neighbors)==48 and sum(x['n']for x in neighbors)==192 and not any(x['missed']for x in neighbors)
assert len(focusSteps)==336 and all(x['ok']for x in focusSteps)
edge=data('edge','edge')
assert len(edge)==92 and all(x['valid']for x in edge)
assert len(data('edge','focusEdge'))==14 and all(x['ok']for x in data('edge','focusEdge'))
assert len(data('shared-focus','focusShare'))==12 and all(x['ok']for x in data('shared-focus','focusShare'))
assert len(data('shared-focus','giveBack'))==4 and all(x['restored'] for x in data('shared-focus','giveBack'))
assert len(data('corner','corner'))==6 and all(x['clear']and x['adjacent']and x['stable']for x in data('corner','corner'))
unpin=data('context','unpin')
assert len(unpin)==2 and all(not x['remaining']and not x['turns']for x in unpin)
assert len(data('transition','notice'))==18 and all(x['ok']and x['stable']for x in data('transition','notice'))
assert len(data('create','committed'))==2 and all(x['commands'].count('thought.create')==2 and x['commands'].count('connector.create')==1 for x in data('create','committed'))
panels=data('panel','panel')
assert len(panels)==9 and all(x['stayed'] and len(x['panel']['groups'][0]['buttons'])==11 and all(hit(b)for b in x['panel']['groups'][0]['buttons']) for x in panels)
out['adjacent']=dict(sweep=94,neighbors=192,keyboard=336,edges=92,menuReturn=4,panels=9,placements=18,turns=0,createdCards=4,createdLines=2)
out['passed']=True
print(json.dumps(out,ensure_ascii=False,indent=2))
