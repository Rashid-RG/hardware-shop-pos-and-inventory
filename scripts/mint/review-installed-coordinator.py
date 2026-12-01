#!/usr/bin/env python3
"""Read-only coordinator review under inherited exclusive native locks."""
import os
import re
from pathlib import Path
import subprocess
import sys
from installed_update_mutex import native_update_mutex

def main():
    if os.geteuid()==0 or len(sys.argv)!=2 or not re.fullmatch(r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})",sys.argv[1]):
        raise ValueError("Installed desktop user and candidate version required.")
    state=Path.home()/".local/share/ars-hardware"
    project=Path(__file__).resolve().parents[2]
    if (state/"project").resolve(strict=True)!=project:
        raise ValueError("Registered current release required.")
    with native_update_mutex(state) as fds:
        if fds!=(3,4):
            raise ValueError("Unexpected inherited lock descriptors.")
        env={k:v for k,v in os.environ.items() if k not in ("NODE_OPTIONS","NODE_PATH","NODE_CHANNEL_FD","NODE_UNIQUE_ID")}
        subprocess.run([str(state/"node"),str(project/"scripts/installed-coordinator-entry.mjs"),"--review",sys.argv[1]],pass_fds=fds,env=env,cwd=project,check=True)

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,subprocess.SubprocessError):
        sys.exit("Installed coordinator review blocked; billing was not stopped.")
