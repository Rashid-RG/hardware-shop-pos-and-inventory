#!/usr/bin/env python3
"""Native service operations used by the installed update coordinator.

All mutating service operations require the two inherited kernel locks.
This helper does not select releases, clear holds, or restore databases.
"""
import argparse
import datetime
import hashlib
import socket
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from installed_update_mutex import verify_inherited_locks
from maintenance_backup import stopped, check_database_clients
from resume_maintenance import active_process, wait_for_current_release
from startup_guard import startup_allowed, migration_mapping_valid
from switch_journal import sync_dir
from installed_runtime_mapping import verify_links

STATE = Path.home()/".local/share/ars-hardware"
UNIT = "ars-hardware.service"

def read_record(file):
    if file.is_symlink() or not file.is_file() or not 0 < file.stat().st_size <= 65536:
        raise ValueError("Invalid installed native evidence.")
    return json.loads(file.read_text())

def plain_project(project):
    p=Path(project)
    if not p.is_absolute() or p.resolve(strict=True)!=p or not p.is_dir() or p.stat().st_uid!=os.getuid():
        raise ValueError("Invalid managed release directory.")
    verify_links(p,STATE/"runtime")
    return p

def assert_service():
    guard=STATE/"update-tools/startup_guard.py"
    if guard.is_symlink() or not guard.is_file() or "installed-update-pending.json" not in guard.read_text():
        raise ValueError("Installed service guard must support the global update hold.")
    raw=subprocess.check_output(["systemctl","--user","show",UNIT,"--property=ExecCondition,WorkingDirectory,ExecStart"],text=True,timeout=15)
    if str(guard) not in raw or "WorkingDirectory="+str(STATE/"project") not in raw or str(STATE/"node") not in raw or "dist/server.cjs" not in raw:
        raise ValueError("Unrecognized installed service definition.")
    if not migration_mapping_valid(STATE):
        raise ValueError("Permanent runtime migration incomplete.")

def check_hold(identifier,previous,candidate):
    hold=read_record(STATE/"installed-update-pending.json")
    if hold!={"schema":1,"kind":"installed-update-pending","id":identifier,"previous":previous,"candidate":candidate,"activationAllowed":False}:
        raise ValueError("Bound global maintenance hold required.")

def shutdown(identifier,previous,candidate,old_project,recover):
    check_hold(identifier,previous,candidate)
    assert_service()
    old=plain_project(old_project)
    hold=STATE/"maintenance-hold.json"
    if recover:
        existing=read_record(hold)
        if existing.get("purpose")!="installed-update" or existing.get("id")!=identifier or existing.get("previousProject")!=str(old):
            raise ValueError("Recovery shutdown evidence mismatch.")
        # An interrupted transaction must not terminate an unknown listener
        # or automatically stop a service that has already resumed billing.
        stopped()
    else:
        if (STATE/"project").resolve(strict=True)!=old:
            raise ValueError("Previous managed release no longer selected.")
        if os.path.lexists(hold):
            raise ValueError("Existing maintenance incident must be reviewed.")
        instance=active_process()
        if instance is None:
            raise ValueError("Expected healthy running POS required before fresh update.")
        with hold.open("x") as stream:
            json.dump({"schema":1,"purpose":"installed-update","id":identifier,"previousProject":str(old),"pid":instance[0],"started":instance[1],"createdAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"activationAllowed":False},stream)
            stream.flush()
            os.fsync(stream.fileno())
        sync_dir(STATE)
        check_hold(identifier,previous,candidate)
        if active_process()!=instance:
            raise ValueError("Managed application identity changed before shutdown.")
        subprocess.run(["systemctl","--user","stop",UNIT],check=True,timeout=180)
        stopped()
    # Check for foreign clients before the coordinator acquires its session.
    check_database_clients(old)
    return {"stopped":True}

def restart(project,version):
    assert_service()
    selected=plain_project(project)
    if (STATE/"project").resolve(strict=True)!=selected or not startup_allowed(STATE):
        raise ValueError("Selected release startup is blocked.")
    if read_record(selected/"package.json").get("version")!=version:
        raise ValueError("Selected release version differs.")
    # If service startup was already completed after interrupted acknowledgement,
    # independently verify that same instance rather than stopping it.
    instance=active_process()
    if instance is None:
        stopped()
        subprocess.run(["systemctl","--user","start",UNIT],check=True,timeout=180)
    wait_for_current_release(selected,version,state=STATE)
    final=active_process()
    if final is None or (instance is not None and final!=instance):
        raise ValueError("Selected service process changed.")
    return {"verified":True,"pid":final[0],"version":version}

def assert_incident_stopped(sha,pid):
    if not re.fullmatch(r"[a-f0-9]{64}",sha or "") or not re.fullmatch(r"[1-9][0-9]{0,9}",pid or ""):
        raise ValueError("Bound incident required.")
    assert_service()
    guard=STATE/"update-tools/startup_guard.py"
    if ".ars-writer-recovery-pending.json" not in guard.read_text():
        raise ValueError("Installed recovery startup guard upgrade required.")
    root=STATE/"runtime"
    marker=root/".ars-writer-loss.json"
    drain_path=root/".ars-writer-drain.json"
    if not os.path.lexists(marker) or not os.path.lexists(drain_path):
        hold=read_record(root/".ars-writer-recovery-pending.json")
        if hold.get("kind")!="writer-loss-closure-pending" or hold.get("incidentDigest")!=sha or hold.get("startupAllowed") is not False or hold.get("recoveryAllowed") is not False:
            raise ValueError("Bound closure hold required.")
        folder=root/"writer-loss-closed"/sha
        if folder.resolve(strict=True)!=folder:
            raise ValueError("Invalid closure archive.")
        decision=read_record(folder/"closure-decision.json")
        if decision.get("kind")!="writer-loss-closure-decision" or decision.get("binding",{}).get("incidentDigest")!=sha or decision.get("operationalReady") is not False:
            raise ValueError("Bound closure decision required.")
        for name in (".ars-writer-loss.json",".ars-writer-drain.json"):
            copy=folder/name
            read_record(copy)
            wanted=decision.get("files",{}).get(name,"")
            if not re.fullmatch(r"[a-f0-9]{64}",wanted) or hashlib.sha256(copy.read_bytes()).hexdigest()!=wanted:
                raise ValueError("Archived process evidence differs.")
            live=root/name
            if os.path.lexists(live):
                read_record(live)
                if hashlib.sha256(live.read_bytes()).hexdigest()!=wanted:
                    raise ValueError("Live process evidence differs.")
        marker=folder/".ars-writer-loss.json"
        drain_path=folder/".ars-writer-drain.json"
    incident=read_record(marker)
    drain=read_record(drain_path)
    if hashlib.sha256(marker.read_bytes()).hexdigest()!=sha or incident.get("schema")!=1 or incident.get("reconciliationRequired") is not True or incident.get("pid")!=int(pid) or drain.get("kind")!="incident-session-drained" or drain.get("incidentDigest")!=sha or drain.get("pid")!=int(pid) or drain.get("poolDrained") is not True or drain.get("writerSessionClosed") is not True or drain.get("startupAllowed") is not False or drain.get("recoveryAllowed") is not False:
        raise ValueError("Incident and drain evidence mismatch.")
    fields="MainPID,ActiveState,SubState,ExecMainCode,ExecMainStatus,RestartPreventExitStatus,ControlPID"
    raw=subprocess.check_output(["systemctl","--user","show",UNIT,"--property="+fields],text=True,timeout=15)
    values=dict(line.split("=",1) for line in raw.splitlines() if "=" in line)
    if values.get("MainPID")!="0" or values.get("ControlPID")!="0" or values.get("ActiveState") not in ("failed","inactive") or values.get("ExecMainCode")!="1" or values.get("ExecMainStatus")!="23" or values.get("RestartPreventExitStatus")!="23" or Path("/proc",pid).exists():
        raise ValueError("Protected service exit not confirmed.")
    with socket.socket() as probe:
        probe.settimeout(1)
        if probe.connect_ex(("127.0.0.1",3000))==0:
            raise ValueError("POS listener remains.")
    return {"stopped":True,"incidentDigest":sha,"pid":int(pid),"startupAllowed":False,"recoveryAllowed":False}

def assert_recovery_stopped(sha,authorization_digest):
    # Incident drain deliberately exits 23. Do not weaken the ordinary
    # maintenance stopped() check, which requires an inactive/dead service.
    if any(not re.fullmatch(r"[a-f0-9]{64}",v or "") for v in (sha,authorization_digest)):
        raise ValueError("Bound recovery authorization required.")
    assert_service()
    root=STATE/"runtime"
    folder=root/"writer-loss-closed"/sha
    if folder.resolve(strict=True)!=folder:
        raise ValueError("Invalid recovery archive.")
    pending=read_record(root/".ars-writer-restart-pending.json")
    auth_path=folder/"restart-authorization.json"
    auth=read_record(auth_path)
    decision_path=folder/"closure-decision.json"
    decision=read_record(decision_path)
    if pending.get("kind")!="writer-loss-restart-pending" or pending.get("incidentDigest")!=sha or pending.get("authorizationDigest")!=authorization_digest or pending.get("startupAllowed") is not False or pending.get("recoveryAllowed") is not False or hashlib.sha256(auth_path.read_bytes()).hexdigest()!=authorization_digest or auth.get("kind")!="writer-loss-restart-authorization" or auth.get("binding",{}).get("incidentDigest")!=sha or auth.get("instanceDigest") is not None or auth.get("operationalReady") is not False or auth.get("liveRestorePerformed") is not False or hashlib.sha256(decision_path.read_bytes()).hexdigest()!=auth.get("decisionDigest") or decision.get("binding")!=auth.get("binding"):
        raise ValueError("Recovery authorization mismatch.")
    marker=folder/".ars-writer-loss.json"
    drain_path=folder/".ars-writer-drain.json"
    incident=read_record(marker)
    drain=read_record(drain_path)
    pid=auth.get("previousPid")
    if type(pid) is not int or pid<1 or hashlib.sha256(marker.read_bytes()).hexdigest()!=sha or decision.get("files",{}).get(".ars-writer-loss.json")!=sha or decision.get("files",{}).get(".ars-writer-drain.json")!=hashlib.sha256(drain_path.read_bytes()).hexdigest() or incident.get("pid")!=pid or drain.get("pid")!=pid or drain.get("incidentDigest")!=sha or drain.get("kind")!="incident-session-drained" or drain.get("poolDrained") is not True or drain.get("writerSessionClosed") is not True or drain.get("startupAllowed") is not False or drain.get("recoveryAllowed") is not False:
        raise ValueError("Archived drain proof mismatch.")
    fields="MainPID,ActiveState,SubState,ExecMainCode,ExecMainStatus,RestartPreventExitStatus,ControlPID"
    raw=subprocess.check_output(["systemctl","--user","show",UNIT,"--property="+fields],text=True,timeout=15)
    values=dict(line.split("=",1) for line in raw.splitlines() if "=" in line)
    if values.get("MainPID")!="0" or values.get("ControlPID")!="0" or values.get("ActiveState") not in ("failed","inactive") or values.get("ExecMainCode")!="1" or values.get("ExecMainStatus")!="23" or values.get("RestartPreventExitStatus")!="23" or Path("/proc",str(pid)).exists():
        raise ValueError("Protected service exit not confirmed.")
    with socket.socket() as probe:
        probe.settimeout(1)
        if probe.connect_ex(("127.0.0.1",3000))==0:
            raise ValueError("POS listener remains.")
    return {"stopped":True,"incidentDigest":sha,"authorizationDigest":authorization_digest}

def restart_incident(args):
    assert_service()
    project=plain_project(args.project)
    if any(not re.fullmatch(r"[a-f0-9]{64}",v or "") for v in (args.incident_digest,args.authorization_digest,args.release_digest,args.server_digest)) or (STATE/"project").resolve(strict=True)!=project:
        raise ValueError("Bound incident restart required.")
    receipt_path=STATE/"runtime"/"writer-loss-closed"/args.incident_digest/"restart-authorization.json"
    receipt=read_record(receipt_path)
    if receipt_path.resolve(strict=True)!=receipt_path or hashlib.sha256(receipt_path.read_bytes()).hexdigest()!=args.authorization_digest or receipt.get("kind")!="writer-loss-restart-authorization" or receipt.get("binding",{}).get("incidentDigest")!=args.incident_digest or receipt.get("binding",{}).get("releaseDigest")!=args.release_digest or receipt.get("project")!=str(project) or receipt.get("version")!=args.version or receipt.get("serverDigest")!=args.server_digest or receipt.get("instanceDigest") is not None or receipt.get("operationalReady") is not False or receipt.get("liveRestorePerformed") is not False:
        raise ValueError("Incident restart authorization mismatch.")
    cold=read_record(STATE/"runtime"/".ars-writer-cold-start.json")
    if cold.get("kind")!="writer-loss-cold-start" or cold.get("incidentDigest")!=args.incident_digest or cold.get("authorizationDigest")!=args.authorization_digest or cold.get("releaseDigest")!=args.release_digest or cold.get("businessTrafficAllowed") is not False:
        raise ValueError("Cold-start authorization mismatch.")
    if (not args.observe_only and not startup_allowed(STATE)) or hashlib.sha256((project/"dist/server.cjs").read_bytes()).hexdigest()!=args.server_digest:
        raise ValueError("Authorized release startup blocked.")
    folder=receipt_path.parent
    initial=None
    if args.observe_only:
        initialized=read_record(folder/"cold-start-initialized.json")
        initial=active_process()
        if initialized.get("kind")!="writer-loss-cold-start-initialized" or initialized.get("businessTrafficAllowed") is not False or initial is None or initialized.get("processId")!=initial[0]:
            raise ValueError("Exact initialized service required.")
    else:
        if any(os.path.lexists(folder/n) for n in ("cold-start-attempt.json","cold-start-initialized.json","restart-result.json")):
            raise ValueError("Interrupted startup requires review.")
        raw=subprocess.check_output(["systemctl","--user","show",UNIT,"--property=MainPID,ControlPID,ActiveState"],text=True,timeout=15)
        fields=dict(line.split("=",1) for line in raw.splitlines() if "=" in line)
        if fields.get("MainPID")!="0" or fields.get("ControlPID")!="0" or fields.get("ActiveState") not in ("failed","inactive"):
            raise ValueError("Previous service is not stopped.")
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1",3000))==0:
                raise ValueError("POS listener remains.")
        subprocess.run(["systemctl","--user","start",UNIT],check=True,timeout=180)
    wait_for_current_release(project,args.version,state=STATE,timeout=30 if args.observe_only else 155)
    final=active_process()
    if args.observe_only and final!=initial:
        raise ValueError('Initialized service changed.')
    if final is None or final[0]==receipt.get("previousPid") or hashlib.sha256((project/"dist/server.cjs").read_bytes()).hexdigest()!=args.server_digest:
        raise ValueError("Incident restart identity not verified.")
    return {"verified":True,"pid":final[0],"version":args.version,"digest":args.release_digest}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("assert-mutex","assert-stopped","assert-incident-stopped","assert-recovery-stopped","shutdown","restart","restart-incident","assert-service","database-identity","release-review"))
    parser.add_argument("--incident-digest")
    parser.add_argument("--incident-pid")
    parser.add_argument("--authorization-digest")
    parser.add_argument("--release-digest")
    parser.add_argument("--server-digest")
    parser.add_argument("--id")
    parser.add_argument("--previous")
    parser.add_argument("--candidate")
    parser.add_argument("--project")
    parser.add_argument("--version")
    parser.add_argument("--recover",action="store_true")
    parser.add_argument("--observe-only",action="store_true")
    parser.add_argument("--role",choices=("previous","candidate"))
    args=parser.parse_args()
    if os.geteuid()==0 or STATE.resolve(strict=True)!=STATE:
        raise ValueError("Installed desktop user required.")
    fds=tuple(int(v) for v in os.environ.get("ARS_MINT_LOCK_FDS","").split(","))
    verify_inherited_locks(STATE,fds)
    if args.action=="assert-mutex": result={"locked":True}
    elif args.action=="release-review":
        from installed_release_review import review
        result=review(STATE,args.project,args.role,args.version)
    elif args.action=="database-identity":
        # Registration's observation routine is read-only and compares the
        # host TCP connection with the actual local Docker volume.
        import importlib.util
        spec=importlib.util.spec_from_file_location('ars_database_binding',Path(__file__).with_name('database-binding.py'))
        module=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        result=module.inspect()
    elif args.action=="assert-service":
        assert_service(); result={"verified":True}
    elif args.action=="assert-incident-stopped":
        result=assert_incident_stopped(args.incident_digest,args.incident_pid)
    elif args.action=="assert-recovery-stopped":
        result=assert_recovery_stopped(args.incident_digest,args.authorization_digest)
    elif args.action=="restart-incident":
        result=restart_incident(args)
    elif args.action=="assert-stopped":
        stopped(); result={"stopped":True}
    elif args.action=="shutdown":
        if not re.fullmatch(r"[a-f0-9]{32}",args.id or "") or any(not re.fullmatch(r"[a-f0-9]{64}",v or "") for v in (args.previous,args.candidate)) or args.previous==args.candidate:
            raise ValueError("Invalid installed update identity.")
        result=shutdown(args.id,args.previous,args.candidate,args.project,args.recover)
    else:
        if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?",args.version or ""):
            raise ValueError("Invalid installed version.")
        result=restart(args.project,args.version)
    verify_inherited_locks(STATE,fds)
    print(json.dumps(result))

if __name__=="__main__":
    os.umask(0o077)
    try:main()
    except (OSError,ValueError,RuntimeError,TypeError,subprocess.SubprocessError):
        sys.exit("Installed Mint native operation blocked. Maintenance evidence retained.")
