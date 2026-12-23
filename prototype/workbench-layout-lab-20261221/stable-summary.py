"""Recompute scenario totals from two completed Playwright runs without reading links."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import json,sys,stat
from pathlib import Path
from collections import Counter

def rows(path):
    assert stat.S_ISREG(path.lstat().st_mode)
    return [json.loads(line) for line in path.read_text().splitlines()]

def summarize(root):
    scenarios={}
    groups={}
    for p in sorted(root.glob('joint-*.stability.jsonl')):
        key=p.name.split('.')[0]
        raw=rows(p)
        acts=raw[:-1]
        assert raw[-1]['action']=='film' and len(acts)==22
        data={r['stage']:r['data'] for r in rows(root/(key+'.jsonl'))}
        final=data['final']
        assert data['reopened']==final['final'] and not final['errors']
        assert len(final['cmds'])==len(final['acks'])==13
        receipts={r['commandId']:r for r in final['final']['receipts']}
        for a in final['acks']:
            assert a['status']==200 and receipts[a['id']]==a['value'].get('receipt',a['value'])
        assert len(set(c['commandId'] for c in final['cmds']))==13
        assert {a['id'] for a in final['acks']}=={c['commandId'] for c in final['cmds']}
        assert data['switch']['prior']==data['switch']['next']
        summary=[]
        for a in acts:
            frames=a['frames']
            assert len(frames)>=5 and all(f['id']==final['final']['cards'][0]['item'] for f in frames if f.get('id'))
            assert len({f['id'] for f in frames if f.get('id')})==1
            name=a['action']
            counts={k:v for k,v in a['metrics'].items() if k in ('LayoutCount','RecalcStyleCount','LayoutDuration','RecalcStyleDuration')}
            counts.update(a['delta'])
            counts.update(samples=len(frames),missFrames=a['missFrames'])
            for group in [name,'total']:
                groups.setdefault(group,Counter()).update(counts)
            images=[im for im in raw[-1]['images'] if a['started']<=im['at']<=a['ended']]
            summary.append(dict(action=name,counts=counts,stableTail=a['run'],switches=a['switches'],backslide=a['backslide'],
                finalWritesQuiet=a['writesQuiet'],imageCount=len(images),
                firstImage=images[0]['path'] if images else None,lastImage=images[-1]['path'] if images else None))
        faults=[f for r in raw for f in r['faults']]
        assert all('ResizeObserver loop' in f['message'] for f in faults)
        groups['total']['resizeErrors']+=len(faults)
        navs=[data[a]['now']['nav'] for a in ('draft-1-960','draft-7-960')]
        scenarios[key]=dict(segments=summary,faults=Counter(f['action'] or 'between' for f in faults),
            nav960=navs,center=[data[k]['dx'] for k in ('center','repeat-center')],
            y=[data[k]['dy'] for k in ('center','repeat-center')],zoom=[data[k]['flow']['zoom'] for k in ('center','repeat-center')],
            commands=13,images=len(raw[-1]['images']))
    assert len(scenarios)==4
    return dict(groups=groups,scenarios=scenarios,source=str(root))
if __name__=='__main__':
    print(json.dumps([summarize(Path(p)) for p in sys.argv[1:]],indent=2,ensure_ascii=False))
