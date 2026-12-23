"""从原始浏览器记录复算，模态不计作可用按钮。缺组、只露一部分或丢失焦点均不放行。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from playwright_counts import playwright_counts
from pathlib import Path
import json,sys,stat
root=Path(sys.argv[1]);prefix=sys.argv[2]
def read(p):
    assert stat.S_ISREG(p.lstat().st_mode)
    return p.read_text()
def rows(label):
    return [json.loads(s) for p in sorted((root/('A-'+label)).glob('mixed-*.jsonl')) for s in read(p).splitlines()]
def stage(label,name):return [r['data']for r in rows(label) if r['stage']==name]
def source(task):return prefix+'-'+task if prefix!='ref' else 'reference'+('' if task=='limit' else '-'+task)
def frames(k):
    a=stage(source(k),'audit')
    for d in a:
        c=d['current'];t=d['tools']
        assert t['modal']==(c['screen'][0]<=520)
        assert d['visible']==(bool(c['inside'] and c['title'] and not c['blocked'] and len(c['entries'])==4 and
            {e['side'] for e in c['entries'] if e['ok']}=={'left','right','top','bottom'}))
        for g,n in zip(t['groups'],d['direct']):
            assert n==sum(b['full'] and b['hits']==9 and not b['leak'] for b in g['buttons'])
    return a
def summarize(a):
    active=[d for d in a if not d['tools']['modal']]
    def miss(d):
        t=d['tools'];c=d['current']
        return [k for k,ok in dict(card=d['visible'],stable=d['stable'],nav=c['pinned'] and (t['heading'] or {}).get('ok'),
            owner=c['selected']==1,divider=t['railMiss']==0,inventory=d['sameTools'] and
            [len(g['buttons']) for g in t['groups']]==[11,5,6,2,3],entry=all(d['access']),
            edit=bool(t['groups'][2]['buttons'] and t['groups'][2]['buttons'][0]['ok'])).items() if not ok]
    return dict(total=len(a),modal=len(a)-len(active),active=len(active),cardMiss=sum(not d['visible']for d in active),
        direct=sum(sum(d['direct'])for d in active),buttons=len(active)*27,initialRange=[min([sum(d['direct'])for d in active]or[0]),max([sum(d['direct'])for d in active]or[0])],
        failed=[dict(key=d['key'],size=d['current']['screen'],what=miss(d))for d in active if miss(d)])
allFrames=frames('limit')
base=summarize([d for d in allFrames if d['key'].startswith('cross')])
adj=summarize([d for d in allFrames if d['key'].startswith('adjacent')])
def group(name,k):return stage(source(name),k)
back=group('limit','return')
ptr=group('reach','pointer');focus=group('reach','focus')
menus=group('menu','menu')
def popup(d):
    if not d['opened']:return False
    n=7 if d['kind']=='card' else 4
    return (d['focused'] and d['closed'] and d['restored'] and sorted(d['seen'])==list(range(n)) and
      all(a['owner']==a['selected'] and a['visible'] and a['anchor']==9 and not a['outside'] and not a['blockers'] for a in d['samples']))
edit=group('zoom','edit')
logs={}
for f in sorted(root.glob('A-*/tests.log')):
    if f.parent.name.startswith('A-'+prefix+'-') or (prefix=='ref' and f.parent.name.startswith('A-reference')):
        logs[f.parent.name[2:]]=playwright_counts(read(f))
counts=dict(state=2,limit=2,menu=2,reach=2,zoom=2,matrix=2,manual=2,reselect=2,target=2,mixed=2)
missing=[s for s,n in counts.items() if logs.get(source(s))!={'passed':n}]
result=dict(tests=logs,checksMissingOrFailed=missing,original=base,adjacent=adj,comparisons=len(back),restored=sum(r['restored']for r in back),
    reach=dict(groups=len(ptr),expected=216,tested=sum(g['n']for g in ptr),reached=sum(g['n']-len(g['missed'])for g in ptr),
        missed=[g for g in ptr if g['missed'] or g['scroll']],moves=sum(len(g['moves'])-1 for g in ptr),focus=len(focus),focusOK=sum(v['ok']for v in focus),
        keyboardMiss=[(v['key'],v['i'],v['step'],v['j'])for v in focus if not v['ok']]),
    menus=len(menus),menuOK=sum(map(popup,menus)),edit=len(edit),editOK=sum(v['opened'] and v['restored']for v in edit),
    locks=group('menu','lock'),creation=group('menu','creation'),zoom=summarize(frames('zoom')),longPath=summarize(frames('matrix')),
    persisted={k:[(d['initial']==d['end'] and not d['errors'])for d in group(k,'db')]for k in ['limit','zoom','menu','reach','matrix','manual']})
result['passed']=(not missing and not any(g['failed'] for g in (base,adj,result['zoom'],result['longPath'])) and base['active']==38 and base['modal']==16
    and adj['active']==24 and result['restored']==len(back)==18 and result['reach']['reached']==216 and len(ptr)==40 and
    result['reach']['focusOK']==len(focus)==392 and result['menuOK']==len(menus)==16 and result['editOK']==len(edit)==12 and
    result['longPath']['active']==6 and all(t==[True,True]for t in result['persisted'].values()))
if prefix=='final':
    states=frames('state')
    result['state']=summarize(states)
    result['ariaDisabled']=[[(b[0],b[2]) for g in row for b in g if b[2]=='true']for row in group('state','inventory')]
    result['passed']=bool(result['passed'] and result['state']['active']==62 and not result['state']['failed'] and
        len(result['ariaDisabled'])==2 and len(group('state','return'))==18 and all(v['restored'] for v in group('state','return')))
print(json.dumps(result,indent=2,ensure_ascii=False))
if prefix=='final' and not result['passed']:sys.exit(1)
