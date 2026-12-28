"""Install a separate fictional shop. No existing application paths are required."""
import ctypes, hashlib, os, sys, stat, shutil, subprocess as sp, zipfile
from pathlib import Path

NAME = 'ARS-Isolated-TEST-1111'
LINK = 'ARS Isolated TEST 1.1.11.cmd'
EXPECTED = 'PAYLOAD_SHA'
HERE = Path(__file__).resolve().parent
START = r'''@echo off
setlocal
title ARS Isolated TEST 1.1.11
cd /d "%SystemRoot%"
py -3 -I -B "%LOCALAPPDATA%\ARS-Isolated-TEST-1111\Start.py"
if errorlevel 1 pause
endlocal
'''.replace('\n','\r\n').encode('ascii')

def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)

def regular(p):
    info = p.lstat()
    require(not getattr(info,'st_file_attributes',0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, 'Linked path refused.')
    require(p.is_dir() or (p.is_file() and info.st_nlink == 1), 'Unexpected file type.')

def known(n):
    buf = ctypes.create_unicode_buffer(260)
    require(ctypes.windll.shell32.SHGetFolderPathW(None,n,None,0,buf)==0, 'Windows profile unavailable.')
    return Path(buf.value)

def dell():
    require(sys.platform=='win32' and not ctypes.windll.shell32.IsUserAnAdmin(), 'Use the regular Dell TEST account without elevation.')
    local=known(28)
    require(known(40)==Path(r'C:\Users\DELL') and local==Path(r'C:\Users\DELL\AppData\Local') and
            Path(os.environ['LOCALAPPDATA'])==local, 'Use the registered Dell TEST Windows profile.')
    for folder in [*local.parents,local]:
        regular(folder)
    require(any((Path(os.environ[x])/'Microsoft/Edge/Application/msedge.exe').is_file()
                for x in ['ProgramFiles(x86)','ProgramFiles'] if x in os.environ), 'Microsoft Edge required.')
    return local

def install(local, shortcut, archive):
    root=local/NAME
    require(not os.path.lexists(root) and not os.path.lexists(shortcut), 'Installation or shortcut already exists. Nothing replaced.')
    require(shutil.disk_usage(local).free>1024**3,'Allow at least 1 GB of free local space.')
    regular(archive)
    with archive.open('rb') as f:
        h=hashlib.sha256()
        for part in iter(lambda:f.read(1048576),b''):
            h.update(part)
        require(h.hexdigest()==EXPECTED,'Package check failed. No installation.')
        print('CHECK Isolated TEST package matched. Installing locally.',flush=True)
        with zipfile.ZipFile(f) as z:
            root.mkdir()
            program=root/'program'
            program.mkdir()
            for item in z.infolist():
                dest=program/item.filename
                require(program in dest.parents and '..' not in dest.parts and ':' not in item.filename, 'Invalid package entry.')
                dest.parent.mkdir(parents=True,exist_ok=True)
                with z.open(item) as src,dest.open('xb') as out:
                    shutil.copyfileobj(src,out)
    with (root/'Start.py').open('xb') as out:
        out.write(HERE.joinpath('Install.py').read_bytes())
    for p in [root/LINK,shortcut]:
        with p.open('xb') as out:
            out.write(START)
    print('CHECK Isolated TEST installed. Separate shortcut created.',flush=True)

def launch(local, open_ui=True):
    root=local/NAME
    require(HERE==root,'Open the installed shortcut.')
    for p in [root,root/'program',root/'program/node.exe',root/'program/local.cjs',root/'program/postgres']:
        regular(p)
    for p in [root/'profile',root/'profile/store',root/'profile/web',root/'browser']:
        if os.path.lexists(p):
            regular(p)
    keep=('SystemRoot','WINDIR','COMSPEC','TEMP','TMP','SystemDrive','PATHEXT','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA','USERPROFILE','APPDATA')
    env={k:os.environ[k] for k in keep if k in os.environ}
    env['PATH']=os.environ['SystemRoot']+r'\System32;'+os.environ['SystemRoot']
    return sp.call([str(root/'program/node.exe'),str(root/'program/local.cjs')]+(['--open'] if open_ui else []),
                   env=env,cwd=root)

def main():
    local=dell()
    if Path(__file__).name=='Install.py':
        desktop=known(16)
        target=desktop if desktop==known(40)/'Desktop' else known(2)
        regular(target)
        install(local,target/LINK,HERE/'Program.zip')
        print('CHECK Shortcut in '+('Desktop' if target==desktop else 'Start menu'),flush=True)
        return sp.call([sys.executable,'-I','-B',str(local/NAME/'Start.py')],cwd=local)
    return launch(local)

if __name__=='__main__':
    try:
        sys.exit(main())
    except RuntimeError as e:
        print('STOP',e)
    except Exception as e:
        print('STOP Isolated TEST could not finish.',type(e).__name__,getattr(e,'winerror',''))
    sys.exit(1)
