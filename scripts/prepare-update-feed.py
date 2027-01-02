#!/usr/bin/env python3
"""Prepare both platform update bundles from one exact, committed release.

Offline packaging only: does not publish, generate production keys, or activate POS.
"""
import argparse
from contextlib import nullcontext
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

def verify_feed(root,version,public_key,*,commit=None,windows_only=False):
    """Read-only verification of the exact signed public assets before publishing."""
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Invalid feed directory.")
    for platform,name in ((("windows","release.zip"),) if windows_only else (("windows","release.zip"),("linux-mint","release.tar.gz"))):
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


WINDOWS_MAINTENANCE_REQUIRED = {
    "scripts/writer-loss-credit-review.mjs",
    "scripts/writer-loss-packed-review.mjs",
    "scripts/windows-held-timeout-review.mjs",
    "scripts/writer-loss-setup-review.mjs",
    "scripts/writer-loss-authenticated-handoff.mjs",
    "scripts/writer-loss-review-decision.mjs",
    "Maintenance-ARS-Distributor.vbs",
    "scripts/windows-maintenance-center.ps1",
    "scripts/open-windows-registered-maintenance.ps1",
    "scripts/windows-direct-maintenance-shortcut.ps1",
    "scripts/windows-maintenance-viewport.ps1",
    "scripts/windows-setup-ui.ps1",
    "scripts/windows-setup-destination.ps1",
    "scripts/windows-fresh-permanent-runtime.ps1",
    "scripts/windows-runtime-paths.ps1",
    "scripts/windows-installed-release-review.ps1",
    "scripts/windows-coordinator-shutdown-binding.ps1",
    "scripts/windows-managed-test-transition-policy.ps1",
    "scripts/windows-managed-test-transition-policy.mjs",
    "scripts/windows-managed-test-transition.mjs",
    "scripts/windows-managed-desktop-session-binding.mjs",
    "scripts/windows-managed-desktop-restart-review.mjs",
    "scripts/windows-managed-restart-shortcut.ps1",
    "scripts/windows-publisher-source.ps1",
    "scripts/resolve-installed-operational-release.mjs",
    "scripts/show-windows-installed-recovery.ps1",
    "scripts/installed-coordinator-entry.mjs",
    "scripts/windows-update-status.mjs",
    "scripts/show-windows-recovery-center.ps1",
    "scripts/show-windows-installed-update.ps1",
    "scripts/show-windows-installed-recovery-review.ps1",
    "scripts/windows-prepare-offered-update.mjs",
    "scripts/windows-offered-update-preparation.mjs",
    "scripts/verify-desktop-startup-incident.mjs",
    "scripts/desktop-startup-incident.mjs",
}

def assert_windows_maintenance_inventory(names):
    missing = WINDOWS_MAINTENANCE_REQUIRED.difference(names)
    if missing:
        raise ValueError("Missing Windows maintenance components: " + ", ".join(sorted(missing)))

NATIVE_COMPONENTS = {
    "installer-runtime/maintenance-supervisor.exe",
    "installer-runtime/desktop-host/ARS-Distributors.exe",
    "installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll",
    "installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll",
    "installer-runtime/desktop-host/WebView2Loader.dll",
}

def windows_native_payload(archive, expected_sha256, commit, version):
    """Require the approved CI artifact's exact digest and release binding.

    A receipt is not a signature. The authorized publisher must obtain the
    digest from the successful run for the approved commit independently.
    """
    if (archive is None or archive.is_symlink() or not archive.is_file()
            or not 0 < archive.stat().st_size <= 100*1024*1024
            or not isinstance(expected_sha256,str) or not re.fullmatch(r"[a-f0-9]{64}",expected_sha256)):
        raise ValueError("Exact CI native component ZIP and approved SHA-256 required.")
    with archive.open("rb") as stream:
        data=stream.read(100*1024*1024+1)
    if len(data)>100*1024*1024 or hashlib.sha256(data).hexdigest()!=expected_sha256:
        raise ValueError("Native component archive checksum mismatch.")
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        entries=source.infolist()
        files=[i for i in entries if not i.is_dir()]
        # .NET ZIP output can contain directory entries; accept only the
        # exact expected parent directories, never arbitrary payloads.
        dirs={str(parent)+"/" for name in NATIVE_COMPONENTS for parent in PurePosixPath(name).parents if str(parent)!="."}
        if (len({i.filename.casefold() for i in entries})!=len(entries)
                or {i.filename for i in files}!=NATIVE_COMPONENTS|{"native-components.json"}
                or any(i.filename not in dirs or i.file_size!=0 for i in entries if i.is_dir())):
            raise ValueError("Unexpected native component inventory.")
        receipt=source.getinfo("native-components.json")
        if not 0<receipt.file_size<=8192:
            raise ValueError("Invalid native component receipt.")
        record=json.loads(source.read(receipt))
        if (not isinstance(record,dict) or set(record)!={"schema","kind","commit","version","files","activationAllowed"}
                or type(record["schema"]) is not int or record["schema"]!=1
                or record["kind"]!="windows-update-native-components" or record["commit"]!=commit
                or record["version"]!=version or record["activationAllowed"] is not False
                or not isinstance(record["files"],dict) or set(record["files"])!=NATIVE_COMPONENTS):
            raise ValueError("Native component release binding mismatch.")
        result={}
        for name in sorted(NATIVE_COMPONENTS):
            entry=source.getinfo(name)
            if not 2<=entry.file_size<=20*1024*1024:
                raise ValueError("Invalid native component size.")
            content=source.read(entry)
            if not content.startswith(b"MZ") or hashlib.sha256(content).hexdigest()!=record["files"][name]:
                raise ValueError("Native component checksum or executable format mismatch.")
            result[name]=content
        return result

def prepare(commit,version,private_key,public_key,output,windows_rclone_archive=None,windows_native_archive=None,windows_native_sha256=None,windows_only=False):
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
    # Native desktop releases must carry the matching compiled host and
    # supervisor. Older source-only fixture releases keep their original path.
    if "scripts/windows-desktop-host.cs" in by_name:
        assert_windows_maintenance_inventory(by_name)
        native=windows_native_payload(windows_native_archive,windows_native_sha256,commit,version)
        if any(name.casefold() in seen or name in windows_runtime for name in native):
            raise ValueError("Native component collides with release source.")
        windows_runtime.update(native)
        windows_runtime["PILOT-FILES.json"]=(json.dumps({
            name:{"sha256":hashlib.sha256(value).hexdigest(),"mode":420}
            for name,value in windows_runtime.items() if name!="PILOT-FILES.json"
        },sort_keys=True)+"\n").encode()
    elif windows_native_archive is not None or windows_native_sha256 is not None:
        raise ValueError("Release does not declare a native Windows desktop host.")
    with tempfile.TemporaryDirectory(prefix=".ars-feed-",dir=output.parent) as tmp:
        temp=Path(tmp)
        stage=temp/"feed"
        stage.mkdir(mode=0o700)
        windows=temp/"release.zip"
        mint=temp/"release.tar.gz"
        total=0
        with zipfile.ZipFile(windows,"w",compression=zipfile.ZIP_DEFLATED) as z, (nullcontext(None) if windows_only else tarfile.open(mint,"w:gz")) as t:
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
                if t is not None:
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
        for platform,archive in ((("windows",windows),) if windows_only else (("windows",windows),("linux-mint",mint))):
            notes = ""
            if platform == "windows" and version == "1.1.18":
                notes = ("Clearer invoice and payment rows with pending and uncovered balances.\n"
                         "Search cheques by bank or invoice, filter by due date and follow their timeline.\n"
                         "Short receipts, retail and wholesale pricing, manual records, stock counts and payroll controls.")
            if platform == "windows" and version == "1.1.19":
                notes = ("Check the Epson paper size and print an alignment page before billing.\n"
                         "Guided recovery and separate email permissions on configured installations.\n"
                         "Phone enrollment requires a connected recovery service.")
            if platform == "windows" and version == "1.1.20":
                notes = ("Review invoices and payments in shorter windows.\n"
                         "Find customer balances and switch between retail and wholesale billing.\n"
                         "Open business recovery above the optional phone instructions.")
            if platform == "windows" and version == "1.1.21":
                notes = ("Use saved selling units for tile quotations and returns.\n"
                         "Review invoice payments and delivery details in one view.\n"
                         "Check invoice discounts and import costs with decimal rounding.")
            if platform == "windows" and version == "1.1.22":
                notes = ("Start new invoices with wholesale prices for managers. Keep customer pricing preferences.\n"
                         "Set up pieces and boxes together and see full boxes plus loose pieces in Billing.\n"
                         "Check when a box costs more than the same number of pieces before saving prices.")
            signer.sign_release(platform,version,archive,private_key,public_key,stage/platform,notes=notes,commit=commit)
        verify_feed(stage,version,public_key,commit=commit,windows_only=windows_only)
        # Only signed public artifacts are exported; never copy signing keys.
        (stage/"release-record.json").write_text(json.dumps({"commit":commit,"version":version,"published":False,"liveUpdatesApproved":False,**({"platforms":["windows"]} if windows_only else {})},sort_keys=True)+"\n")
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
    parser.add_argument("--windows-native-archive",type=Path,help="Native components ZIP from the successful CI run for this exact commit.")
    parser.add_argument("--windows-native-sha256",help="Independently approved SHA-256 of that CI ZIP.")
    parser.add_argument("--windows-only",action="store_true",help="Explicit Windows-only release; does not sign a Mint archive.")
    prepare(**vars(parser.parse_args()))
