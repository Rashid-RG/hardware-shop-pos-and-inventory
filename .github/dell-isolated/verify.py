"""Check the actual payload using mocked profile paths only in a hosted Windows VM."""
import importlib.util, os, subprocess as sp, sys, uuid, json, urllib.request as web, urllib.error, socket
from pathlib import Path
assert sys.platform=='win32' and os.getenv('RUNNER_ENVIRONMENT')=='github-hosted'
assert os.getenv('GITHUB_REF')=='refs/heads/codex/ars-dell-isolated-1111-test'
base=Path(os.environ['RUNNER_TEMP'])/('Fictional Dell '+uuid.uuid4().hex)
base.mkdir()
setup=Path('setup').resolve()
spec=importlib.util.spec_from_file_location('installer',setup/'Install.py')
i=importlib.util.module_from_spec(spec)
spec.loader.exec_module(i)
try: i.dell()
except RuntimeError: pass
else: raise AssertionError('Profile guard')
link=base/i.LINK
archive=setup/'Program.zip'
wrong=base/'bad.zip'
wrong.write_bytes(b'bad package')
def reject(p):
    try: i.install(base,link,p)
    except RuntimeError: return
    raise AssertionError('Installer should have refused')
reject(wrong)
assert not (base/i.NAME).exists()
i.install(base,link,archive)
reject(archive)
assert link.read_bytes()==i.START
home=base/i.NAME
print('PASS profile, wrong archive and replacement guards')
env={**os.environ,'LOCALAPPDATA':str(base),'DATABASE_URL':'postgres://forbidden@127.0.0.1:5433/other','ARS_RUNTIME_ROOT':'forbidden','PORT':'3000','ARS_LISTEN_HOST':'0.0.0.0'}
def start():
    return sp.Popen([sys.executable,'-I','-B','-c',"import runpy,sys,pathlib; m=runpy.run_path(sys.argv[1]);sys.exit(m['launch'](pathlib.Path(sys.argv[2]),False))",str(home/'Start.py'),str(base)],stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.STDOUT,text=True,cwd=home,env=env)
opener=web.build_opener(web.ProxyHandler({}))
url='http://127.0.0.1:43111'
def api(route,body=None,expect=200,**extra):
    req=web.Request(url+'/api/'+route,headers={**headers,**extra},data=None if body is None else json.dumps(body).encode())
    try: r=opener.open(req,timeout=12)
    except urllib.error.HTTPError as e: r=e
    assert (r.code==expect or (expect==200 and r.code==201)),(route,r.code)
    if expect==200: return json.load(r)
for run in range(2):
    proc=start()
    try:
        for line in proc.stdout:
            if line.startswith('STOP'): print(line.strip())
            if 'TEST password ' in line:
                password=line.split()[-1]
                break
        else:
            for p in (home/'profile/startup.log',home/'profile/postgres.log'):
                if p.is_file():
                    import re
                    for line in p.read_text(errors='replace').splitlines()[-12:]:
                        print(re.sub(r'[a-f0-9]{16,}','[hidden]',line)[:160])
            raise AssertionError('startup failed')
        other=start()
        assert 'STOP' in other.communicate(timeout=25)[0] and other.returncode
        headers={'Origin':url,'Content-Type':'application/json'}
        api('auth/login',{},403,Origin='https://outside.invalid')
        api('backup/cloud-setup',expect=403)
        api('auth/setup-admin',{},403)
        api('desktop-update/check',{},403)
        token=api('auth/login',{'email':'demo@ars.invalid','password':password})['token']
        headers.update({'Authorization':'Bearer '+token,'X-Shop-Id':'shop-main'})
        data=api('db')
        assert len(data['products'])==3
        hammer=next(p for p in data['products'] if p['sku']=='TEST-01')
        if not run:
            assert not data['transactions'] and hammer['quantity']==20
            rep=api('employees',{'name':'Practice Rep','role':'Cashier','salary':0})
            customer=api('customers',{'name':'Practice Customer','creditLimit':100000})
            sale={'requestId':str(uuid.uuid4()),'cartItems':[{'product':{'id':hammer['id'],'name':hammer['name']},'quantity':2,'discount':0}],'customerId':customer['id'],'salesRepId':rep['id'],'paymentMethod':'Credit Account','discountAmount':0}
            invoice=api('transactions',sale)
            assert float(invoice['total'])==2500 and api('transactions',sale)['id']==invoice['id']
            api('transactions',{**sale,'discountAmount':10},409)
        state=api('db')
        assert len(state['transactions'])==1 and next(p for p in state['products'] if p['sku']=='TEST-01')['quantity']==18 and float(state['customers'][0]['creditBalance'])==2500
        print('PASS local API, blocked external origin, single launcher, stock and credit',run)
    finally:
        if proc.poll() is None: proc.communicate('\n',timeout=100)
        assert proc.returncode==0
    for port in (43111,43112,45471):
        with socket.socket() as s:
            s.settimeout(2)
            assert s.connect_ex(('127.0.0.1',port))!=0
    print('PASS separate database shutdown',run)
