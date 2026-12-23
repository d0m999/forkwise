"""独立布局实验。只生成临时源码，不写正式包或数据库。"""
from pathlib import Path
import gzip,hashlib,json,os,re,shutil,stat,subprocess as sp,sys,tempfile
if not __debug__:
    sys.exit('布局实验依赖完整断言，请关闭 Python 优化模式')
os.umask(0o077)
lab=Path(__file__).resolve().parent
root=lab.parents[1]
def git(*args):return sp.check_output(['git',*args],cwd=root)
def digest(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def regular(f):
    s=f.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1:raise ValueError(f)
    return f
def ident(f):
    st=f.lstat()
    if stat.S_ISLNK(st.st_mode):return dict(link=os.readlink(f))
    regular(f)
    return dict(mode=oct(st.st_mode),sha256=digest(f),size=st.st_size)
def protected():
    paths=[Path(shutil.which(tool)).resolve() for tool in ['node','npm','python3']]
    # 实验使用模拟服务；本机安装了 Codex 时才核对其可执行文件。
    if codex := shutil.which('codex'):
        paths.append(Path(codex).resolve())
    paths+=list((Path.home()/'.codex/packages/standalone/current/bin').resolve().glob('codex*'))
    paths+=list((Path.home()/'Library/Caches/ms-playwright').glob('chromium_headless_shell-1194/chrome-mac/headless_shell'))
    paths+=[(root/'frontend/node_modules/.bin'/k).resolve() for k in ['vite','playwright','tsc']]
    paths+=[(root/'backend/node_modules/.bin/tsc').resolve()]
    paths+=[root/p for p in ['prototype/agent-chat-20261219/visual-board.html','frontend/package.json','frontend/package-lock.json','backend/package.json','backend/package-lock.json']]
    paths+=[root/p for p in git('diff','HEAD','--name-only').decode().splitlines()]
    return dict(head=git('rev-parse','HEAD').decode().strip(),index=hashlib.sha256(git('ls-files','-s')).hexdigest(),files={str(k):ident(k) for k in paths if k.exists()})
def dump(f,value):f.write_text(json.dumps(value,indent=2,ensure_ascii=False)+'\n')
def run(cmd,base,log):
    with log.open('w') as out:
        r=sp.run(cmd,cwd=base,stdout=out,stderr=sp.STDOUT,env=env)
        if log.name=='tests.log':
            print(f'\n实验进程退出码：{r.returncode}',file=out)
    print(log, r.returncode,flush=True)
    if r.returncode: print(log.read_text()[-1800:],flush=True)
    return r.returncode
def measures(d):
    files={}
    for path in sorted(d.rglob('*')):
        st=path.lstat()
        if stat.S_ISDIR(st.st_mode):continue
        v=ident(path)
        if 'link' not in v:v.update(gzip=len(gzip.compress(path.read_bytes(),9,mtime=0)))
        files[str(path.relative_to(d))]=v
    return files
def prepare_workspace(base):
    evidence=root/'backend/artifacts'/base.name
    evidence.mkdir(mode=0o700,parents=True)
    dump(evidence/'before.json',protected())
    dump(base/'owner.json',dict(root=str(root),uid=os.getuid(),id=base.name))
    for d in ['home','tmp','cache']: (base/d).mkdir()
    paths=git('ls-files','-z','assets/brand/forkwise-basic-kit/01-logos/logo-mark.svg', 'backend/tests/helpers.ts','frontend','backend/src','backend/scripts','backend/drizzle','backend/tests/fixtures','backend/package.json','backend/package-lock.json','backend/tsconfig.json','backend/tsconfig.build.json','prototype/open-canvas-r2-20261011/vendor').decode().strip('\0').split('\0')
    manifest={}
    for p in paths:
        src=regular(root/p)
        dest=base/'input'/p
        dest.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(src,dest)
        manifest[p]=digest(src)
    dump(evidence/'input.json',manifest)
    for group in ['A','B','C','B0']:
        dst=base/group
        shutil.copytree(base/'input',dst)
        for helper in ('layout-projects.ts','layout-gesture.ts'):
            shutil.copyfile(regular(lab/helper),dst/'frontend/tests'/helper)
        for k in ['frontend','backend']:(dst/k/'node_modules').symlink_to(root/k/'node_modules',target_is_directory=True)
def checked_workspace(base):
    if base.parent != Path('/private/tmp') or not base.name.startswith('fw-layout-'):
        raise ValueError(f'不在实验临时目录内：{base}')
    entry=base.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(f'实验根目录类型或用户不符：{base}')
    if json.loads(regular(base/'owner.json').read_text()) != dict(root=str(root),uid=os.getuid(),id=base.name):
        raise ValueError(f'实验目录归属不符：{base}')
    return root/'backend/artifacts'/base.name

action=sys.argv[1]
if action=='init':
    base=Path(tempfile.mkdtemp(prefix='fw-layout-',dir='/private/tmp'))
    try:
        prepare_workspace(base)
        print(base,flush=True)
    except BaseException:
        # 外层 EXIT 清理在 init 成功返回后才生效。
        shutil.rmtree(base)
        raise
    sys.exit()
base=Path(sys.argv[2])
evidence=checked_workspace(base)
env=dict(PATH=os.environ['PATH'],HOME=str(base/'home'),TMPDIR=str(base/'tmp'),PLAYWRIGHT_BROWSERS_PATH=str(Path.home()/'Library/Caches/ms-playwright'),LANG='en_US.UTF-8',CI='1',npm_config_cache=str(base/'cache'),npm_config_update_notifier='false',npm_config_audit='false',npm_config_fund='false')
if action=='deps':
    d=base/'C'
    for f in ['package.json','package-lock.json']:
        if not (lab/f).is_file():sys.exit(f'缺少实验依赖文件 {f}，已停止安装')
        shutil.copyfile(regular(lab/f),d/f)
    if run(['npm','ci','--ignore-scripts','--legacy-peer-deps','--no-audit','--no-fund'],d,evidence/'install.log'):sys.exit(1)
    for name in ['react','react-dom','@types']:(d/'node_modules'/name).symlink_to(root/'frontend/node_modules'/name)
    dump(evidence/'packages.json',{k:dict(version=v.get('version'),license=v.get('license'),integrity=v.get('integrity')) for k,v in json.loads((d/'package-lock.json').read_text())['packages'].items() if k})
elif action=='close':
    events=[]
    for folder in evidence.iterdir():
        if not folder.is_dir():continue
        log=folder/'resources.jsonl'
        batch=[json.loads(x) for x in regular(log).read_text().splitlines()] if log.exists() else []
        if (folder/'tests.log').exists() and not {'allocate-directory','server-spawn'} <= {x['event'] for x in batch}:
            raise RuntimeError(f'缺少浏览器批次的资源回执：{folder.name}')
        events.extend(batch)
    def select(kind,k):return [x[k] for x in events if x['event']==kind]
    dirs=select('allocate-directory','directory')
    pids=select('server-spawn','pid')
    if sorted(dirs)!=sorted(select('directory-reclaimed','directory')) or sorted(pids)!=sorted(select('server-closed','pid')):
        raise RuntimeError('实验目录或服务的回收回执不完整')
    if any(os.path.lexists(d) for d in dirs):
        raise RuntimeError('实验目录尚未回收')
    for pid in pids:
        try:os.kill(pid,0)
        except ProcessLookupError:continue
        raise RuntimeError(pid)
    if any((base/'tmp').glob('forkwise-*')):
        raise RuntimeError('临时工作台尚未回收')
    links={}
    for path in base.rglob('*'):
        st=path.lstat()
        if stat.S_ISLNK(st.st_mode):links[str(path.relative_to(base))]=os.readlink(path)
        if stat.S_ISREG(st.st_mode) and st.st_nlink!=1:raise RuntimeError(path)
    shutil.rmtree(base)
    after=protected()
    dump(evidence/'after.json',after)
    same=after==json.loads((evidence/'before.json').read_text())
    dump(evidence/'cleanup.json',dict(services=len(pids),directories=len(dirs),links=links,protected=same,removed=not os.path.lexists(base)))
    if not same or os.path.lexists(base):
        raise RuntimeError('实验前后保护核验或目录回收失败，请检查 cleanup.json')
else:
    g=sys.argv[3]
    if g not in ['A','B','C','B0']:raise ValueError(f'未知实验组：{g}')
    d=base/g
    front=d/'frontend'
    out=evidence/(g+'-'+sys.argv[4])
    out.mkdir()
    if action=='build':
        if g!='A':
            shutil.copytree(base/'input/frontend/src',front/'src',dirs_exist_ok=True)
            sp.run([sys.executable,str(lab/'regions.py'),str(front)],check=True)
        if g=='B0':
            # 只撤去实验本身添加的字号、行高和组件内间距调整。区域之间的沟槽保持不变。
            css=front/'src/regions.css'
            css.write_text(re.sub(r'(?<![-\w])(?:font-size|line-height|gap|padding(?:-inline)?|margin):[^;{}]+;', '', css.read_text()))
        if g=='C':sp.run([sys.executable,str(lab/'components.py'),str(front)],check=True)
        files={str(p.relative_to(front)):ident(p) for p in sorted((front/'src').rglob('*')) if not stat.S_ISDIR(p.lstat().st_mode)}
        dump(out/'sources.json',files)
        dump(out/'lab.json',measures(lab))
        if run(['npm','run','build:workspace'],d/'backend',out/'build.log'):sys.exit(1)
        dump(out/'dist.json',measures(front/'dist'))
        dump(out/'build.json',json.loads((d/'backend/dist/workspace/build-info.json').read_text()))
    elif action=='test':
        for p in lab.glob('*.spec.ts'):shutil.copyfile(p,front/'tests'/p.name)
        dump(out/'lab.json',measures(lab))
        env.update(FORKWISE_ISSUE10_RESOURCE_LOG=str(out/'resources.jsonl'),LAB_OUT=str(out),LAB_VARIANT=g)
        cmd=['node','node_modules/@playwright/test/cli.js','test','--workers=2','--timeout=110000','--output='+str(out/'pw'),*sys.argv[5:]]
        if sys.argv[4]=='behavior':
            expected=regular(lab/'behavior.txt').read_text().splitlines()
            if len(set(expected))!=22 or len(expected)!=22:
                sys.exit('行为清单必须包含 22 个不同用例')
            cmd.extend('tests/'+re.escape(f)+'$' for f in sorted({line.split(' › ')[0] for line in expected}))
            listing=out/'collected.log'
            if run(cmd if '--list' in cmd else [*cmd,'--list'],front,listing):sys.exit(1)
            collected=[re.sub(r':\d+:\d+ › ', ' › ', line.strip(), count=1)
                       for line in listing.read_text().splitlines() if ' › ' in line]
            if sorted(collected)!=sorted(expected):
                sys.exit(f'行为用例收集不完整：实收 {len(collected)}/22，缺少 {sorted(set(expected)-set(collected))}')
            if '--list' in sys.argv[5:]:sys.exit()
        if '--list' in cmd:sys.exit(run(cmd,front,out/'collected.log'))
        result=run(cmd,front,out/'tests.log')
        if sys.argv[4]=='behavior' and not result:
            from playwright_counts import playwright_counts
            counts=playwright_counts((out/'tests.log').read_text())
            if counts!={'passed':len(expected)}:
                sys.exit(f'行为用例未全部通过：{counts}')
        sys.exit(result)
    else:raise ValueError(action)
