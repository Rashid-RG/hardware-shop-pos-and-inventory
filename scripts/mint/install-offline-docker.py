#!/usr/bin/env python3
"""Privileged offline Docker installer for root-owned native Setup media only.

Never invoke this from an extracted user-writable source archive.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

MEDIA = Path("/usr/share/ars-distributor-pilot")
FINGERPRINT = "5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C", "HOME": "/root"}
REQUIRED = {"docker.io", "docker-compose-v2"}

def trusted_path(path, directory=False):
    for parent in (path, *path.parents):
        info = parent.lstat()
        if info.st_uid != 0 or info.st_mode & 0o022:
            raise RuntimeError("Offline media is not root-owned and protected.")
        if parent != path or directory:
            if not stat.S_ISDIR(info.st_mode):
                raise RuntimeError("Unexpected offline directory.")
        elif not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Unexpected offline file.")
    return path

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def run(args, **kwargs):
    return subprocess.run(args, env=ENV, check=True, **kwargs)

def verified_packages():
    bundle = trusted_path(MEDIA / "offline-docker", directory=True)
    key = trusted_path(MEDIA / "release-signing-public.pem")
    manifest = trusted_path(bundle / "offline-bundle.json")
    signature = trusted_path(bundle / "offline-bundle.sig")
    if manifest.stat().st_size > 2*1024*1024 or signature.stat().st_size > 8192:
        raise RuntimeError("Offline metadata too large.")
    der = run(["/usr/bin/openssl", "pkey", "-pubin", "-in", str(key), "-outform", "DER"], capture_output=True).stdout
    if hashlib.sha256(der).hexdigest() != FINGERPRINT:
        raise RuntimeError("Untrusted release key.")
    run(["/usr/bin/openssl", "dgst", "-sha256", "-verify", str(key), "-signature", str(signature), str(manifest)], capture_output=True)
    data = json.loads(manifest.read_text())
    if (data.get("version"), data.get("platform"), data.get("arch")) != (1, "linux", "x64"):
        raise RuntimeError("Incorrect offline bundle target.")
    entries = data.get("files")
    if not isinstance(entries, list) or not 1 <= len(entries) <= 500:
        raise RuntimeError("Invalid offline package inventory.")
    packages, names, paths = set(), set(), []
    for entry in entries:
        name = entry.get("name", "")
        if entry.get("kind") != "docker-apt-package" or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,170}\.deb", name) or name.lower() in names:
            raise RuntimeError("Invalid offline APT package entry.")
        names.add(name.lower())
        file = trusted_path(bundle / name)
        if file.stat().st_size != entry.get("size") or digest(file) != entry.get("sha256"):
            raise RuntimeError("Offline package integrity mismatch.")
        package = run(["/usr/bin/dpkg-deb", "-f", str(file), "Package"], capture_output=True, text=True).stdout.strip()
        arch = run(["/usr/bin/dpkg-deb", "-f", str(file), "Architecture"], capture_output=True, text=True).stdout.strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9+.-]+", package) or package in packages or arch not in ("amd64", "all"):
            raise RuntimeError("Invalid package identity or architecture.")
        packages.add(package)
        paths.append(str(file))
    if not REQUIRED <= packages:
        raise RuntimeError("Docker Engine and Compose must both be bundled.")
    return packages, paths

def install():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise RuntimeError("Use the native Setup administrator prompt.")
    trusted_path(Path(__file__).absolute())
    release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
    if release.get("ID", "").strip('"') != "linuxmint" or release.get("UBUNTU_CODENAME", "").strip('"') != "noble":
        raise RuntimeError("Unsupported Linux Mint base.")
    if run(["/usr/bin/dpkg", "--print-architecture"], capture_output=True, text=True).stdout.strip() != "amd64":
        raise RuntimeError("Unsupported architecture.")
    if Path("/usr/bin/docker").exists() or Path("/var/lib/docker").exists():
        raise RuntimeError("Existing Docker runtime or data retained; offline bootstrap blocked.")
    packages, paths = verified_packages()
    args = ["/usr/bin/apt-get", "--no-download", "--no-remove", "--no-upgrade", "--no-install-recommends"]
    plan = run([*args, "--simulate", "install", *paths], capture_output=True, text=True).stdout
    for line in plan.splitlines():
        if line.startswith("Remv ") or re.match(r"^Inst \S+ \[", line):
            raise RuntimeError("Offline installation would remove or upgrade existing software.")
        if line.startswith("Inst ") and line.split()[1].split(":")[0] not in packages:
            raise RuntimeError("Offline dependency is not in the signed bundle.")
    run([*args, "--assume-yes", "install", *paths])

if __name__ == "__main__":
    install()
