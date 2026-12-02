#!/usr/bin/env python3
"""Prepare both platform update bundles from one exact, committed release.

Offline packaging only: does not publish, generate production keys, or activate POS.
"""
import argparse
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile

def git(*args):
    return subprocess.check_output(["git",*args])

def included(name):
    path=PurePosixPath(name)
    if any(part in (".git",".github","dist","node_modules","uploads","backups","installer-runtime","__pycache__")
           or part.startswith((".env",".ars-release")) for part in path.parts):
        return False
    if any(part.casefold()=="cloud-credentials" for part in path.parts) or path.name.casefold()=="rclone.conf" or path.suffix.lower()==".dpapi":
        return False
    if path.suffix.lower() in (".pem",".key",".p12",".pfx",".dump",".backup",".sqlite",".db",".pyc",".pyo"):
        return False
    return True

def verify_feed(root,version,public_key,*,commit=None):
    """Read-only verification of the exact signed public assets before publishing."""
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Invalid feed directory.")
    for platform,name in (("windows","release.zip"),("linux-mint","release.tar.gz")):
        folder=root/platform
        if folder.is_symlink() or not folder.is_dir() or {p.name for p in folder.iterdir()}!={name,"manifest.json","manifest.sig"}:
            raise ValueError("Unexpected feed inventory.")
        archive,manifest,signature=(folder/n for n in (name,"manifest.json","manifest.sig"))
        for path,limit in ((archive,512*1024*1024),(manifest,65536),(signature,16384)):
            if path.is_symlink() or not path.is_file() or not 0<path.stat().st_size<=limit:
                raise ValueError("Invalid feed asset.")
        subprocess.run(["openssl","dgst","-sha256","-verify",str(public_key),"-signature",str(signature),str(manifest)],check=True,capture_output=True)
        data=json.loads(manifest.read_bytes())
        with archive.open("rb") as stream:
            digest=hashlib.file_digest(stream,"sha256").hexdigest()
        if not isinstance(data,dict) or any(data.get(k)!=v for k,v in {"product":"ARS Distributor","platform":platform,"version":version,"sha256":digest}.items()):
            raise ValueError("Signed feed asset mismatch.")
        if commit is not None and data.get("commit") != commit:
            raise ValueError("Signed feed commit mismatch.")
    return True

def windows_backup_payload(pin_source, archive, notice):
    """Build only from the same pinned publisher archive as native Setup."""
    version=re.search(rb"(?m)^\s*\$version='([0-9]+\.[0-9]+\.[0-9]+)'\s*$",pin_source)
    expected=re.search(rb"(?m)^\s*\$expected='([a-f0-9]{64})'\s*$",pin_source)
    if not version or not expected:
        raise ValueError("Missing committed rclone archive pin.")
    if archive is None or archive.is_symlink() or not archive.is_file() or not 0<archive.stat().st_size<=100*1024*1024:
        raise ValueError("Verified Windows rclone ZIP required (--windows-rclone-archive).")
    # Snapshot the bounded publisher archive before validating and extracting.
    with archive.open("rb") as stream:
        data=stream.read(100*1024*1024+1)
    if len(data)>100*1024*1024 or hashlib.sha256(data).hexdigest()!=expected.group(1).decode():
        raise ValueError("Pinned rclone publisher archive checksum mismatch.")
    base="rclone-v"+version.group(1).decode()+"-windows-amd64/"
    prefix="installer-runtime/rclone-windows-x64/"
    files={}
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        for member in ("rclone.exe","README.txt"):
            matches=[i for i in source.infolist() if i.filename==base+member]
            if len(matches)!=1 or not 0<matches[0].file_size<=200*1024*1024 or matches[0].is_dir():
                raise ValueError("Unexpected rclone publisher archive member.")
            files[prefix+member]=source.read(matches[0])
    if not files[prefix+"rclone.exe"].startswith(b"MZ") or not notice:
        raise ValueError("Invalid Windows backup executable or license notice.")
    files[prefix+"COPYING"]=notice
    # The entire manifest and executable are covered by the signed update ZIP.
    files["PILOT-FILES.json"]=(json.dumps({name:{"sha256":hashlib.sha256(value).hexdigest(),"mode":420} for name,value in files.items()},sort_keys=True)+"\n").encode()
    return files


def prepare(commit,version,private_key,public_key,output,windows_rclone_archive=None):
    if not re.fullmatch(r"[a-f0-9]{40}",commit) or git("rev-parse","HEAD").decode().strip()!=commit:
        raise ValueError("Exact checked-out release commit required.")
    if not re.fullmatch(r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})",version):
        raise ValueError("Stable version required.")
    if json.loads(git("show",commit+":package.json"))["version"]!=version:
        raise ValueError("Release version does not match package.json.")
    if os.path.lexists(output):
        raise FileExistsError(output)
    spec=importlib.util.spec_from_file_location("signer",Path(__file__).with_name("sign-update-release.py"))
    signer=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(signer)
    entries=[]
    seen=set()
    for raw in git("ls-tree","-r","-z",commit).split(b"\0"):
        if not raw: continue
        meta,name=raw.split(b"\t",1)
        name=name.decode("utf-8")
        if not included(name): continue
        mode,kind,oid=meta.decode().split()
        if kind!="blob" or mode not in ("100644","100755"):
            raise ValueError("Unsupported committed entry: "+name)
        for part in PurePosixPath(name).parts:
            if not re.fullmatch(r"[a-zA-Z0-9_.@+ -]+",part) or part.endswith(("."," ")) or part in (".","..") or re.match(r"(?i)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)",part):
                raise ValueError("Unsupported Windows archive path: "+name)
        if name.casefold() in seen:
            raise ValueError("Case-insensitive duplicate archive path.")
        seen.add(name.casefold())
        entries.append((name,int(mode,8)&0o777,oid))
    required={"package.json","package-lock.json","scripts/mint/compose.yaml","scripts/windows-pilot-compose.yml"}
    if not required.issubset({x[0] for x in entries}) or len(entries)>25000:
        raise ValueError("Missing or excessive release entries.")
    by_name={name:oid for name,mode,oid in entries}
    pin="scripts/windows-bundle-rclone.ps1"
    notice="docs/third-party/rclone-COPYING.txt"
    windows_runtime={}
    if pin in by_name:
        if notice not in by_name:
            raise ValueError("Missing committed rclone license notice.")
        windows_runtime=windows_backup_payload(git("cat-file","blob",by_name[pin]),windows_rclone_archive,git("cat-file","blob",by_name[notice]))
        if any(name.casefold() in seen for name in windows_runtime):
            raise ValueError("Windows runtime collides with committed source.")
    elif windows_rclone_archive is not None:
        raise ValueError("Release does not declare a pinned Windows backup utility.")
    with tempfile.TemporaryDirectory(prefix=".ars-feed-",dir=output.parent) as tmp:
        temp=Path(tmp)
        stage=temp/"feed"
        stage.mkdir(mode=0o700)
        windows=temp/"release.zip"
        mint=temp/"release.tar.gz"
        total=0
        with zipfile.ZipFile(windows,"w",compression=zipfile.ZIP_DEFLATED) as z, tarfile.open(mint,"w:gz") as t:
            for name,mode,oid in sorted(entries):
                data=git("cat-file","blob",oid)
                total+=len(data)
                if total>512*1024*1024:
                    raise ValueError("Release exceeds extraction limit.")
                zi=zipfile.ZipInfo(name,(2026,1,1,0,0,0))
                zi.create_system=3
                zi.external_attr=(0o100000|mode)<<16
                zi.compress_type=zipfile.ZIP_DEFLATED
                z.writestr(zi,data)
                ti=tarfile.TarInfo(name)
                ti.size=len(data)
                ti.mode=mode
                t.addfile(ti,io.BytesIO(data))
            # Windows-only signed runtime, never placed in the Mint update.
            for name,data in sorted(windows_runtime.items()):
                total+=len(data)
                if total>512*1024*1024:
                    raise ValueError("Release exceeds extraction limit.")
                zi=zipfile.ZipInfo(name,(2026,1,1,0,0,0))
                zi.create_system=3
                zi.external_attr=(0o100000|0o644)<<16
                zi.compress_type=zipfile.ZIP_DEFLATED
                z.writestr(zi,data)
        for platform,archive in (("windows",windows),("linux-mint",mint)):
            signer.sign_release(platform,version,archive,private_key,public_key,stage/platform,commit=commit)
        verify_feed(stage,version,public_key,commit=commit)
        # Only signed public artifacts are exported; never copy signing keys.
        (stage/"release-record.json").write_text(json.dumps({"commit":commit,"version":version,"published":False,"liveUpdatesApproved":False},sort_keys=True)+"\n")
        if os.path.lexists(output):
            raise FileExistsError(output)
        # Reserve a fresh output directory; never replace an existing feed.
        output.mkdir(mode=0o700)
        try:
            for child in stage.iterdir():
                child.rename(output/child.name)
        except Exception:
            shutil.rmtree(output)
            raise

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit",required=True)
    parser.add_argument("--version",required=True)
    for name in ("private-key","public-key","output"):
        parser.add_argument("--"+name,type=Path,required=True)
    parser.add_argument("--windows-rclone-archive",type=Path,help="Pinned upstream Windows AMD64 rclone ZIP; required for releases with bundled backup support.")
    prepare(**vars(parser.parse_args()))
