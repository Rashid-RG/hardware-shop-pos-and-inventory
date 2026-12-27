import tempfile,os,sys,time,shutil,subprocess,json
from pathlib import Path
from database import Pilot,DB,VOLUME,NAME,save,must,checksum
if sys.platform!='linux' or os.getenv('RUNNER_ENVIRONMENT')!='github-hosted' or os.getenv('GITHUB_ACTIONS')!='true':raise RuntimeError('Only GitHub-hosted Linux fixtures.')
def run(*args):return subprocess.check_output(args,text=True).strip()
context=run('docker','context','show')
endpoint=json.loads(run('docker','context','inspect',context))[0]['Endpoints']['docker']['Host']
assert endpoint=='unix:///var/run/docker.sock'
assert VOLUME not in run('docker','volume','ls','-q') and NAME not in run('docker','ps','-a','--format','{{.Names}}')
def launch():
 subprocess.run(['docker','compose','--project-name','ars-windows-pilot','-f','scripts/windows-pilot-compose.yml','up','-d','--wait','--wait-timeout','90'],env={**os.environ,'ARS_WINDOWS_DB_PASSWORD':'ci-only-synthetic'},check=True)
def sql(q):
 return run('docker','exec',NAME,'psql','-U','ars','-d',DB,'-X','-v','ON_ERROR_STOP=1','-qAtc',q)
def reject(task):
 try:task()
 except ValueError:return
 raise AssertionError('Unsafe transition accepted.')
launch()
sql("create table invoices(id int primary key,amount int); insert into invoices values(1,9400);create table stock(id int primary key,qty int);insert into stock values(1,8);")
sid,oid=sql('SELECT system_identifier::text || chr(58) || (SELECT oid::text FROM pg_database WHERE datname=current_database()) FROM pg_control_system()').split(':')
binding=dict(systemIdentifier=sid,databaseOid=oid)
def db():return Pilot(shutil.which('docker'),context,endpoint)
reject(lambda:db().begin({**binding,'databaseOid':'0'}))
for cancel in (True,False):
 p=db()
 try:
  count=p.begin(binding)
  assert count==2
  with tempfile.TemporaryDirectory() as tmp:
   assert p.estimate()>0
   if cancel:
    def no_space(n):raise ValueError('Simulated space exhaustion before archive')
    reject(lambda:p.backup(Path(tmp),no_space))
    assert p.stopped and not p.retiring and not list(Path(tmp).iterdir())
    p.resume_original()
    for _ in range(20):
     if subprocess.call(['docker','exec',NAME,'pg_isready','-U','ars','-d',DB])==0:break
     time.sleep(1)
    assert sql('select amount from invoices')=='9400'
    print('PASS - Full disk before backup left no archive and preserved the original invoice.')
    p=db();p.begin(binding)
   def room(n=0):assert n>=0
   p.backup(Path(tmp),room)
   print('Archived and restored both tables in a network-isolated volume.',flush=True)
   reject(lambda:p.retire('NO',room))
   if cancel:
    reject(lambda:p.retire('CLEAN DELL TEST',lambda:no_space(0)))
    assert not p.retiring
    print('PASS - Free space loss during final check blocked retirement.')
    with p.archive.open('ab') as f:f.write(b'changed')
    reject(lambda:p.retire('CLEAN DELL TEST',room))
    p.resume_original()
    for _ in range(20):
     if subprocess.call(['docker','exec',NAME,'pg_isready','-U','ars','-d',DB])==0:break
     time.sleep(1)
    assert sql('select amount from invoices')=='9400'
    print('Incorrect identity, cancellation and corrupt archive preserved the source.')
   else:
    p.retire('CLEAN DELL TEST',room)
    assert checksum(p.archive)==p.copied and p.clone in run('docker','volume','ls','-q')
    launch()
    assert sid!=sql('select system_identifier from pg_control_system()')
    assert sql("select to_regclass('public.invoices') is null")=='t'
    print('New empty PostgreSQL cluster and retained archive verified.')
 except Exception:
  print('Failure stage',p.stage,flush=True)
  raise
