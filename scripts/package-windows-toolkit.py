#!/usr/bin/env python3
"""Assemble an unsigned publisher toolkit from verified signed source + CI build."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile
from windows_toolkit_packaging import (LIMIT,RECORD,HEX,COMMIT,VERSION,plain,digest,
    bounded_copy,checked_entries,extract,export_build,record_for,json_bytes)

HERE=Path(__file__).resolve().parent

def load_feed():
    spec=importlib.util.spec_from_file_location("release_feed",HERE/"prepare-update-feed.py")
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

def assemble(*,feed,build,build_sha256,commit,version,public_key,output):
    if not HEX.fullmatch(build_sha256) or not COMMIT.fullmatch(commit) or not VERSION.fullmatch(version):
        raise ValueError("Exact approved toolkit identity required")
    if subprocess.check_output(["git","rev-parse","HEAD"],cwd=HERE,text=True).strip()!=commit:
        raise ValueError("Exact publisher source checkout required")
    # Require the approved public key from this exact source checkout. No key
    # may be supplied from the untrusted build ZIP.
    key_bytes=subprocess.check_output(["git","show",commit+":release-trust/release-signing-public.pem"],cwd=HERE)
    if public_key.read_bytes()!=key_bytes: raise ValueError("Release publisher key mismatch")
    if output.exists() or output.is_symlink(): raise FileExistsError(output)
    plain(output.parent,True)
    with tempfile.TemporaryDirectory(prefix="ars-toolkit-package-",dir=output.parent) as work:
        work=Path(work).resolve()
        snapshot=work/"feed";windows=snapshot/"windows";windows.mkdir(parents=True)
        for name,limit in (("release.zip",512*1024**2),("manifest.json",65536),("manifest.sig",16384)):
            bounded_copy(feed/"windows"/name,windows/name,limit)
        key=work/"trust.pem";key.write_bytes(key_bytes)
        load_feed().verify_feed(snapshot,version,key,commit=commit,windows_only=True)
        source=windows/"release.zip";source_sha=digest(source)
        artifact=work/"ci-build.zip";bounded_copy(build,artifact,LIMIT)
        if digest(artifact)!=build_sha256: raise ValueError("CI build archive checksum mismatch")
        staged=work/"output";tree=staged/"toolkit";tree.mkdir(parents=True)
        with zipfile.ZipFile(source) as z:
            extract(z,checked_entries(z,"source"),tree)
        package=json.loads((tree/"package.json").read_bytes())
        if package["version"]!=version: raise ValueError("Signed source package mismatch")
        expected=record_for(commit,version,digest(tree/"package-lock.json"))
        with zipfile.ZipFile(artifact) as z:
            entries=checked_entries(z,"build")
            info=z.getinfo(RECORD)
            if not 0<info.file_size<=8192 or z.read(info)!=json_bytes(expected):
                raise ValueError("CI build commit, version or lockfile mismatch")
            extract(z,entries,tree,skip=(RECORD,))
        inventory=staged/"toolkit-inventory.json"
        subprocess.run(["node",str(HERE/"prepare-windows-toolkit-inventory.mjs"),
                        str(tree),version,commit,source_sha,str(inventory)],check=True)
        receipt={"schema":1,"kind":"unsigned-windows-maintenance-toolkit",
                 "commit":commit,"version":version,"sourceArchiveDigest":source_sha,
                 "ciBuildDigest":build_sha256,"inventoryDigest":digest(inventory),
                 "signed":False,"published":False,"activationAllowed":False}
        (staged/"package-record.json").write_bytes(json_bytes(receipt))
        # Reserve the new destination exclusively. No overwrite of an existing
        # toolkit, and no writes into the installed POS/runtime.
        output.mkdir()
        for member in staged.iterdir():
            member.rename(output/member.name)
        print(json.dumps(receipt))

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest="mode",required=True)
    ci=sub.add_parser("export-ci")
    ci.add_argument("--root",type=Path,required=True);ci.add_argument("--output",type=Path,required=True)
    ci.add_argument("--commit",required=True)
    pub=sub.add_parser("assemble")
    for arg in ("feed","build","public-key","output"): pub.add_argument("--"+arg,type=Path,required=True)
    for arg in ("build-sha256","commit","version"): pub.add_argument("--"+arg,required=True)
    a=vars(p.parse_args());mode=a.pop("mode")
    for k,v in a.items():
        if isinstance(v,Path): a[k]=v.absolute()
    if mode=="export-ci": export_build(**a)
    else: assemble(**a)
if __name__=="__main__":
    main()
