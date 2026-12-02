"""Transfer only the exact signed publication as small Git pushes. No production ref writes."""
import subprocess, pathlib, tempfile, os, json, hashlib

BASE = 'f27ef00e774d2bc6fd55fdcb197acb7ae8abaca2'
PUB = 'b568a6743530a69fbd49e8a07f2bdad9baac8dd6'
BRANCH = 'codex/ars-feed-transfer-1.0.1'
REF = 'refs/heads/' + BRANCH
CHUNK = 3 * 1024 * 1024

def git(*args, **kwargs):
    return subprocess.check_output(['git', *args], **kwargs)

def main():
    assert git('rev-list', '--parents', '-n', '1', PUB).decode().split() == [PUB, BASE], 'Unexpected publication parent'
    paths = {'feed/status.json'} | {f'feed/{p}/{n}' for p,a in [('windows','release.zip'),('linux-mint','release.tar.gz')] for n in [a,'manifest.json','manifest.sig']}
    assert set(git('diff','--name-only',BASE,PUB).decode().splitlines()) == paths, 'Unexpected publication files'
    saved = pathlib.Path('ars-publication-transfer-1.0.1.pack')
    if not saved.exists():
        objects = git('rev-list','--objects','--no-object-names',PUB,'^'+BASE)
        pack = git('pack-objects','--stdout','--no-reuse-delta','--no-reuse-object',input=objects)
        saved.write_bytes(pack)
    data = saved.read_bytes()
    assert 0 < len(data) <= 64*1024*1024
    pieces = {f'transfer/part-{i//CHUNK:03d}':data[i:i+CHUNK] for i in range(0,len(data),CHUNK)}
    ready = json.dumps({'publication':PUB,'base':BASE,'count':len(pieces),'sha256':hashlib.sha256(data).hexdigest()},sort_keys=True).encode() + b'\n'
    print(f'Transferring {len(pieces)} small chunks; production feed stays unchanged.',flush=True)
    git('fetch','origin',REF)
    head = git('rev-parse','FETCH_HEAD').decode().strip()
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ,'GIT_INDEX_FILE':str(pathlib.Path(tmp)/'index')}
        git('read-tree',head,env=env)
        for index,(path,content) in enumerate([*pieces.items(),('transfer/ready.json',ready)],1):
            oid = git('hash-object','-w','--stdin',input=content).decode().strip()
            existing = git('ls-tree',head,'--',path).decode().strip()
            if existing:
                assert existing.split()[2] == oid, 'Existing chunk differs; stop for review'
                print(f'{index}: already uploaded',flush=True)
                continue
            git('update-index','--add','--cacheinfo',f'100644,{oid},{path}',env=env)
            tree = git('write-tree',env=env).decode().strip()
            new = git('commit-tree',tree,'-p',head,'-m',f'Transfer signed publication part {index}').decode().strip()
            subprocess.run(['git','-c','http.version=HTTP/1.1','push','origin',new+':'+REF],check=True)
            head = new
            print(f'{index}/{len(pieces)+1}: uploaded',flush=True)
    print('TRANSFER COMPLETE. GitHub Actions will verify the exact signed commit; no production publication or deployment performed.')

if __name__ == '__main__':
    main()
