"""Build only from the disposable, adapted checkout."""
from pathlib import Path
import zipfile, hashlib, json, shutil, subprocess as sp

D=Path(__file__).resolve().parent
def check(p,digest):
    if hashlib.sha256(p.read_bytes()).hexdigest()!=digest:
        raise ValueError('runtime digest mismatch: '+p.name)
assert json.loads(Path('package.json').read_text())['version']=='1.1.11'
pg=Path('embedded-postgres-windows-x64-16.16.0-beta.19.tgz')
check(pg,'77dd8768251d210428309a57c5619be138fbb9c8b59f8ba2358e9e13394fd94a')
sp.run(['tar','-xf',str(pg)],check=True)
assert not json.loads(Path('package/native/pg-symlinks.json').read_text())
node=Path(shutil.which('node'))
check(node,'48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e')
out=Path('setup')
out.mkdir()
payload=out/'Program.zip'
with zipfile.ZipFile(payload,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
    for f in ['server.cjs','recovery-advanced-controls.mjs']:
        z.write(Path('dist')/f,f)
    for f in ['local.cjs','local-network.cjs','POSTGRES-LICENSE.txt']:
        z.write(D/f,f)
    z.write(node,'node.exe')
    z.write(node.parent/'LICENSE','NODE-LICENSE.txt')
    z.write('package/LICENSE.md','EMBEDDED-PG-LICENSE.md')
    for p,folder in [('dist','dist'),('package/native','postgres'),('runtime/node_modules','node_modules')]:
        for f in sorted(Path(p).rglob('*')):
            if not f.is_file(): continue
            rel=f.relative_to(p)
            if '.bin' in rel.parts or f.name.endswith('.map') or (folder=='dist' and f.suffix in ['.mjs','.cjs']): continue
            if f.is_symlink() or f.name.startswith('.env'): raise ValueError(f)
            z.write(f,Path(folder)/rel)
digest=hashlib.sha256(payload.read_bytes()).hexdigest()
(out/'Install.py').write_text((D/'Install.py').read_text().replace('PAYLOAD_SHA',digest),encoding='utf-8')
(out/'Install-ARS-TEST.cmd').write_bytes((D/'Install-ARS-TEST.cmd').read_text().replace('\n','\r\n').encode('ascii'))
package=Path('ARS-Dell-Isolated-1.1.11-TEST.zip')
with zipfile.ZipFile(package,'w') as z:
    for f in sorted(out.iterdir()):
        z.write(f,f.name)
print('Package SHA256',hashlib.sha256(package.read_bytes()).hexdigest())
