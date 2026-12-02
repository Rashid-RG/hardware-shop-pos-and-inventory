"""Native lock owner for incident approval observation. Never starts the POS."""
import os
from pathlib import Path
import subprocess
import sys
from installed_update_mutex import native_update_mutex, verify_inherited_locks

STATE=Path.home()/".local/share/ars-hardware"

def main():
    if os.geteuid()==0 or len(sys.argv) not in (5,6):
        raise ValueError("Explicit desktop incident context required.")
    project=(STATE/"project").resolve(strict=True)
    if Path(__file__).resolve().parents[2]!=project or Path(sys.argv[1])!=STATE/"runtime":
        raise ValueError("Installed runtime mismatch.")
    payload=sys.stdin.buffer.read(16385)
    if not payload or len(payload)>16384:
        raise ValueError("Invalid review input.")
    action=sys.argv[5] if len(sys.argv)==6 else 'VERIFY ADMIN REVIEW'
    if action not in ('VERIFY ADMIN REVIEW','EXPORT SUPPORT RECOVERY REQUEST','IMPORT SUPPORT RECOVERY APPROVAL','COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT','CLOSE SIGNED SUPPORT INCIDENT','CLOSE VERIFIED WRITER INCIDENT'):
        raise ValueError('Unsupported review action.')
    with native_update_mutex(STATE) as fds:
        result=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-approval-workflow.mjs"),*sys.argv[1:5],action],input=payload,cwd=project,env={**os.environ,"ARS_MINT_LOCK_FDS":",".join(map(str,fds))},pass_fds=fds,capture_output=True,timeout=3500)
        verify_inherited_locks(STATE,fds)
        if result.returncode!=0 or len(result.stdout)>65536:
            raise ValueError("Protected review unavailable.")
        sys.stdout.buffer.write(result.stdout)

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError):
        sys.exit("Protected native administrator review unavailable. No startup authorized.")
