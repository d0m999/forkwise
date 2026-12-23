"""对照与候选同一构建。独立重算五组按钮、动态分配、业务动作和相邻回归。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from playwright_counts import playwright_counts
from pathlib import Path
import json,stat,sys,itertools
root=Path(sys.argv[1])
devices=('fine','touch')
def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()
def rows(label,key,device=None):
    return [x['data'] for dev in ([device] if device else devices)
            for x in map(json.loads,read(root/('A-'+label)/('mixed-'+dev+'-zh.jsonl')).splitlines()) if x['stage']==key]
def get(label,key):return rows('final-'+label,key)
def result(label):
    log=read(root/('A-'+label)/'tests.log')
    return playwright_counts(log)
def hashes(name):
    return {s.split()[1]:s.split()[0] for s in read(root/(name+'.sha256')).splitlines()}
def hit(b,touch):
    return b['full'] and b['hits']==9 and not b['leak'] and (not touch or min(b['w'],b['h'])>=43.99)
groups='corner sweep width context focus selection neighbors state menu cost transition notice repeat actions create panel zoom matrix reselect manual target mixed edge empty'.split()
status={n:result(n)for n in ['final-'+g for g in groups]+['after-hint']}
refs={n:result('before-'+n)for n in ['cost','sweep','context','focus']}
assert refs==dict(cost={'passed':2},sweep={'passed':2},context={'failed':2},focus={'failed':2})
control,complete=hashes('control'),hashes('complete')
changed=sorted(n for n in control if control[n]!=complete.get(n))
assert changed==['joint-fit.ts','space-fit.ts']
assert all(complete[n]==v for n,v in hashes('final').items())
assert len(read(root/'complete-hashes.log').splitlines())==len(complete)
assert all(s.endswith(': OK')for s in read(root/'complete-hashes.log').splitlines())
out=dict(status=status,reference=refs,changed=changed,devices={},passed=False)
for dev in devices:
    def data(k,t):return rows(k,t,dev)
    def one(k,t):
        v,=data(k,t)
        return v
    def direct(v):return [[i for i,b in enumerate(g['buttons']) if hit(b,dev=='touch') and not b['effective']]for g in v['groups']]
    def cost(k):
        values=[]
        for r in data(k,'audit'):
            f=r['current']
            actions=direct(r['tools'])
            values.append(dict(size=f['screen'],canvas=f['canvas'],direct=actions,counts=list(map(len,actions))))
            trials=[x for x in data(k,'cost')if x['w']==f['screen'][0]]
            assert sorted(x['i']for x in trials)==[0,4,5,10]
            assert all(t['activated'] and hit(t['b'],dev=='touch') and t['moves']==[0] and
                (not t['opens'])==(t['i'] in actions[0]) and (t['i']==10 or not t['opens']) for t in trials)
        assert len(values)==len(data(k,'restored'))==6 and all(x['same']for x in data(k,'restored'))
        assert one(k,'writes')==[]
        return values
    before,after=cost('before-cost'),cost('final-cost')
    a,b=[data(side+'-sweep','share')for side in ['before','final']]
    assert len(a)==len(b)==47
    gains=[0]*5
    for i,(u,v) in enumerate(zip(a,b)):
        assert u['s']==v['s'] and u['valid'] and v['valid'] and v['phys'][1]==5 and v['phys'][4]==3
        assert u['direct']==direct(u['t']) and v['direct']==direct(v['t'])
        if i<6:
            assert before[i]['direct']==u['direct'] and after[i]['direct']==v['direct']
            assert before[i]['size']==after[i]['size']==v['s']
        for j,(old,new) in enumerate(zip(u['direct'],v['direct'])):
            assert set(old)<=set(new),(dev,v['s'],j)
            gains[j]+=len(new)-len(old)
    cuts=one('final-width','cuts')
    states=cuts['states']
    assert [w for w,k in states]==list(range(800,1281))
    edges=[w for (p,k),(w,n) in zip(states,states[1:]) if k!=n]
    assert cuts['widths']==edges
    prev=[[]]*5
    for w,s in states:
        cur=json.loads(s)[0]
        assert all(set(x)<=set(y)for x,y in zip(prev,cur)) and cur[3]==[0,1] and cur[4]==[0,1,2]
        prev=cur
    checks=data('final-width','boundary')
    widths={800,1280}|{w+i for w in edges for i in (-1,0,1)}
    assert sorted((x['w'],x['dir'])for x in checks)==sorted(itertools.product(widths,[1,-1])) and all(x['ok']for x in checks)
    oldFocus,newFocus=[data(side+'-focus','focusShare')for side in ['before','final']]
    assert len(oldFocus)==len(newFocus)==6 and [f['key']for f in oldFocus if not f['ok']]==['restored']
    assert oldFocus[-1]['target']['focus'] and not oldFocus[-1]['target']['hits']
    assert all(x['ok']and x['target']['ring']and x['scroll']==0 for x in newFocus)
    borrow=data('final-focus','borrow')
    give=data('final-focus','giveBack')
    assert len(borrow)==len(give)==(3 if dev=='touch' else 1)
    assert all(x['options']==11 and x['shown']==[0,0,0] and x['clear']for x in borrow)
    assert all(x['restored'] and x['back']['more']['focus']for x in give)
    cleared=data('final-selection','cleared')
    sel=data('final-selection','reselect')
    assert len(cleared)==len(sel)==4 and all(not any(x['empty'][2:4]) for x in cleared)
    assert all(x['returned'] and x['target'] and x['exact']for x in sel)
    base=one('before-context','directPin')
    pin,change,draft,end,db=[one('final-context',k)for k in ['directPin','pinned','draft','unpin','db']]
    assert not base['ready'] and not base['pin']['hits'] and pin['ready'] and not pin['group']['scroll'] and not pin['pin']['focus']
    assert db['initial']==db['end'] and not db['errors']
    card,=[c for c in db['initial']['cards'] if c['title']==draft['text']=='乙卡·正文与附件']
    assert change['selected']==card['item']['id'] and change['cardId']==card['id'] and change['body']['pin']==[card['id']]
    assert [p['cardId']for p in change['persisted']]==[card['id']] and not end['remaining']
    assert not end['turns'] and not draft['turns'] and hit(draft['join'],dev=='touch')
    assert all(p.endswith(('/context','/material-status'))for p in end['writes'])
    assert sum(p.endswith('/context')for p in end['writes'])==2
    assert [card['id']]in end['lookups'] and all(c in ([],[card['id']])for c in end['lookups'])
    out['devices'][dev]=dict(before=before,after=after,samples=len(b),added=gains,lost=0,edges=edges,
        widths=len(states),boundary=len(checks),focusBefore=sum(x['ok']for x in oldFocus),focusAfter=len(newFocus),
        returned=len(give),reselected=len(sel),context=dict(before=base['pin']['hits'],after=pin['pin']['hits'],
        draft=draft['text'],contextWrites=2,localChecks=len(end['lookups']),turns=end['turns'],remaining=end['remaining']))
for key in ['before','after']:
    out[key]=[sum(v)for v in zip(*(r['counts']for d in out['devices'].values()for r in d[key]))]
assert out['before']==[76,48,36,14,36] and out['after']==[76,48,44,24,36]
candidate=hashes('candidate')
assert candidate=={**complete,**hashes('corner')} and set(hashes('corner'))=={'shared-corner.spec.ts'}
assert {n for n in candidate if n.startswith('shared-')}=={'shared-'+k+'.spec.ts' for k in ['selection','context','focus','sweep','corner','width']}
assert sorted(read(root/'end-hashes.log').splitlines())==sorted(n+': OK'for n in candidate)
out['checkedFiles']=len(candidate)
corners={}
for dev in devices:
    sample=rows('final-corner','corner',dev)
    assert [s['key']for s in sample]==['free','occupied','returned']
    entry=[s['direct']for s in sample]
    assert entry==([2,1,2]if dev=='touch' else [2,2,2])
    assert all(s['stable'] and s['clear'] and s['adjacent']for s in sample)
    rec,=rows('final-corner','recover',dev)
    assert rec['pin']['focus'] and rec['pin']['ring'] and hit(rec['pin'],dev=='touch')
    corners[dev]=dict(direct=entry,tabScroll=rec['scroll'])
out['corner']=corners
def notices(group):
    a=get(group,'notice')
    return dict(total=len(a),failed=sum(not(d['stable']and d['ok']and d['presence']and d['layers']and
        all(l['inside']and not l['leak']and not l['over']for l in d['layers'])) for d in a))
notice={g:notices(g)for g in ['notice','transition','empty']}
hints=rows('after-hint','hint')
edges=get('edge','edge')
states=get('state','audit')
geometry=[]
for row in states:
    t=row['tools']
    if t['modal']:continue
    boxes=[g['box']for g in t['groups']]+[t[k]for k in ['nav','save','attribution']if t.get(k)]
    assert all(min(a['right'],b['right'])<=max(a['left'],b['left'])+.51 or min(a['bottom'],b['bottom'])<=max(a['top'],b['top'])+.51 for a,b in itertools.combinations(boxes,2))
    assert row['stable']and row['visible']and row['sameTools']and all(row['access'])
    geometry.append(t)
other=get('neighbors','pointer')
focus=get('neighbors','focus')
cycles=get('repeat','cycle')
db=get('create','committed')
activations=get('actions','activation')
panel=get('panel','panel')
panelHits=sum(hit(b,dev=='touch')for dev in devices for d in rows('final-panel','panel',dev)for b in d['panel']['groups'][0]['buttons'])
out.update(high=36,notice=notice,geometry=len(geometry),navPartial=sum(bool(t['projects']['partial']) for t in geometry),
    modal=sum(d['tools']['modal'] for d in states),returns=sum(d['restored']for d in get('state','return')),
    edges=len(edges),neighbors=sum(d['n']-len(d['missed'])for d in other),focus=sum(d['ok']for d in focus),
    cycles=sum(d['stable']and d['exact']and d['visible']for d in cycles),created=[d['commands']for d in db],
    panels=len(panel),panelHits=panelHits,activations=len(activations),switches=sum(d['indicated']for d in get('transition','switch')))
out['passed']=bool(all(v==dict(passed=2)for v in status.values()) and
    all(notice[g]==dict(total=n,failed=0)for g,n in [('notice',14),('transition',18),('empty',8)])
    and len(hints)==12 and all(d['sameView'] and d['sample']['titleHit']and all(h['inside']and not h['onCard']for h in d['sample']['hints'])for d in hints)
    and len(edges)==92 and all(x['valid']for x in edges) and sum(x['ok']for x in get('edge','focusEdge'))==14
    and len(geometry)==62 and out['returns']==18 and out['modal']==16
    and out['neighbors']==192 and out['focus']==len(focus)==336 and len(cycles)==out['cycles']==20
    and len(panel)>0 and panelHits==len(panel)*11 and all(d['stayed']for d in panel)
    and len(activations)==14 and all(d['contained']and d['more']['focus'] for d in activations) and out['switches']==4
    and len(db)==2 and all(d['commands'].count('thought.create')==2 and d['commands'].count('connector.create')==1 for d in db))
print(json.dumps(out,ensure_ascii=False,indent=2))
if not out['passed']:sys.exit(1)
