#!/usr/bin/env python3
"""Create an acceptance package from committed files and an optional CI runtime."""
import hashlib, json, pathlib, subprocess, sys, zipfile, base64, argparse
from offline_archive import append_verified_offline_payload
parser=argparse.ArgumentParser()
parser.add_argument("commit")
parser.add_argument("target")
parser.add_argument("runtime", nargs="?", type=pathlib.Path)
parser.add_argument("--offline-payload", type=pathlib.Path)
parser.add_argument("--platform", choices=("win32","linux"))
parser.add_argument("--test-issuer-file",type=pathlib.Path,help="Public Ed25519 SPKI for fresh Windows TEST registration only")
parser.add_argument("--test-mail-origin-file",type=pathlib.Path,help="Opt in to the pinned Windows TEST relay. Public HTTPS origin only.")
args=parser.parse_args()
mail_origin=None
if args.test_mail_origin_file:
    if args.platform=="linux" or args.runtime or args.test_mail_origin_file.stat().st_size>128:
        parser.error("Expected a Windows-only TEST origin")
    mail_origin=args.test_mail_origin_file.read_bytes().rstrip(b"\r\n")
    if hashlib.sha256(mail_origin).hexdigest()!="3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed":
        parser.error("Unknown TEST relay origin")
issuer=None
if args.test_issuer_file:
    if args.platform=="linux" or args.test_issuer_file.stat().st_size>128:
        parser.error("Expected a Windows TEST public key")
    issuer=args.test_issuer_file.read_text(encoding="ascii").strip()
    der=base64.b64decode(issuer,validate=True)
    if len(der)!=44 or not der.startswith(bytes.fromhex("302a300506032b6570032100")) or base64.b64encode(der).decode()!=issuer:
        parser.error("Expected canonical Ed25519 public SPKI")
commit,target,runtime=args.commit,args.target,args.runtime
if bool(args.offline_payload)!=bool(args.platform):
    parser.error("Offline payload and target platform must be supplied together")
if args.platform=="linux" and not runtime:
    parser.error("Offline Mint payload requires bundled Node runtime")
if args.platform=="win32" and runtime:
    parser.error("Windows Node runtime is added by the native EXE builder")
actual = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
if actual != commit:
    raise SystemExit("Checked out commit does not match requested release identity")
out = pathlib.Path(target)
out.mkdir(parents=True, exist_ok=True)
files = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", "-z", commit]).decode().split("\0")
public_key = "release-trust/release-signing-public.pem"
expected_fingerprint = "5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6"
key_bytes = subprocess.check_output(["git", "show", commit + ":" + public_key])
key_lines = key_bytes.decode("ascii").splitlines()
if len(key_lines) < 3 or key_lines[0] != "-----BEGIN PUBLIC KEY-----" or key_lines[-1] != "-----END PUBLIC KEY-----" or hashlib.sha256(base64.b64decode("".join(key_lines[1:-1]), validate=True)).hexdigest() != expected_fingerprint:
    raise SystemExit("RS Nextward public key fingerprint mismatch")
required = {public_key, "package.json", "package-lock.json", "Launch-Hardware-POS.vbs", "Start-Hardware-POS.bat", "scripts/mint/install.sh", "docs/v1-shop-opening-acceptance.md"}
if not required.issubset(files):
    raise SystemExit("Required installation files missing")
def allowed(name):
    p = pathlib.PurePosixPath(name)
    if any(x in {".git", "node_modules", "dist", "uploads", "backups"} for x in p.parts):
        return False
    if p.name.startswith(".env") and p.name not in {".env.example", ".env.local.example"}:
        return False
    if any(part.casefold() in {"cloud-credentials","account-credentials"} for part in p.parts) or p.name.casefold()=="rclone.conf" or p.suffix.lower()==".dpapi":
        return False
    if 'owner-tools' in {part.casefold() for part in p.parts} or p.name.casefold().startswith(('rsn-request-', 'rsn-test-')):
        return False
    if name.casefold() in {"rsn-pilot-issuer.txt","rsn-pilot-mail.txt"}:
        return False
    if name == public_key:
        return True
    if p.suffix.lower() in {".pem", ".key", ".p12", ".pfx", ".dump", ".backup", ".sqlite", ".db"}:
        return False
    return True
offline=[]
if args.offline_payload:
    # Only run the verifier and lockfile from an unchanged release checkout.
    if subprocess.check_output(["git","status","--porcelain","--untracked-files=no"],text=True).strip():
        raise SystemExit("Offline packaging requires an unchanged release checkout")
    offline=json.loads(subprocess.check_output(["node","scripts/verify-offline-release-payload.mjs",str(args.offline_payload.resolve(strict=True)),args.platform],text=True))
name = "ARS-Distributor-v1.0-pilot-" + commit[:12] + ("-offline-payload-"+args.platform if offline else "") + ".zip"
archive = out / name
# git archive reads only committed files, not the runner workspace or runtime.
paths = sorted(x for x in files if x and allowed(x))
with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as z:
    for path in paths:
        data = subprocess.check_output(["git", "show", commit + ":" + path])
        item = zipfile.ZipInfo("ARS-Distributor/" + path, (2026, 1, 1, 0, 0, 0))
        item.compress_type = zipfile.ZIP_DEFLATED
        mode = subprocess.check_output(["git", "ls-tree", commit, "--", path], text=True).split()[0]
        item.create_system = 3
        item.external_attr = (int(mode, 8) & 0xffff) << 16
        z.writestr(item, data)
    if mail_origin:
        z.writestr("ARS-Distributor/rsn-pilot-mail.txt",mail_origin)
    if issuer:
        z.writestr("ARS-Distributor/rsn-pilot-issuer.txt",issuer)
    if runtime:
        payload = runtime.read_bytes()
        z.writestr("ARS-Distributor/installer-runtime/node-linux-x64.tar.gz", payload)
        z.writestr("ARS-Distributor/installer-runtime/node-linux-x64.sha256", hashlib.sha256(payload).hexdigest()+"\n")
    if offline:
        append_verified_offline_payload(z, args.offline_payload, offline)
    icon=pathlib.Path(target)/"ars-desktop.ico"
    if icon.is_file():
        z.writestr("ARS-Distributor/public/ars-desktop.ico",icon.read_bytes())
    z.writestr("ARS-Distributor/PILOT-RELEASE.json", json.dumps({"commit":commit,"status":"acceptance-only","liveUpdatesApproved":False}, sort_keys=True)+"\n")
with zipfile.ZipFile(archive,"a",compression=zipfile.ZIP_DEFLATED) as z:
    manifest={}
    for item in z.infolist():
        path=item.filename.removeprefix("ARS-Distributor/")
        mode=(item.external_attr >> 16) & 0o777
        with z.open(item) as stream:
            manifest[path]={"sha256":hashlib.file_digest(stream,"sha256").hexdigest(),"mode":mode or 0o644}
    z.writestr("ARS-Distributor/PILOT-FILES.json",json.dumps(manifest,sort_keys=True)+"\n")
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    assert not any('/owner-tools/' in f.casefold() or pathlib.PurePosixPath(f).name.casefold().startswith(('rsn-request-', 'rsn-test-')) for f in z.namelist()), 'Unexpected owner-only material'
    assert all("ARS-Distributor/" + f in z.namelist() for f in required)
with archive.open("rb") as stream:
    digest = hashlib.file_digest(stream,"sha256").hexdigest()
(out / (name + ".sha256")).write_text(digest + "  " + name + "\n")
if icon.is_file():
    icon.unlink()
print("Acceptance package:", name, digest)
