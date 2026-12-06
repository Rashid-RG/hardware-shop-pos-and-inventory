"""Offline Windows toolkit packaging helpers. No install, signing or publication."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import zipfile

LIMIT=2*1024**3
MAX_ENTRIES=200000
BUILD_ROOTS={"dist","node_modules"}
RECORD="toolkit-build-record.json"
VERSION=re.compile(r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})")
HEX=re.compile(r"[a-f0-9]{64}")
COMMIT=re.compile(r"[a-f0-9]{40}")

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def plain(path, directory=False):
    path=Path(path)
    s=path.lstat()
    if path.resolve()!=path or path.is_symlink() or getattr(s,"st_file_attributes",0)&1024:
        raise ValueError("Linked toolkit entry")
    if directory:
        if not stat.S_ISDIR(s.st_mode): raise ValueError("Invalid toolkit directory")
    elif not stat.S_ISREG(s.st_mode) or s.st_nlink!=1:
        raise ValueError("Invalid toolkit file or hard link")
    return s

def path_parts(name):
    parts=name.rstrip("/").split("/")
    for part in parts:
        if (not re.fullmatch(r"[a-zA-Z0-9_.@+ -]+",part) or part in (".","..")
                or part.endswith(("."," ")) or re.match(r"(?i)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)",part)
                or part.lower() in {".git","uploads","backups","cloud-credentials","rclone.conf"}
                or part.lower().startswith(".env")
                or re.search(r"(?i)\.(pem|key|p12|pfx|dpapi|dump|backup|sqlite|db)$",part)):
            raise ValueError("Unsafe or runtime-specific toolkit member: "+name)
    return parts

def json_bytes(record):
    return (json.dumps(record,sort_keys=True,separators=(",",":"))+"\n").encode()

def record_for(commit,version,lock_digest):
    if not COMMIT.fullmatch(commit) or not VERSION.fullmatch(version) or not HEX.fullmatch(lock_digest):
        raise ValueError("Exact toolkit build identity required")
    return {"schema":1,"kind":"windows-toolkit-ci-build","platform":"windows","commit":commit,
            "version":version,"packageLockSha256":lock_digest,"activationAllowed":False}

def bounded_copy(source,target,limit):
    before=plain(source)
    if not 0<before.st_size<=limit: raise ValueError("Invalid input size")
    with source.open("rb") as inp,target.open("xb") as out:
        remaining=before.st_size
        while remaining:
            block=inp.read(min(remaining,1024*1024))
            if not block: raise ValueError("Input truncated")
            out.write(block);remaining-=len(block)
        if inp.read(1): raise ValueError("Input grew")
    after=plain(source)
    if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
        raise ValueError("Input changed")

def checked_entries(z,scope):
    entries=z.infolist()
    if not entries or len(entries)>MAX_ENTRIES: raise ValueError("Unexpected toolkit ZIP inventory")
    seen={};total=0
    for item in entries:
        name=item.filename
        parts=path_parts(name)
        if scope=="build":
            if parts[0] not in BUILD_ROOTS and name!=RECORD: raise ValueError("Unexpected CI build member")
        elif parts[0] in BUILD_ROOTS or name==RECORD:
            raise ValueError("Unexpected signed source member")
        key="/".join(parts).casefold()
        if key in seen: raise ValueError("Duplicate toolkit ZIP member")
        seen[key]=item.is_dir()
        mode=(item.external_attr>>16)&0o170000
        if (mode not in (0,stat.S_IFREG,stat.S_IFDIR) or item.external_attr&1024
                or item.is_dir()!=(mode==stat.S_IFDIR) and mode!=0
                or item.is_dir() and item.file_size):
            raise ValueError("Unsupported toolkit ZIP member type")
        total+=item.file_size
        if total>LIMIT: raise ValueError("Toolkit ZIP exceeds extraction limit")
    for key in seen:
        parts=key.split("/")
        if any(seen.get("/".join(parts[:i])) is False for i in range(1,len(parts))):
            raise ValueError("Toolkit file/directory collision")
    return entries

def extract(z,entries,root,skip=()):
    for item in entries:
        if item.filename in skip: continue
        target=root.joinpath(*path_parts(item.filename))
        if item.is_dir():
            target.mkdir(parents=True,exist_ok=True);plain(target,True)
            continue
        target.parent.mkdir(parents=True,exist_ok=True)
        plain(target.parent,True)
        with z.open(item) as inp,target.open("xb") as out:
            remaining=item.file_size
            while remaining:
                block=inp.read(min(remaining,1024*1024))
                if not block: raise ValueError("Truncated ZIP member")
                out.write(block);remaining-=len(block)
            if inp.read(1): raise ValueError("ZIP member grew")

def export_build(root,output,commit):
    if os.name!="nt" or os.environ.get("GITHUB_ACTIONS")!="true" or os.environ.get("RUNNER_ENVIRONMENT")!="github-hosted":
        raise ValueError("Toolkit build export requires hosted Windows CI")
    actual=subprocess.check_output(["git","rev-parse","HEAD"],cwd=root,text=True).strip()
    if actual!=commit or subprocess.check_output(["git","status","--porcelain","--untracked-files=no"],cwd=root,text=True).strip():
        raise ValueError("Exact unchanged CI source checkout required")
    package=root/"package.json";lock=root/"package-lock.json"
    metadata=record_for(commit,json.loads(package.read_bytes())["version"],digest(lock))
    files=[]
    for name in sorted(BUILD_ROOTS):
        folder=root/name;plain(folder,True)
        for path in sorted(folder.rglob("*")):
            relative=path.relative_to(root).as_posix()
            path_parts(relative)
            is_dir=path.is_dir()
            plain(path,is_dir)
            files.append((path,relative,is_dir))
    if len(files)>MAX_ENTRIES-1: raise ValueError("Too many build files")
    if not (root/"dist/server.cjs").is_file() or not (root/"node_modules/pg/package.json").is_file():
        raise ValueError("Incomplete toolkit CI build")
    with zipfile.ZipFile(output,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr(RECORD,json_bytes(metadata))
        for path,name,is_dir in files:
            if is_dir:
                z.writestr(name+"/",b"")
            else:
                z.write(path,name)
    with zipfile.ZipFile(output) as z:
        checked_entries(z,"build")
        if z.testzip() is not None: raise ValueError("Corrupt toolkit CI build archive")
    print(json.dumps({"commit":commit,"version":metadata["version"],"sha256":digest(output),"activationAllowed":False}))
