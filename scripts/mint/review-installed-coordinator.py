#!/usr/bin/env python3
"""Native coordinator command under inherited exclusive native locks."""
import os
import re
from pathlib import Path
import subprocess
import sys
from installed_update_mutex import native_update_mutex

def main():
    args=sys.argv[1:]
    if os.geteuid()==0:
        raise ValueError("Installed desktop user required.")
    version=r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})"
    if len(args)==1 and re.fullmatch(version,args[0]):
        args=["--review",args[0]]
    if not (args in (["--capabilities"],["--recovery-review"]) or (len(args)==2 and args[0]=="--review" and re.fullmatch(version,args[1])) or (len(args)==4 and args[0]=="--install" and re.fullmatch(version,args[1]) and args[2:]==["--confirmation","INSTALL VERIFIED UPDATE"]) or (len(args)==4 and args[0]=="--recover" and re.fullmatch(r"[a-f0-9]{32}",args[1]) and args[2:]==["--confirmation","RECOVER VERIFIED UPDATE"])):
        raise ValueError("Exact managed candidate and approval required.")
    state=Path.home()/".local/share/ars-hardware"
    project=Path(__file__).resolve().parents[2]
    if (state/"project").resolve(strict=True)!=project:
        raise ValueError("Registered current release required.")
    with native_update_mutex(state) as fds:
        if fds!=(3,4):
            raise ValueError("Unexpected inherited lock descriptors.")
        env={k:v for k,v in os.environ.items() if k not in ("NODE_OPTIONS","NODE_PATH","NODE_CHANNEL_FD","NODE_UNIQUE_ID")}
        script="installed-recovery-review-cli.mjs" if args==["--recovery-review"] else "installed-coordinator-entry.mjs"
        child_args=[] if args==["--recovery-review"] else args
        subprocess.run([str(state/"node"),str(project/"scripts"/script),*child_args],pass_fds=fds,env=env,cwd=project,check=True)

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,subprocess.SubprocessError):
        sys.exit("Installed coordinator command blocked or failed; review retained maintenance evidence.")
