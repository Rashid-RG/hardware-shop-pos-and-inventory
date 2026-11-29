#!/usr/bin/env python3
"""Collect Docker Engine APT dependencies on a matching, disposable Mint reference PC.

Downloads only; does not install, start services, change repositories or touch data.
The reference image must match the intended offline target baseline.
Review publisher provenance and sign the resulting inventory before distribution.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

PACKAGES = ("docker.io", "docker-compose-v2")

def collect(output):
    if os.geteuid() == 0:
        raise RuntimeError("Run collection as an unprivileged release operator.")
    release = {}
    for line in Path("/etc/os-release").read_text().splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            release[key] = value.strip('"')
    arch = subprocess.check_output(["dpkg", "--print-architecture"], text=True).strip()
    if release.get("ID") != "linuxmint" or arch != "amd64" or release.get("UBUNTU_CODENAME") != "noble":
        raise RuntimeError("Collection currently supports Ubuntu 24.04-based Linux Mint x64 only.")
    if shutil.which("docker"):
        raise RuntimeError("Use a clean reference system without Docker.")
    output = Path(output).resolve()
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    archives = output / "archives"
    archives.mkdir(mode=0o700)
    (archives / "partial").mkdir(mode=0o700)
    env = {"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": os.environ["HOME"]}
    args = ["/usr/bin/apt-get", "-o", "Debug::NoLocking=true",
            "-o", "Dir::Cache::archives=" + str(archives),
            "-o", "Dir::Cache::pkgcache=", "-o", "Dir::Cache::srcpkgcache=",
            "-o", "APT::Get::AllowUnauthenticated=false",
            "-o", "Acquire::AllowInsecureRepositories=false",
            "-o", "Acquire::AllowDowngradeToInsecureRepositories=false",
            "--no-remove", "--no-install-recommends"]
    plan = subprocess.run([*args, "--simulate", "install", *PACKAGES],
                          env=env, check=True, capture_output=True, text=True).stdout
    if re.search(r"^Remv |^Inst \S+ \[", plan, re.M):
        raise RuntimeError("Reference plan would remove or upgrade existing packages.")
    subprocess.run([*args, "--download-only", "--assume-yes", "install", *PACKAGES],
                   env=env, check=True)
    files = []
    for file in sorted(archives.glob("*.deb")):
        if file.is_symlink() or not file.is_file():
            raise RuntimeError("Unexpected APT archive.")
        package = subprocess.check_output(["dpkg-deb", "-f", str(file), "Package"], text=True).strip()
        with file.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        files.append({"name": file.name, "package": package, "kind": "docker-apt-package",
                      "size": file.stat().st_size, "sha256": digest})
    if not set(PACKAGES).issubset({file["package"] for file in files}):
        raise RuntimeError("Docker prerequisite downloads incomplete.")
    with Path("/var/lib/dpkg/status").open("rb") as stream:
        baseline = hashlib.file_digest(stream, "sha256").hexdigest()
    inventory = {"version": 1, "distribution": release.get("ID"),
                 "distributionVersion": release.get("VERSION_ID"),
                 "ubuntuCodename": release.get("UBUNTU_CODENAME"), "architecture": arch,
                 "referenceStatusSha256": baseline, "files": files}
    (output / "collection.json").write_text(json.dumps(inventory, indent=2) + "\n")
    # Keep reference evidence separate from the exact flat signing directory.
    bundle = output / "offline-docker"
    bundle.mkdir(mode=0o700)
    entries = []
    for entry in files:
        original = entry["name"]
        # APT filenames may contain epoch escapes or plus signs. Use a
        # content-addressed safe name; dpkg reads package identity from the DEB.
        name = entry["sha256"] + ".deb"
        target = bundle / name
        with (archives / original).open("rb") as source, target.open("xb") as dest:
            shutil.copyfileobj(source, dest)
        with target.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != entry["sha256"]:
                raise RuntimeError("Package changed during collection")
        entries.append({**{key: entry[key] for key in ("kind", "size", "sha256")}, "name": name})
    manifest = {"version": 1, "platform": "linux", "arch": "x64", "files": entries}
    with (bundle / "offline-bundle.json").open("x") as stream:
        json.dump(manifest, stream, indent=2)
        stream.write("\n")
    print("Reference-specific Docker APT packages collected; review and sign offline-docker locally. No installation performed.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output")
    collect(parser.parse_args().output)
