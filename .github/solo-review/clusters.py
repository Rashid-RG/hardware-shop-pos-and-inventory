"""Synthetic rehearsal. Accepts no existing database, backup, recovery key or account."""
from contextlib import contextmanager
from pathlib import Path
import hashlib, os, secrets, shutil, socket, subprocess as sp, sys, tempfile

here = Path(__file__).resolve().parent
project = here.parents[1]
if not __debug__ or len(sys.argv) != 1:
    raise SystemExit('Assertions and a parameter-free launch required')
for name in ('DATABASE_URL','ARS_RUNTIME_ROOT','PGSERVICE','PGHOST','PGPASSWORD','PGDATA'):
    # PowerShell on newer hosted images can leave an empty process variable.
    # No inherited PostgreSQL setting is forwarded to a child process.
    if os.environ.get(name):
        raise SystemExit('Refusing external setting '+name)
if sys.platform == 'win32':
    if (os.getenv('GITHUB_ACTIONS'),os.getenv('RUNNER_ENVIRONMENT'),os.getenv('GITHUB_REF')) != (
            'true','github-hosted','refs/heads/codex/ars-solo-review-rehearsal-test'):
        raise SystemExit('Use disposable hosted Windows only')
elif sys.platform != 'linux' or os.getenv('ARS_SYNTHETIC_ONLY') != 'yes':
    raise SystemExit('Explicit local synthetic test required')
if any((project/n).exists() for n in ('.env','.env.local')):
    raise SystemExit('Refusing a configured application')
tools = {n:shutil.which(n) for n in ('node','pg_ctl','initdb','pg_restore','pg_dump','createdb','psql')}
if not all(tools.values()):
    raise SystemExit('PostgreSQL tools required')
env = {k:v for k,v in os.environ.items() if k.upper() in (
    'PATH','HOME','TEMP','TMP','USERPROFILE','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','LOCALAPPDATA','APPDATA','SYSTEMDRIVE')}
def call(tool,*args,extra=None,capture=False,cwd=project):
    return sp.run([tools[tool],*args],env={**env,**(extra or {})},cwd=cwd,check=True,timeout=180,
                  stdout=sp.PIPE if capture else None,text=True).stdout

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

@contextmanager
def sandbox():
    prefix='ars-fictional-only-'
    if sys.platform!='win32':
        with tempfile.TemporaryDirectory(prefix=prefix) as tmp:
            yield Path(tmp).resolve()
        return
    # Windows initdb runs with a restricted token. Inherit the hosted runner's
    # temporary workspace permissions instead of a user-profile temp ACL.
    parent=Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    folder=parent/(prefix+secrets.token_hex(16))
    folder.mkdir()
    try:
        yield folder
    finally:
        shutil.rmtree(folder)

with sandbox() as root:
    dump=root/'synthetic.dump'
    fingerprints=root/'comparison.json'
    used=set()
    def stopped():
        assert not (root/'source'/'postmaster.pid').exists()
        status=sp.run([tools['pg_ctl'],'-D',root/'source','status'],env=env,timeout=15,stdout=sp.DEVNULL)
        assert status.returncode==3
    def cluster(label,prior=None):
        directory=root/label
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=str(sock.getsockname()[1])
        assert int(port)>1024 and port not in used|{'5432','5433','5434'}
        used.add(port)
        password=secrets.token_hex(32)
        pwfile=root/(label+'.pw')
        pwfile.write_text(password+'\n',encoding='ascii')
        auth={'PGPASSWORD':password}
        address=['-h','127.0.0.1','-p',port,'-U','postgres','-w']
        db='hardware_pos_ci'
        call('initdb','-D',directory,'-U','postgres','-A','scram-sha-256','--pwfile',pwfile,'-E','UTF8','--no-locale',capture=True)
        pwfile.unlink()
        options='-h 127.0.0.1 -p '+port
        if os.name!='nt':
            options+=' -c unix_socket_directories='
        try:
            call('pg_ctl','-D',directory,'-l',root/(label+'.log'),'-o',options,'-w','start')
            call('createdb',*address,db,extra=auth)
            ident=call('psql',*address,'-d',db,'-XAt','-v','ON_ERROR_STOP=1','-c',
                       'SELECT system_identifier FROM pg_control_system()',extra=auth,capture=True).strip()
            assert ident.isdigit()
            if label=='copy':
                stopped()
                assert prior[0]!=ident and digest(dump)==prior[1] and digest(fingerprints)==prior[2]
                call('pg_restore',*address,'-d',db,'--single-transaction','--no-owner','--no-acl','--exit-on-error',dump,extra=auth)
                stopped()
            call('node','--import','tsx',here/'transactions.mjs',extra={
                'SOLO_ROLE':label,'SOLO_PORT':port,'SOLO_PASSWORD':password,'SOLO_CLUSTER':ident,
                'SOLO_ROOT':str(root),'JWT_SECRET':secrets.token_hex(32),'NODE_ENV':'test'})
            if label=='source':
                call('pg_dump',*address,'-Fc','-f',dump,db,extra=auth)
                return (ident,digest(dump),digest(fingerprints))
            stopped()
            assert digest(dump)==prior[1] and digest(fingerprints)==prior[2]
        finally:
            if (directory/'postmaster.pid').is_file():
                call('pg_ctl','-D',directory,'-m','fast','-w','stop')
    original=cluster('source')
    stopped()
    print('PASS fictional source stopped before copy starts',flush=True)
    cluster('copy',original)
    stopped()
    print('PASS original stayed stopped and synthetic archive stayed unchanged')
