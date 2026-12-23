"""Read the priority and resize probes. Retain independent negative controls."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import json,runpy,sys,stat
from playwright_counts import playwright_counts
from collections import Counter
from pathlib import Path
base=runpy.run_path(str(Path(__file__).with_name('compact-summary.py')))
events=base['events']
def check(root,prefix='A-'):
    counts=Counter()
    faults=Counter()
    detail={}
    dims={(800,480),(800,482),(801,481),(816,500),(832,520),(832,480),(800,520),(800,481)}
    keys={'joint-'+device+'-'+lang for device in ('fine','touch') for lang in ('en','zh')}
    suites=['priority','resize','menu']
    suites.append('portals')
    for suite in suites:
        folder=root/(prefix+suite)
        assert {f.stem for f in folder.glob('joint-*-??.jsonl')}==keys
        status=playwright_counts(base['read'](folder/'tests.log'))
        if status!={'passed':4}:faults[suite+'Run']+=1
        for key in sorted(keys):
            rows=events(folder/(key+'.jsonl'))
            data=dict(rows)
            final=data['final']
            assert not final['errors'] and final['final']==data['reopened']
            receipts={r['commandId']:r for r in data['reopened']['receipts']}
            assert len(final['cmds'])==len(final['acks'])==8
            assert [c['type'] for c in final['cmds']].count('history.undo')==1
            assert {c['commandId'] for c in final['cmds']}=={a['id'] for a in final['acks']}
            assert all(a['status']==200 and receipts[a['id']]==a['value'].get('receipt',a['value']) for a in final['acks'])
            counts['reopenAfterUndo']+=1
            if suite=='priority':
                cases=[v for s,v in rows if s=='priority']
                assert len(cases)==16 and {(v['width'],v['height'],v['lines']) for v in cases}=={(*d,i)for d in dims for i in (1,2)}
                for v in cases:
                    counts['menuCases']+=1
                    counts['pointerCases']+=int(v['pointer'])
                    frames=v['frames']
                    assert len(frames)>=5
                    before=v['before']
                    for phase in ('before','during','after'):
                        view=v[phase]
                        for idx,indices in [(1,range(5)),(2,[0]),(3,[0,1])]:
                            for index in indices:
                                b=view['panes'][idx]['buttons'][index]
                                if not b['full'] or b['hits']!=9 or b['textLeak']:faults['priorityButton']+=1
                        if view['railMiss'] or view['issues'] or not view['pinned'] or view['flow']!=before['flow'] or view['nav']!=before['nav']:
                            faults['regions']+=1
                    for g,h in zip(before['panes'],v['after']['panes']):
                        if any(g[k]!=h[k] for k in ['box','scroll','max']):faults['restore']+=1
                    if not v['after']['panes'][1]['buttons'][4]['focus']:faults['focusReturn']+=1
                    for f in frames:
                        counts['frames']+=1
                        counts['place_'+str(f.get('place'))]+=1
                        if f['box']!=frames[-1]['box']:faults['moveFrames']+=1
                        if f['blockers'] or f['outside']:faults['overlap']+=1
                        if f['protectedHits']!=[True]*5:faults['titleOrEntry']+=1
                        if sum(b['focus'] for b in f['buttons'])!=1:faults['menuFocus']+=1
                        for b in f['buttons']:
                            counts['hits']+=b['hit']
                            if b['hit']!=9 or b['leak'] or b['box'][3]<(44 if 'touch' in key else 32):faults['menuItem']+=1
                    if len({f['writes'] for f in frames})!=1:counts['casesWithWritesWhileOpen']+=1
                if 'touch' in key:
                    assert len([s for s,v in rows if s=='viewChange'])==2
                    for n in (1,2):
                        for stage in ['swiped','direct']:
                            view=data[f'compact-{n}-{stage}']
                            b=view['panes'][1]['buttons']
                            if not b[4]['focus'] or not all(q['full'] and q['hits']==9 for q in b):faults['swipe']+=1
                        counts['mixedInput']+=1
                detail[key]=dict(views=[v for s,v in rows if s=='viewChange'],
                    barBounds=[p['box'] for p in data['compact-2-start']['panes']])
            if suite=='resize':
                cases=[v for s,v in rows if s=='resizeMenu']
                assert len(cases)==10
                for v in cases:
                    counts['lockedStates']+=1
                    b=v['detail']
                    if b['avoid'] or b['hits']!=[9]*4 or b['active']!=(v['width']!=1440):faults['resizeConflict']+=1
                    if v['width']==1440:detail[key]['wideMenu']=b['box']
            if suite=='portals':
                cases=[v for s,v in rows if s=='portals']
                assert len(cases)==8
                for v in cases:
                    counts['entryStates']+=1
                    assert len(v['entries'])==4
                    for b in v['entries']:
                        counts['entryChecks']+=1
                        if not b['ok']:faults['entryMiss']+=1
                        if b['rect']['left']<v['nav']['right'] and b['rect']['right']>v['nav']['left'] and b['rect']['top']<v['nav']['bottom'] and b['rect']['bottom']>v['nav']['top']:
                            faults['entryOverNav']+=1
    out={p.stem+'-'+str(r['lines']):[b['hits'].count('self') for b in r['items']]
         for p in sorted((root/(prefix+'menu')).glob('joint-*-??.jsonl')) for s,r in events(p) if s=='menuAudit'}
    assert len(out)==8 and all(len(x)==4 for x in out.values())
    if any(min(v)!=9 for v in out.values()):faults['originalMenu']+=1
    return dict(gate=not faults,counts=counts,faults=faults,details=detail,menu=out)

def extended(root,prefix):
    result=check(root,prefix)
    cases={}
    for name in ('priority','resize','portals','menu','keyboard','gestures','edges','geometry','journey','focus'):
        count=2 if name=='focus' else 4
        raw=base['read'](root/(prefix+name)/'tests.log')
        assert playwright_counts(raw)=={'passed':count}, name
        cases[name]=count
    result['tests']=cases
    result['regression']={k:base['panes'](root/(prefix+k),k)['counts'] for k in ['keyboard','gestures','edges']}
    keyboard,gestures,edges=result['regression'].values()
    assert keyboard['keyStops']==352 and keyboard['restoredVisible']==8
    assert edges['boundaries']==64 and gestures['reachable']==192 and gestures['locks']==8
    for counts in result['regression'].values():
        assert not any(counts[n] for n in ('outerScroll','partial','covered','textLeak','hiddenFocusSamples'))
    for key in ('joint-touch-zh','joint-touch-en'):
        records=events(root/(prefix+'focus')/(key+'.jsonl'))
        data=dict(records)
        assert 'enter' not in data and data['reopened']==data['final']['final']
        assert data['compact-1-unlocked']['panes'][1]['buttons'][0]['hits']==9
    geo=runpy.run_path(str(Path(__file__).with_name('geometry-summary.py')))['summary'](root/(prefix+'geometry'))
    assert geo['geometryGate'] and geo['summary']['dragChecks']==32 and geo['summary']['tabStops']==36
    result['geometry']=dict(summary=geo['summary'],maxError=geo['maxError'])
    journey=runpy.run_path(str(Path(__file__).with_name('stable-summary.py')))['summarize'](root/(prefix+'journey'))
    result['journey']=journey['groups']['total']
    assert not result['journey']['resizeErrors']
    return result
if __name__=='__main__':
    result=(extended if '--all' in sys.argv else check)(Path(sys.argv[1]), next((v for v in sys.argv[2:] if v!='--all'),'A-'))
    print(json.dumps(result,indent=2))
    if not result['gate']:sys.exit(1)
