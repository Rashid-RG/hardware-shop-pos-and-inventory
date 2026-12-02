#!/usr/bin/env python3
"""Read-only Mint recovery window; never clears evidence or starts POS."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import sys

STATE=Path.home()/".local/share/ars-hardware"
TITLE="ARS Distributors | RS Nextward Recovery Center"
LABELS={
    "incidentRetained":"Incident evidence retained",
    "evidenceIntegrityMatched":"Evidence integrity",
    "restoreReceiptMatched":"Isolated restore receipt",
    "databaseIdentityMatched":"Database identity",
    "noDatabaseActivityObserved":"Outstanding database activity check",
}

def format_status(data):
    if data.get("startupAllowed") is not False or data.get("recoveryAllowed") is not False:
        raise ValueError("Unexpected authorization.")
    if data.get("state")=="no-incident-record":
        return "No writer-loss incident found. This does not authorize startup."
    if data.get("state") not in ("preflight-matched-review-required","preflight-blocked"):
        return "Diagnostics unavailable. Contact RS Nextward support."
    checks=data.get("checks",{})
    base="\n".join(label+": "+("Matched" if checks.get(key) is True else "Review required") for key,label in LABELS.items())

    sections=data.get("reconciliation",{}).get("sections",{})
    labels={"business":"Invoices and stock integrity","financial":"Cash and customer balances","stockPayables":"Stock and supplier estimates","partnerPayroll":"Partner and payroll links","partner":"Partner capital and drawings","imports":"Import creditor balances","payroll":"Salary, advances, EPF and ETF","inventory":"Variant and Box/Piece valuation"}
    states={"selected-checks-match":"Selected checks match","estimate-review":"Estimate review","no-coverage":"No coverage","review-required":"Review required","unavailable":"Unavailable"}
    lines=[label+": "+states.get(sections.get(key),"Not inspected") for key,label in labels.items()]
    snapshot="one read-only snapshot" if data.get("reconciliation",{}).get("consistentAcrossSections") is True else "snapshot unavailable"
    return base+"\n\nBusiness reconciliation ("+snapshot+"):\n"+"\n".join(lines)+"\n\nExternal evidence and operator approval remain required."

def notice(message):
    subprocess.run(["zenity","--info","--no-markup","--title="+TITLE,"--width=580","--text="+message],check=False)

def prepare_review(project,runtime,saved):
    chosen=subprocess.run(["zenity","--file-selection","--title="+TITLE,"--filename="+str(runtime/"backups")+"/","--file-filter=ARS backups | *.dump"],capture_output=True,text=True,check=False)
    if chosen.returncode!=0:
        return
    archive=Path(chosen.stdout.rstrip("\n"))
    if not archive.is_absolute() or archive.parent!=runtime/"backups" or archive.is_symlink():
        raise ValueError("Select a managed backup.")
    prompts={"previousSession":"How was the previous POS session confirmed settled?", "invoices":"Compare the last invoices against original records. Enter findings and reference.", "payments":"Compare payments and outstanding balances against original records. Enter findings and reference.", "inventory":"Compare stock changes against original records. Enter findings and reference.", "accounting":"Compare accounting entries against original records. Enter findings and reference."}
    notes={}
    for key,prompt in prompts.items():
        answer=subprocess.run(["zenity","--entry","--title="+TITLE,"--text="+prompt+" Do not include passwords or sensitive customer details."],capture_output=True,text=True,check=False)
        if answer.returncode!=0 or not answer.stdout.strip():
            return
        notes[key]=answer.stdout.strip()
    if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Retain these actual review findings? No startup or live restore will be authorized."],check=False).returncode!=0:
        return
    payload=base64.b64encode(json.dumps(notes,ensure_ascii=False).encode("utf-8")).decode("ascii")
    result=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-prepare-review.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"]),archive.name,payload,"PREPARE INCIDENT REVIEW"],cwd=project,capture_output=True,text=True,timeout=900)
    report=json.loads(result.stdout)
    if result.returncode!=0 or report.get("reviewRecorded") is not True or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
        raise ValueError("Review preparation failed.")
    notice("Incident review evidence retained. Independent review and formal isolated restore receipt remain required. Normal startup is not authorized.")

def verify_review(project,runtime,saved):
    progress=subprocess.Popen(["zenity","--progress","--pulsate","--no-cancel","--title="+TITLE,"--text=Verifying retained review and isolated restore..."],stdin=subprocess.PIPE)
    try:
        result=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-review-workflow.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"]),"VERIFY INCIDENT REVIEW"],cwd=project,capture_output=True,text=True,timeout=3600)
        report=json.loads(result.stdout)
        if result.returncode!=0 or report.get("state")!="review-evidence-ready" or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
            raise ValueError("Review verification failed.")
    finally:
        if progress.poll() is None: progress.terminate()
        progress.wait()
    sections=report.get("sections",{})
    notice("Isolated restore receipt and reconciliation evidence retained.\n\n"+"\n".join(key+": "+str(value) for key,value in sections.items())+"\n\nIndependent authorization and safe restart remain required.")

def verify_admin_review(project,runtime,saved):
    command=[str(STATE/"node"),str(project/"scripts/writer-loss-approval-workflow.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"])]
    result=subprocess.run(command+["INSPECT REVIEW APPROVAL"],cwd=project,capture_output=True,text=True,timeout=900)
    state=json.loads(result.stdout)
    if result.returncode!=0 or state.get("state")!="approval-review-ready" or state.get("startupAllowed") is not False or state.get("recoveryAllowed") is not False:
        raise ValueError("Review not ready.")
    choice=subprocess.run(["zenity","--list","--title="+TITLE,"--text=Choose recovery review method","--column=Method","Two independent administrators","Request RS Nextward support"],capture_output=True,text=True,check=False)
    if choice.returncode!=0:
        return
    if choice.stdout.strip()=="Request RS Nextward support":
        email=subprocess.run(["zenity","--entry","--title="+TITLE,"--text=Administrator email"],capture_output=True,text=True,check=False)
        if email.returncode!=0 or not email.stdout.strip():
            return
        password=subprocess.run(["zenity","--password","--title="+TITLE],capture_output=True,text=True,check=False)
        if password.returncode!=0 or not password.stdout.rstrip("\n"):
            return
        method=subprocess.run(["zenity","--list","--title="+TITLE,"--text=Support recovery action","--column=Action","Create support request","Import signed approval"],capture_output=True,text=True,check=False)
        if method.returncode!=0:
            return
        data={"operator":{"email":email.stdout.strip(),"password":password.stdout.rstrip("\n")},"evidenceDigest":state["evidenceDigest"]}
        action="EXPORT SUPPORT RECOVERY REQUEST"
        if method.stdout.strip()=="Import signed approval":
            chosen=subprocess.run(["zenity","--file-selection","--title="+TITLE,"--file-filter=JSON approval | *.json"],capture_output=True,text=True,check=False)
            if chosen.returncode!=0:
                return
            data["approvalPath"]=chosen.stdout.rstrip("\n")
            action="IMPORT SUPPORT RECOVERY APPROVAL"
            if state.get("supportActivationAvailable") is True and subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Perform protected recovery and restart after all checks? No live database restore will be performed. Choose No to verify only."],check=False).returncode==0:
                action="CLOSE SIGNED SUPPORT INCIDENT"
        elif method.stdout.strip()!="Create support request":
            return
        payload=base64.b64encode(json.dumps(data).encode("utf-8")).decode("ascii")
        result=subprocess.run(["/usr/bin/python3","-E","-s","-B",str(project/"scripts/mint/incident-admin-review.py"),str(runtime),saved["database"],saved["systemIdentifier"],saved["databaseOid"],action],input=payload+"\n",cwd=project,capture_output=True,text=True,timeout=900)
        report=json.loads(result.stdout)
        if action=="CLOSE SIGNED SUPPORT INCIDENT":
            if result.returncode!=0 or report.get("state")!="incident-restarted" or report.get("operationalReady") is not True or report.get("restartResultRetained") is not True or report.get("liveRestorePerformed") is not False:
                raise ValueError("Recovery readiness not verified.")
            notice("Recovery completed. The verified POS is ready for normal billing.")
            return
        if action=="IMPORT SUPPORT RECOVERY APPROVAL":
            if result.returncode!=0 or report.get("state")!="protected-support-review-observed" or report.get("supportApprovalRetained") is not True or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
                raise ValueError("Support approval unavailable.")
            notice("Signed support review verified. Public tables matched: "+str(report["tableCount"])+". Restart remains blocked.")
            return
        if result.returncode!=0 or report.get("state")!="support-request-retained" or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
            raise ValueError("Support request unavailable.")
        notice("Support request saved. Send only this JSON file to RS Nextward support:\n"+report["requestFile"]+"\nNo passwords or business records included. Restart remains blocked.")
        return
    if choice.stdout.strip()!="Two independent administrators":
        return
    summary="\n".join(key+": "+str(value) for key,value in state["sections"].items())
    if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text="+summary+"\n\nOnly continue after independent review of original records. No startup is authorized."],check=False).returncode!=0:
        return
    credentials={}
    for role in ("operator","reviewer"):
        email=subprocess.run(["zenity","--entry","--title="+TITLE,"--text="+role+" email"],capture_output=True,text=True,check=False)
        if email.returncode!=0 or not email.stdout.strip():
            return
        password=subprocess.run(["zenity","--password","--title="+TITLE+" | "+role],capture_output=True,text=True,check=False)
        if password.returncode!=0 or not password.stdout.rstrip("\n"):
            return
        credentials[role]={"email":email.stdout.strip(),"password":password.stdout.rstrip("\n")}
    reference=subprocess.run(["zenity","--entry","--title="+TITLE,"--text=Independent original records review reference (no passwords or customer details)"],capture_output=True,text=True,check=False)
    if reference.returncode!=0 or not reference.stdout.strip():
        return
    credentials.update(reference=reference.stdout.strip(),evidenceDigest=state["evidenceDigest"])
    action="VERIFY ADMIN REVIEW"
    if state.get("dualAdminActivationAvailable") is True and subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Perform protected recovery and restart after verifying both administrators and all database checks? No live database restore will be performed. Choose No to verify only."],check=False).returncode==0:
        action="CLOSE VERIFIED WRITER INCIDENT"
    payload=base64.b64encode(json.dumps(credentials,ensure_ascii=False).encode("utf-8")).decode("ascii")
    result=subprocess.run(["/usr/bin/python3","-E","-s","-B",str(project/"scripts/mint/incident-admin-review.py"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"]),action],input=payload+"\n",cwd=project,capture_output=True,text=True,timeout=3600)
    report=json.loads(result.stdout)
    if action=="CLOSE VERIFIED WRITER INCIDENT":
        if result.returncode!=0 or report.get("state")!="incident-restarted" or report.get("operationalReady") is not True or report.get("restartResultRetained") is not True or report.get("liveRestorePerformed") is not False:
            raise ValueError("Recovery readiness not verified.")
        notice("Recovery completed. The verified POS is ready for normal billing.")
        return
    if result.returncode!=0 or report.get("state")!="protected-review-observed" or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
        raise ValueError("Administrator review unavailable.")
    notice("Distinct administrators verified. Public database tables matched: "+str(report["tableCount"])+". Protected observation retained. Normal startup remains blocked.")

def create_verified_backup(project,runtime,saved):
    progress=subprocess.Popen(["zenity","--progress","--pulsate","--no-cancel","--title="+TITLE,"--text=Creating and verifying a protected backup..."],stdin=subprocess.PIPE)
    try:
        result=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-final-backup.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"]),"CREATE VERIFIED INCIDENT BACKUP"],cwd=project,capture_output=True,text=True,timeout=3600)
        report=json.loads(result.stdout)
        if result.returncode!=0 or report.get("state")!="fresh-incident-backup-verified" or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
            raise ValueError("Fresh backup verification failed.")
    finally:
        if progress.poll() is None: progress.terminate()
        progress.wait()
    notice("Fresh backup verified: "+report["archive"]+"\nPublic tables matched: "+str(report["tableCount"])+"\nChoose this archive when preparing the incident review. No startup authorized.")

def main():
    if os.geteuid()==0:
        raise ValueError("Run as desktop user.")
    if STATE.resolve(strict=True)!=STATE or not STATE.is_dir():
        raise ValueError("Invalid managed state directory.")
    # Existence alone is sufficient to block activation, including dangling links.
    if os.path.lexists(STATE/"runtime-activation-interrupted.json"):
        notice("Interrupted activation evidence is retained. Update preparation and verification are blocked. Contact RS Nextward support for recovery review. No evidence will be removed, and the POS will not be started.")
        return
    project=(STATE/"project").resolve(strict=True)
    runtime=STATE/"runtime"
    if runtime.is_symlink() or runtime.resolve(strict=True)!=runtime or not runtime.is_dir():
        raise ValueError("Permanent runtime required.")
    # Check closure status before any incident drain or review action.
    closure=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-closure-status.mjs"),str(runtime)],cwd=project,capture_output=True,text=True,timeout=30)
    if closure.returncode!=0 or len(closure.stdout)>65536:
        raise ValueError("Closure status unavailable.")
    status=json.loads(closure.stdout)
    if status.get("startupAllowed") is not False or status.get("recoveryAllowed") is not False:
        raise ValueError("Unexpected closure status.")
    if status.get("state")!="no-closure-hold":
        if status.get("state") in ("cold-start-awaiting-acknowledgement","cold-start-acknowledgement-retained"):
            if status.get("resumeAvailable") is True and subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Verify the existing running POS and finish recovery? No new process will be launched."],check=False).returncode==0:
                saved=json.loads((STATE/"database-binding.json").read_text())
                report=subprocess.run(["/usr/bin/python3","-E","-s","-B",str(project/"scripts/mint/incident-admin-review.py"),str(runtime),saved["database"],saved["systemIdentifier"],saved["databaseOid"],"COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT"],input="e30=\n",cwd=project,capture_output=True,text=True,timeout=900)
                result=json.loads(report.stdout)
                if report.returncode!=0 or result.get("state")!="incident-restarted" or result.get("operationalReady") is not True:
                    raise ValueError("Recovery acknowledgement unavailable.")
                notice("Recovery completed. The verified POS is ready for normal billing.")
            else:
                notice("Recovery initialization is recorded. Billing remains blocked until the exact running POS is verified. Do not launch another instance.")
        elif status.get("state") in ("cold-start-not-attempted","cold-start-initialization-interrupted","cold-start-invalid"):
            notice("Recovery startup has not completed. Retain evidence and contact RS Nextward support. Do not restart or restore the database.")
        elif status.get("state") in ("restart-pending-review","restart-acknowledgement-interrupted","restart-pending-invalid"):
            notice("A previous recovery restart was interrupted or cannot be verified. Do not launch another POS or delete recovery records. Contact RS Nextward support. Business data has not been restored.")
        elif status.get("state")=="closure-archive-matched":
            notice("Recovery archive integrity matched. Startup remains locked pending independent restart authorization. Contact RS Nextward support.")
        else:
            notice("Interrupted or invalid recovery closure. Retain all evidence. Do not restart or restore the live database. Contact RS Nextward support.")
        return
    # Drain the exact protected service before collecting settled-session evidence.
    # Legacy Mint builds may retain the incident beside the application instead.
    incident_roots=[p for p in (runtime,project) if os.path.lexists(p/".ars-writer-loss.json")]
    if len(incident_roots)>1:
        notice("Multiple incident records require support review. No changes made.")
        return
    if incident_roots and not os.path.lexists(incident_roots[0]/".ars-writer-drain.json"):
        if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Stop the protected POS session for review? PostgreSQL stays running and all incident evidence is retained. This does not authorize restart."],check=False).returncode==0:
            result=subprocess.run(["/usr/bin/python3","-E","-s","-B",str(project/"scripts/mint/incident-drain.py")],cwd=project,capture_output=True,text=True,timeout=190)
            if result.returncode!=0:
                notice("Protected session shutdown not verified. Do not force-stop PostgreSQL. Contact RS Nextward support.")
                return
            notice("Protected POS session closed. PostgreSQL remains running. Run diagnostics again to verify database activity. Restart remains blocked.")
            return
    # Never derive expected identity from the database currently being investigated.
    binding=STATE/"database-binding.json"
    if binding.is_symlink() or not binding.is_file() or binding.stat().st_size>8192:
        notice("A previously verified database identity is required. Contact RS Nextward support. No changes made.")
        return
    saved=json.loads(binding.read_text())
    if saved.get("schema")!=1 or saved.get("activationAllowed") is not False or saved.get("database")!="hardware_pos_ars" or not re.fullmatch(r"[0-9]{1,20}",str(saved.get("systemIdentifier",""))) or not re.fullmatch(r"[0-9]{1,10}",str(saved.get("databaseOid",""))):
        raise ValueError("Invalid saved identity.")
    if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Inspect retained incident evidence and local database activity? No recovery or startup will be performed."],check=False).returncode!=0:
        return
    progress=subprocess.Popen(["zenity","--progress","--pulsate","--no-cancel","--title="+TITLE,"--text=Running read-only recovery diagnostics..."],stdin=subprocess.PIPE)
    try:
        result=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-offline-diagnostics.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"])],cwd=project,capture_output=True,text=True,timeout=900)
        if len(result.stdout)>65536:
            raise ValueError("Unexpected diagnostic output.")
        message=format_status(json.loads(result.stdout))
    finally:
        if progress.poll() is None: progress.terminate()
        progress.wait()
    notice(message)
    diagnostic=json.loads(result.stdout)
    if diagnostic.get("checks",{}).get("restoreReceiptMatched") is True:
        readiness=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-approval-workflow.mjs"),str(runtime),saved["database"],str(saved["systemIdentifier"]),str(saved["databaseOid"]),"INSPECT REVIEW APPROVAL"],cwd=project,capture_output=True,text=True,timeout=900)
        if readiness.returncode==0:
            state=json.loads(readiness.stdout)
            if state.get("state")!="approval-review-ready" or state.get("startupAllowed") is not False or state.get("recoveryAllowed") is not False:
                raise ValueError("Unexpected approval readiness.")
            if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Continue to administrator or signed support review?"],check=False).returncode==0:
                verify_admin_review(project,runtime,saved)
            return
    if diagnostic.get("checks",{}).get("evidenceIntegrityMatched") is True:
        if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Verify the retained incident review and isolated backup restore, then retain reconciliation evidence? No live restore or restart is authorized."],check=False).returncode==0:
            verify_review(project,runtime,saved)
            return
    if diagnostic.get("checks",{}).get("databaseIdentityMatched") is True and diagnostic.get("checks",{}).get("noDatabaseActivityObserved") is True:
        if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Create a fresh protected backup and compare every public database table in an isolated restore? Existing backups will be retained. No startup authorized."],check=False).returncode==0:
            create_verified_backup(project,runtime,saved)
            return
        if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Prepare an incident review using actual business records? This will not authorize recovery or startup."],check=False).returncode==0:
            prepare_review(project,runtime,saved)
            return
    if subprocess.run(["zenity","--question","--no-markup","--title="+TITLE,"--text=Test an existing backup in a separate temporary database? No operational database restore will be performed."],check=False).returncode!=0:
        return
    chosen=subprocess.run(["zenity","--file-selection","--title="+TITLE,"--filename="+str(runtime/"backups")+"/","--file-filter=ARS backups | *.dump"],capture_output=True,text=True,check=False)
    if chosen.returncode!=0:
        return
    archive=Path(chosen.stdout.rstrip("\n"))
    if not archive.is_absolute() or archive.parent!=runtime/"backups" or archive.is_symlink():
        raise ValueError("Select a managed backup.")
    progress=subprocess.Popen(["zenity","--progress","--pulsate","--no-cancel","--title="+TITLE,"--text=Testing the backup in an isolated database..."],stdin=subprocess.PIPE)
    try:
        test=subprocess.run([str(STATE/"node"),str(project/"scripts/writer-loss-backup-test.mjs"),str(runtime),archive.name,"TEST ISOLATED BACKUP"],cwd=project,capture_output=True,text=True,timeout=1800)
        report=json.loads(test.stdout)
        if test.returncode!=0 or report.get("restoreTestPassed") is not True or report.get("startupAllowed") is not False or report.get("recoveryAllowed") is not False:
            raise ValueError("Backup test failed.")
    finally:
        if progress.poll() is None: progress.terminate()
        progress.wait()
    notice("Backup restore test passed. Report retained. Normal startup remains blocked pending incident reconciliation and authorization.")

if __name__=="__main__":
    try: main()
    except (OSError,ValueError,TypeError,AttributeError,subprocess.SubprocessError):
        notice("Recovery diagnostics unavailable. Contact RS Nextward support. No changes made.")
