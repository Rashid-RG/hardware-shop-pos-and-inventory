#!/usr/bin/env python3
"""Owner-only detached offline manifest signing. Never upload private keys."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import os

PIN="5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6"
def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("bundle",type=Path)
    p.add_argument("key",type=Path)
    p.add_argument("--openssl",default="openssl")
    p.add_argument("--confirm-reviewed",action="store_true")
    args=p.parse_args()
    if not args.confirm_reviewed:
        p.error("Review publisher provenance and exact archive contents before signing.")
    root=args.bundle.resolve(strict=True)
    key=args.key.resolve(strict=True)
    if key.is_relative_to(root):
        p.error("Private key must remain outside release media.")
    public=Path(__file__).resolve().parents[1]/"release-trust/release-signing-public.pem"
    der=subprocess.check_output([args.openssl,"pkey","-pubin","-in",str(public),"-outform","DER"])
    if hashlib.sha256(der).hexdigest()!=PIN:
        raise RuntimeError("Untrusted release public key")
    manifest=root/"offline-bundle.json"
    signature=root/"offline-bundle.sig"
    if os.path.lexists(signature):
        raise RuntimeError("Existing signature retained")
    if manifest.is_symlink() or not manifest.is_file() or manifest.stat().st_size>2*1024*1024:
        raise RuntimeError("Invalid manifest")
    data=manifest.read_bytes()
    inventory=json.loads(data)
    entries=inventory.get("files")
    if inventory.get("version")!=1 or inventory.get("platform") not in ("win32","linux") or inventory.get("arch")!="x64" or not isinstance(entries,list) or not 1<=len(entries)<=2000:
        raise RuntimeError("Invalid bundle inventory")
    names=set()
    allowed={"npm-tarball","postgres-image","docker-apt-package"}
    for entry in entries:
        name=entry.get("name","")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,180}",name) or name.endswith(".") or name.lower() in names or name.lower() in {"offline-bundle.json","offline-bundle.sig"} or entry.get("kind") not in allowed:
            raise RuntimeError("Unexpected inventory entry")
        names.add(name.lower())
        file=root/name
        if file.is_symlink() or not file.is_file() or file.resolve()!=file or file.stat().st_size!=entry.get("size") or digest(file)!=entry.get("sha256"):
            raise RuntimeError("Bundle integrity mismatch: "+name)
    if {f.name.lower() for f in root.iterdir()}!=names|{"offline-bundle.json"}:
        raise RuntimeError("Unlisted release files present")
    # OpenSSL prompts for the passphrase directly. Never put it in an argument,
    # environment variable, log or repository.
    with tempfile.TemporaryDirectory(prefix="ars-sign-") as tmp:
        snapshot=Path(tmp)/"manifest.json"
        snapshot.write_bytes(data)
        signed=Path(tmp)/"manifest.sig"
        subprocess.run([args.openssl,"dgst","-sha256","-sign",str(key),"-out",str(signed),str(snapshot)],check=True)
        subprocess.run([args.openssl,"dgst","-sha256","-verify",str(public),"-signature",str(signed),str(snapshot)],check=True)
        if manifest.read_bytes()!=data or any(digest(root/e["name"])!=e["sha256"] for e in entries):
            raise RuntimeError("Bundle changed during signing")
        with signature.open("xb") as stream:
            stream.write(signed.read_bytes())
    print("Detached signature verified. Keep the private key on this computer.")

if __name__=="__main__":
    main()
