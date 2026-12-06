"""Read-only release review using the original installed trust root."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from signed_release_source import verify_publisher_source
from release_fingerprint import fingerprint
from installed_runtime_mapping import verify_links

HEX=re.compile(r"[a-f0-9]{64}")
def read_record(p):
    if p.resolve(strict=True)!=p or not stat.S_ISREG(p.lstat().st_mode) or not 0<p.stat().st_size<=65536:
        raise ValueError("Invalid release receipt.")
    return json.loads(p.read_text())

def sha(p):
    before=p.lstat()
    if p.resolve(strict=True)!=p or not stat.S_ISREG(before.st_mode):
        raise ValueError("Invalid release member.")
    with p.open("rb") as stream:
        value=hashlib.file_digest(stream,"sha256").hexdigest()
    after=p.lstat()
    if (before.st_ino,before.st_dev,before.st_size,before.st_mtime_ns,before.st_ctime_ns)!=(after.st_ino,after.st_dev,after.st_size,after.st_mtime_ns,after.st_ctime_ns):
        raise ValueError("Release member changed.")
    return value

def review(state,project,role,version):
    state,project=Path(state),Path(project)
    if project.resolve(strict=True)!=project or not project.is_dir() or project.stat().st_uid!=os.getuid() or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+",version):
        raise ValueError("Invalid installed release.")
    if read_record(project/"package.json").get("version")!=version:
        raise ValueError("Release version mismatch.")
    runtime=state/"runtime"
    verify_links(project,runtime)
    server=sha(project/"dist/server.cjs")
    sha(project/"dist/index.html")
    if role=="candidate" or project==state/"staged-releases"/version:
        if project!=state/"staged-releases"/version:
            raise ValueError("Candidate is outside managed staging.")
        trust=state/"release-signing-public.pem"
        publisher=verify_publisher_source(project,trust)
        receipt_path=project/".ars-prepared-fingerprint.json"
        receipt_hash=sha(receipt_path)
        receipt=read_record(receipt_path)
        actual=fingerprint(project,runtime,exclude_preparation_receipt=True)
        if (receipt!={"schema":1,"kind":"mint-prepared-build","version":version,
                      "archiveDigest":publisher["archiveDigest"],"digest":actual,
                      "serverDigest":server,"activationAllowed":False}
                or publisher["version"]!=version or sha(receipt_path)!=receipt_hash):
            raise ValueError("Prepared build receipt differs. Stage the release again.")
        release_digest=actual
        provenance="signed-source-and-local-build"
    elif role=="previous":
        # Initial installer provenance is distinct from publisher-signed
        # updates. Match the retained setup identity rather than inventing
        # a signature or accepting an arbitrary executable.
        receipt_path=state/"installation-identity.json"
        receipt_hash=sha(receipt_path)
        saved=read_record(receipt_path)
        if saved.get("installation")!=str(project) or saved.get("desktopUid")!=os.getuid() or saved.get("kind")!="mint-installation-identity-observation":
            raise ValueError("Unrecognized original installation.")
        # observe() requires the current project pointer; after a switch,
        # independently compare its immutable tree and package provenance.
        actual=fingerprint(project,runtime)
        if (saved.get("applicationTreeDigest")!=actual or saved.get("packageManifestDigest")!=sha(project/"PILOT-FILES.json")
                or saved.get("releaseMetadataDigest")!=sha(project/"PILOT-RELEASE.json") or sha(receipt_path)!=receipt_hash):
            raise ValueError("Original installation identity changed.")
        release_digest=actual
        provenance="retained-initial-installation"
    else:
        raise ValueError("Unknown release review role.")
    if sha(project/"dist/server.cjs")!=server:
        raise ValueError("Release executable changed.")
    return {"schema":1,"project":str(project),"version":version,"digest":release_digest,
            "serverDigest":server,"provenance":provenance,"activationAllowed":False}
