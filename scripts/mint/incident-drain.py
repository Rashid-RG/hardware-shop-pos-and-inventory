"""Request protected POS session drain, never kill processes or stop PostgreSQL."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import time
from installation_identity import digest
from switch_journal import sync_dir
from resume_maintenance import open_lock

STATE=Path.home()/".local/share/ars-hardware"
UNIT="ars-hardware.service"

def service():
    props="LoadState,FragmentPath,DropInPaths,NeedDaemonReload,MainPID,ActiveState,SubState,ExecMainCode,ExecMainStatus,RestartPreventExitStatus"
    result=subprocess.run(["systemctl","--user","show",UNIT,"--property="+props],check=True,capture_output=True,text=True,timeout=15)
    return dict(line.split("=",1) for line in result.stdout.splitlines() if "=" in line)

def read_record(path):
    info=path.lstat()
    if path.resolve(strict=True)!=path or not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or not 0<info.st_size<=8192:
        raise ValueError("Invalid incident evidence.")
    raw=path.read_bytes()
    if digest(path)!=hashlib.sha256(raw).hexdigest():
        raise ValueError("Evidence changed.")
    return json.loads(raw),hashlib.sha256(raw).hexdigest()

def validate_service(values,unit):
    if values.get("LoadState")!="loaded" or values.get("FragmentPath")!=str(unit) or values.get("DropInPaths")!="" or values.get("NeedDaemonReload")!="no":
        raise ValueError("Managed service definition not confirmed.")
    # systemd may render the numeric exit status with a symbolic name.
    if values.get("RestartPreventExitStatus")!="23":
        raise ValueError("Installed service does not suppress incident exit restart.")

def main():
    if os.geteuid()==0 or STATE.resolve(strict=True)!=STATE or STATE.stat().st_uid!=os.getuid():
        raise ValueError("Installed desktop user required.")
    project=(STATE/"project").resolve(strict=True)
    runtime=STATE/"runtime"
    if runtime.resolve(strict=True)!=runtime or runtime.stat().st_uid!=os.getuid():
        raise ValueError("Permanent runtime required.")
    if Path(__file__).resolve().parents[2]!=project:
        raise ValueError("Active release mismatch.")
    unit=Path.home()/".config/systemd/user/ars-hardware.service"
    if digest(unit)!=digest(project/"scripts/mint/ars-hardware.service"):
        raise ValueError("Service definition mismatch.")
    with open_lock(STATE/"maintenance.lock") as maintenance,open_lock(STATE/"update.lock") as update:
        for lock in (maintenance,update):
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if any(os.path.lexists(STATE/name) for name in ("maintenance-hold.json","runtime-activation-interrupted.json","runtime-switch-intent.json","installed-update-pending.json","handoff-pending.json","repair-interrupted.json")):
            raise ValueError("Separate maintenance incident requires review.")
        roots=[p for p in (runtime,project) if os.path.lexists(p/".ars-writer-loss.json")]
        if len(roots)!=1:
            raise ValueError("Exactly one retained incident required.")
        root=roots[0]
        incident,sha=read_record(root/".ars-writer-loss.json")
        pid=incident.get("pid")
        if incident.get("schema")!=1 or incident.get("reason") not in ("writer-lease-lost","interrupted-write") or incident.get("reconciliationRequired") is not True or type(pid) is not int or pid<=1:
            raise ValueError("Invalid incident.")
        values=service();validate_service(values,unit)
        if values.get("MainPID")!=str(pid) or values.get("ActiveState")!="active" or values.get("SubState")!="running":
            raise ValueError("Incident does not match active POS.")
        proc=Path("/proc")/str(pid)
        if proc.stat().st_uid!=os.getuid() or (proc/"cwd").resolve(strict=True)!=project or (proc/"exe").resolve(strict=True)!=(STATE/"node").resolve(strict=True):
            raise ValueError("POS process identity mismatch.")
        if not (project/"scripts/writer-loss-drain-request.mjs").is_file() or os.path.lexists(root/".ars-writer-drain.json"):
            raise ValueError("Incident drain unavailable.")
        if read_record(root/".ars-writer-loss.json")[1]!=sha or service().get("MainPID")!=str(pid):
            raise ValueError("Incident changed.")
        request={"schema":1,"kind":"mint-incident-drain-request","pid":pid,"incidentDigest":sha,"requestedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"startupAllowed":False,"recoveryAllowed":False}
        path=root/".ars-writer-drain-request.json"
        with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),"w") as stream:
            json.dump(request,stream);stream.flush();os.fsync(stream.fileno())
        sync_dir(root)
        deadline=time.monotonic()+150
        while time.monotonic()<deadline:
            values=service();validate_service(values,unit)
            if values.get("MainPID")=="0" and values.get("ActiveState") in ("inactive","failed"):
                break
            if values.get("MainPID")!=str(pid):
                raise ValueError("Unexpected service transition.")
            time.sleep(2)
        else:
            raise RuntimeError("Drain not verified. Request retained.")
        if values.get("ExecMainCode")!="1" or values.get("ExecMainStatus")!="23":
            raise ValueError("Protected exit status not verified.")
        receipt,_=read_record(root/".ars-writer-drain.json")
        if receipt.get("schema")!=1 or receipt.get("kind")!="incident-session-drained" or receipt.get("pid")!=pid or receipt.get("incidentDigest")!=sha or receipt.get("poolDrained") is not True or receipt.get("writerSessionClosed") is not True or receipt.get("startupAllowed") is not False or receipt.get("recoveryAllowed") is not False or read_record(root/".ars-writer-loss.json")[1]!=sha:
            raise ValueError("Drain receipt mismatch.")
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1",3000))==0:
                raise ValueError("A POS listener remains.")
        print(json.dumps({"state":"incident-session-drained","startupAllowed":False,"recoveryAllowed":False}))

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError):
        raise SystemExit("Protected incident drain not verified. Evidence retained.")
