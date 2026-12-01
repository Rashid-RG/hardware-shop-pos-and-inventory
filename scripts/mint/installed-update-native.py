#!/usr/bin/env python3
"""Native service operations used by the installed update coordinator.

All mutating service operations require the two inherited kernel locks.
This helper does not select releases, clear holds, or restore databases.
"""
import argparse
import datetime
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
    for name in (".env.local","uploads","backups"):
        member=p/name
        if not member.is_symlink() or member.resolve(strict=True)!=STATE/"runtime"/name:
            raise ValueError("Permanent storage mapping mismatch.")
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

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("assert-mutex","assert-stopped","shutdown","restart","assert-service","database-identity","release-review"))
    parser.add_argument("--id")
    parser.add_argument("--previous")
    parser.add_argument("--candidate")
    parser.add_argument("--project")
    parser.add_argument("--version")
    parser.add_argument("--recover",action="store_true")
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
