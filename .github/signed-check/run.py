"""Rehearse only on a hosted Windows runner with an ephemeral key and immutable CI bytes."""
import ctypes, importlib.util, os, subprocess as sp, sys, tempfile, zipfile
from pathlib import Path
from unittest.mock import patch
if not (sys.platform=='win32' and os.getenv('GITHUB_ACTIONS')=='true'
        and os.getenv('RUNNER_ENVIRONMENT')=='github-hosted'
        and os.getenv('GITHUB_REF')=='refs/heads/codex/ars-3716-signed-check-test'):
    raise RuntimeError('Hosted TEST environment required.')
spec=importlib.util.spec_from_file_location('review',Path(__file__).with_name('Test-3716.py'))
r=importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
try: r.local()
except r.Refuse: print('PASS ordinary launcher refused on non-Dell runner')
else: raise RuntimeError('Profile check failed')
tool=r.openssl()
source=Path('native/ARS-Distributor-Setup.exe').resolve()
assert r.digest_file(source)==r.INSTALLER
assert Path('native/release-commit.txt').read_text().strip()==r.COMMIT
buf=ctypes.create_unicode_buffer(260)
assert ctypes.windll.shell32.SHGetFolderPathW(None,28,None,0,buf)==0
local=Path(buf.value)
assert local==Path(os.environ['LOCALAPPDATA'])
inventory=r.inventory(local)
assert not (local/r.OUTPUT).exists()
with tempfile.TemporaryDirectory(dir=local,prefix='ARS signed check ') as directory:
    work=Path(directory)
    def call(*args):
        return sp.check_output([str(tool),*args],cwd=work,stderr=sp.PIPE)
    call('genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:4096','-out','fixture.pem')
    pub=call('pkey','-in','fixture.pem','-pubout')
    (work/'m.json').write_bytes(r.manifest())
    sig=call('dgst','-sha256','-sign','fixture.pem','m.json')
    with zipfile.ZipFile(work/r.OUTPUT,'x') as z:
        z.writestr('installers.json',r.manifest())
        z.writestr('installers.sig',sig)
        z.writestr(r.TARGET,source.read_bytes())
    with tempfile.TemporaryDirectory(dir=work) as stage:
        try:r.approved(work/r.OUTPUT,tool,Path(stage))
        except r.Refuse as e:
            assert 'Signature verification failed' in str(e)
            assert not (Path(stage)/'Test3716.exe').exists()
            print('PASS release public key rejected disposable signature')
        else:raise RuntimeError('Accepted wrong key')
    print('Hosted fixture only. Using disposable public key and runner profile for the two native modes.')
    temp=local/r.OUTPUT
    (work/r.OUTPUT).rename(temp)
    try:
        with patch.object(r,'PUB',pub),patch.object(r,'PUBLIC',r.sha(pub)),patch.object(r,'local',return_value=local):
            r.main()
        assert inventory==r.inventory(local)
        assert not list(local.glob('ARS3716-check-*'))
        print('PASS signed fixture, both native test modes, unchanged archive, staging and cleanup')
    finally:temp.unlink()
