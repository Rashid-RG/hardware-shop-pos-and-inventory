#!/usr/bin/env python3
"""Build acceptance-only DEB. System package installs setup media, not business data."""
import hashlib
import json
import re
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

if len(sys.argv) not in (3,4):
    raise SystemExit("Usage: package-mint-deb.py SOURCE OUTPUT [SIGNED_DOCKER_BUNDLE]")
source,out=map(Path,sys.argv[1:3])
offline=Path(sys.argv[3]).resolve(strict=True) if len(sys.argv)==4 else None
verified=[]
key=Path("release-trust/release-signing-public.pem").resolve(strict=True)
if offline is not None:
    der=subprocess.check_output(["openssl","pkey","-pubin","-in",str(key),"-outform","DER"])
    if hashlib.sha256(der).hexdigest()!="5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6":
        raise SystemExit("Untrusted RS Nextward key")
    manifest=offline/"offline-bundle.json"
    signature=offline/"offline-bundle.sig"
    for file,limit in ((manifest,2*1024*1024),(signature,8192)):
        if file.is_symlink() or not file.is_file() or file.stat().st_size>limit:
            raise SystemExit("Invalid offline bundle metadata")
    subprocess.run(["openssl","dgst","-sha256","-verify",str(key),"-signature",str(signature),str(manifest)],check=True)
    data=json.loads(manifest.read_text())
    if (data.get("version"),data.get("platform"),data.get("arch"))!=(1,"linux","x64"):
        raise SystemExit("Incorrect offline Docker target")
    entries=data.get("files")
    if not isinstance(entries,list) or not 1<=len(entries)<=500:
        raise SystemExit("Invalid offline Docker inventory")
    names=set()
    for entry in entries:
        name=entry.get("name","")
        if entry.get("kind")!="docker-apt-package" or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,170}\.deb",name) or name.lower() in names:
            raise SystemExit("Invalid offline Docker filename")
        names.add(name.lower())
        file=offline/name
        if file.is_symlink() or not file.is_file() or file.stat().st_size!=entry.get("size"):
            raise SystemExit("Offline Docker file size mismatch")
        with file.open("rb") as stream:
            if hashlib.file_digest(stream,"sha256").hexdigest()!=entry.get("sha256"):
                raise SystemExit("Offline Docker file checksum mismatch")
        verified.append(file)
    verified.extend((manifest,signature))
archives=list(source.glob("*.zip"))
if len(archives)!=1:
    raise SystemExit("Expected exactly one validated ZIP")
archive=archives[0]
def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()

digest=sha256_file(archive)
if archive.with_suffix(".zip.sha256").read_text().split()[0]!=digest:
    raise SystemExit("Package checksum mismatch")
out.mkdir(exist_ok=True,parents=True)
with tempfile.TemporaryDirectory() as folder:
    root=Path(folder)
    def put(name,data,mode=0o644):
        target=root/name
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(data if isinstance(data,bytes) else data.encode())
        target.chmod(mode)
    put("DEBIAN/control", """Package: ars-distributor-pilot-setup
Version: 1.0.0
Section: utils
Priority: optional
Architecture: amd64
Maintainer: RS Nextward
Depends: python3 (>= 3.12), python3-gi, gir1.2-gtk-3.0, zenity, policykit-1, xdg-utils, xdg-user-dirs, openssl
Description: ARS Distributor acceptance setup media
 Installs setup launcher only. Run the graphical wizard as the desktop user.
 No business database is created by package installation or removal.
""")
    if offline is not None:
        put("usr/share/ars-distributor-pilot/install-offline-docker.py",Path("scripts/mint/install-offline-docker.py").read_bytes(),0o755)
        put("usr/share/ars-distributor-pilot/release-signing-public.pem",key.read_bytes())
        bundle=root/"usr/share/ars-distributor-pilot/offline-docker"
        bundle.mkdir(parents=True,exist_ok=False)
        for file in verified:
            target_file=bundle/file.name
            shutil.copyfile(file,target_file)
            target_file.chmod(0o644)
            with target_file.open("rb") as stream, file.open("rb") as original:
                if hashlib.file_digest(stream,"sha256").digest()!=hashlib.file_digest(original,"sha256").digest():
                    raise SystemExit("Offline Docker copy mismatch")
    # Stream large offline payloads rather than allocating their full size in RAM.
    payload_target=root/"usr/share/ars-distributor-pilot/payload.zip"
    payload_target.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(archive,payload_target)
    payload_target.chmod(0o644)
    if sha256_file(payload_target)!=digest:
        raise SystemExit("Payload changed during package construction")
    put("usr/share/ars-distributor-pilot/payload.sha256",digest+"\n")
    put("usr/share/ars-distributor-pilot/launch.py",Path("scripts/mint/native-setup-launch.py").read_bytes(),0o755)
    put("usr/share/icons/hicolor/scalable/apps/ars-distributor-pilot.svg",Path("public/ars-official.svg").read_bytes())
    put("usr/share/applications/ars-distributor-pilot-setup.desktop","""[Desktop Entry]
Type=Application
Name=RS Nextward | ARS Distributor Setup
Exec=/usr/bin/python3 /usr/share/ars-distributor-pilot/launch.py
Icon=ars-distributor-pilot
Terminal=false
Categories=System;
""")
    target=out/("ARS-Distributor-Offline-Docker-Setup.deb" if offline is not None else "ARS-Distributor-Setup.deb")
    if target.exists():
        raise SystemExit("Setup package already exists")
    subprocess.run(["dpkg-deb","--root-owner-group","--build",str(root),str(target)],check=True)
    subprocess.run(["dpkg-deb","--info",str(target)],check=True)
    with tempfile.TemporaryDirectory() as extracted:
        subprocess.run(["dpkg-deb","--extract",str(target),extracted],check=True)
        payload=Path(extracted)/"usr/share/ars-distributor-pilot/payload.zip"
        if sha256_file(payload)!=digest:
            raise SystemExit("Extracted payload checksum mismatch")
        subprocess.run([sys.executable,str(Path(extracted)/"usr/share/ars-distributor-pilot/launch.py"),"--verify-payload"],check=True)
    target.with_suffix(".deb.sha256").write_text(sha256_file(target)+"  "+target.name+"\n")
