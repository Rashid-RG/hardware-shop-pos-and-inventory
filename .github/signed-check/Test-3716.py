"""Dell TEST only. Check the signed archive in place and use only the two native test modes."""
import ctypes, hashlib, json, os, stat, subprocess as sp, sys, tempfile, zipfile, re, shutil
from pathlib import Path
from contextlib import contextmanager
COMMIT = 'ba0e5de1b1766c6ce3bd38bdd6b51e77000849c5'
INSTALLER = 'ad96087099a955dc2a7c6ce59f6cd878012571da5b202a5ebed3d69ea9d5d20b'
PUBLIC = 'dedf02954715c5edd70cb3dfc61af05120e3b875782019beaf5ef31318f88001'
TARGET = 'ARS-Distributors-Setup.exe'
OUTPUT = 'ARS-3716-Signed-TEST.zip'
class Refuse(Exception): pass
def check(ok,message):
    if not ok: raise Refuse(message)

def safe(p,folder=False):
    st=p.lstat()
    check(not (getattr(st,'st_file_attributes',0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
          and (stat.S_ISDIR(st.st_mode) if folder else stat.S_ISREG(st.st_mode) and st.st_nlink==1),
          'Linked or unexpected file refused.')

def sha(b): return hashlib.sha256(b).hexdigest()
PUB = b'-----BEGIN PUBLIC KEY-----\nMIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAvsddT+u6IrTP6dn0xCmz\nRLQV4xogXhUNrOhb9N8eoismGtsHczIVGgjvQ9Mk4botvTrHlVXlOrou6T7GLxNo\nmZa9WPxzUMX78vmW4rK8E6KHFycwo7OkzxcaUSc3UY0AX304tnqy2CQNCU3ZsbGJ\nHA98Gctx6ekZ8bnMpQ7l9EFAyhmY6ugjyFV15zG0mWAShiwDD4d5wYSbFStICwZq\n4uJWBx2NzN4t/qSRSHd190ZGkerhcK3q96WtWeF9kRoWsdTU3muulfNmSARAUVpq\no0tZNvg3bbNlTpqxJOn7oJnShZfInD5xbRJ8+dRhciptWr0oTgp1PLRGNxrkv7EP\n6Ny0JPj2hwnUayJYnWbw0O6UXPD14MtBfQ86dsctZT/z9wLWVn3s4CUly4eN2pwr\n/AGwgeue4py/4lFueSItz8YrJz8G9KRXJozxhCAqvL29bRLEbU9JgV1ak9RXn3Wa\nusXH/hnRVfQHI5poLROJ+6XhrnBtw/iBHB8HaWbtDoB5taNFwfm/g6Kh4juuFPCP\nLCB3xy9uo5yAK+Vita5Z1yxLbOPv8YfZjnGfrH5fWyX92+hG73U8Pm2xfyXRKLWv\ndVgXSIy7jMmrBZa+SvF3IPWLBSTrZgjaursVUnPZ5dhN4aRrM7ZvmKeGppRfQHUH\nPj1KSW5HlkuN6/2VDPqaUE8CAwEAAQ==\n-----END PUBLIC KEY-----\n'

def manifest():
    row={'publisher':'RS Nextward','product':'ARS Distributors','commit':COMMIT,'channel':'acceptance-only',
         'liveUpdatesApproved':False,'installers':{'windows':{'file':TARGET,'sha256':INSTALLER,'bytes':112706048}}}
    return (json.dumps(row,sort_keys=True)+'\r\n').encode('ascii')

def local():
    check(sys.platform=='win32' and not ctypes.windll.shell32.IsUserAnAdmin(),'Use the regular Dell account without elevation.')
    def known(n):
        b=ctypes.create_unicode_buffer(260)
        check(ctypes.windll.shell32.SHGetFolderPathW(None,n,None,0,b)==0,'Windows folder check failed.')
        return Path(b.value)
    root=known(28)
    check(known(40)==Path(r'C:\Users\DELL') and root==Path(r'C:\Users\DELL\AppData\Local'),'Dell TEST profile required.')
    for p in [*root.parents,root]:safe(p,True)
    return root

def openssl():
    for base in [Path(r'C:\Program Files'),Path(r'C:\Program Files (x86)')]:
        for suffix in ['Git/usr/bin/openssl.exe','OpenSSL-Win64/bin/openssl.exe','OpenSSL-Win32/bin/openssl.exe']:
            p=base/suffix
            if p.is_file():
                safe(p)
                return p
    raise Refuse('No existing OpenSSL in the standard Git or OpenSSL program folders. No test run.')

def stamp(p):
    safe(p)
    st=p.stat()
    return st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns

def digest_file(p):
    before=stamp(p)
    h=hashlib.sha256()
    with p.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):
            h.update(block)
    check(before==stamp(p),'A file changed during verification.')
    return h.hexdigest()

def approved(path,tool,work):
    check(path.is_file(),'Signed TEST archive not found in the Dell Local AppData folder.')
    check(sha(PUB)==PUBLIC,'Wrong publisher public key.')
    check(stamp(path)[2]<113000000,'Unexpected archive size.')
    with zipfile.ZipFile(path) as z:
        expected={TARGET:112706048,'installers.json':len(manifest()),'installers.sig':512}
        check(sorted(z.namelist())==sorted(expected) and not z.comment,'Unexpected signed archive contents.')
        for item in z.infolist():
            check(item.file_size==item.compress_size==expected[item.filename] and item.compress_type==zipfile.ZIP_STORED and not item.flag_bits,
                  'Unexpected member format.')
        data=z.read('installers.json')
        check(data==manifest(),'Manifest must match CI 3716 including the TEST restrictions.')
        for name,content in [('publisher.pem',PUB),('m.json',data),('s.sig',z.read('installers.sig'))]:
            with (work/name).open('xb') as f:f.write(content)
        env={k:os.environ[k] for k in ('SystemRoot','WINDIR','TEMP','TMP') if k in os.environ}
        env['PATH']=str(tool.parent)+os.pathsep+str(Path(env.get('SystemRoot','/'))/'System32')
        env['OPENSSL_CONF']=os.devnull
        signature=sp.run([str(tool),'dgst','-sha256','-verify','publisher.pem','-signature','s.sig','m.json'],
            cwd=work,env=env,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL,timeout=30)
        check(signature.returncode==0,'Signature verification failed. No executable started.')
        exe=work/'Test3716.exe'
        with z.open(TARGET) as src,exe.open('xb') as dest:
            shutil.copyfileobj(src,dest,length=1024*1024)
        check(digest_file(exe)==INSTALLER,'Installer differs from CI 3716. No executable started.')
    print('CHECK Publisher signature, TEST manifest and Windows installer match CI 3716.',flush=True)
    return exe

@contextmanager
def read_lock(p):
    # Deny new write or delete handles while the verified copy is being used.
    from ctypes import wintypes as w
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    create=kernel.CreateFileW
    create.argtypes=[w.LPCWSTR,w.DWORD,w.DWORD,w.LPVOID,w.DWORD,w.DWORD,w.HANDLE]
    create.restype=w.HANDLE
    close=kernel.CloseHandle
    close.argtypes=[w.HANDLE]
    close.restype=w.BOOL
    handle=create(str(p),0x80000000,1,None,3,0x00200000,None)
    check(handle not in (None,ctypes.c_void_p(-1).value),'Could not protect the file for read-only use.')
    try:
        safe(p)
        yield
    finally:close(handle)

def inventory(root):
    return {p.name for p in root.iterdir() if re.fullmatch('AS[0-9a-f]{10}',p.name,re.I)}

def tests(exe,root):
    env={k:os.environ[k] for k in ('SystemRoot','WINDIR','SystemDrive','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ProgramFiles(x86)') if k in os.environ}
    env.update(TEMP=str(exe.parent),TMP=str(exe.parent))
    env['PATH']=str(Path(env.get('SystemRoot','/'))/'System32')
    with read_lock(exe):
        for mode in ('--verify-payload','--test-extraction'):
            check(digest_file(exe)==INSTALLER,'Executable changed before native check.')
            before=inventory(root)
            proc=sp.run([str(exe),mode],executable=str(exe),cwd=exe.parent,env=env,stdin=sp.DEVNULL,
                        stdout=sp.DEVNULL,stderr=sp.DEVNULL,timeout=300)
            check(before==inventory(root),'Staging inventory changed. Leave files as they are.')
            check(proc.returncode==0,'Native '+mode+' did not pass. Leave files as they are.')
            print('CHECK '+('Embedded payload verified.' if mode=='--verify-payload' else 'Temporary extraction passed. Staging inventory unchanged.'),flush=True)

def main():
    print('Dell TEST 1.1.11 / CI 3716 / offline test only')
    print('Two built-in tests will run on a temporary copy. No setup wizard, signing, database or update.')
    root=local()
    check(os.path.normcase(os.environ.get('LOCALAPPDATA',''))==os.path.normcase(str(root)),'Windows profile mismatch.')
    archive=root/OUTPUT
    check(archive.is_file(),'Original signed TEST archive missing. Leave the ZIP closed.')
    safe(archive)
    check(shutil.disk_usage(root).free>=600*1024*1024,'Allow at least 600 MB of free disk space.')
    tool=openssl()
    print('CHECK Starting local verification. No key or passphrase needed.',flush=True)
    with read_lock(archive):
        before=digest_file(archive)
        with tempfile.TemporaryDirectory(prefix='ARS3716-check-',dir=root) as t:
            work=Path(t)
            safe(work,True)
            exe=approved(archive,tool,work)
            tests(exe,root)
        check(not os.path.lexists(work) and digest_file(archive)==before,'Could not confirm cleanup and unchanged archive.')
    print('RESULT CI 3716 signed TEST extraction passed. Archive unchanged. Nothing installed.')

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as e:
        print('STOP',str(e) if isinstance(e,Refuse) else 'Test incomplete. Leave files as they are. '+type(e).__name__)
        sys.exit(1)
